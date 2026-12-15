//! Timestamped digital edges after recognition and before turbo modulation.
use super::{Action, Trigger};
use std::collections::VecDeque;

const MS: u64 = 1_000_000;

struct Press {
    start: u64,
    end: Option<u64>,
    serial: u64,
}

#[derive(Default)]
pub(super) struct OutputDelay {
    pending: VecDeque<Press>,
    current: Option<Press>,
    held: bool,
    seen: u64,
    pub serial: u64,
}

impl OutputDelay {
    pub fn waiting(&self) -> bool {
        self.current.is_none() && !self.pending.is_empty()
    }

    pub fn releasing(&self) -> bool {
        self.current.as_ref().is_some_and(|p| p.end.is_some())
    }

    pub fn sample(&mut self, action: &Action, held: bool, serial: u64, now: u64) -> bool {
        let start = u64::from(action.start_delay_ms) * MS;
        let end = u64::from(action.end_delay_ms) * MS;
        let pulse = !action.toggle
            && (action.trigger == Trigger::Short
                || (action.trigger == Trigger::Long && !action.sustain));
        let fixed =
            !action.toggle && matches!(action.trigger, Trigger::OnPress | Trigger::OnRelease);
        if held && (!self.held || serial != self.seen) {
            // Overlapping pulses can retrigger without a low input report.
            if self.held && !fixed {
                if let Some(last) = self.pending.back_mut().or(self.current.as_mut()) {
                    last.end = Some(now.saturating_add(start).saturating_add(end));
                }
            }
            let at = now.saturating_add(start);
            let until = fixed.then(|| {
                at.saturating_add(u64::from(action.trigger_ms) * MS)
                    .saturating_add(end)
            });
            self.pending.push_back(Press {
                start: at,
                end: until,
                serial,
            });
        } else if !held && self.held && !fixed {
            if action.toggle && self.pending.back().is_some_and(|p| now <= p.start) {
                // Toggling off before a pending start must not leave a stale activation.
                self.pending.pop_back();
            } else if let Some(last) = self.pending.back_mut().or(self.current.as_mut()) {
                // A fixed pulse or tap released before its start keeps its duration.
                // A held button releases relative to the real release edge.
                let shift = if pulse || now <= last.start { start } else { 0 };
                last.end = Some(now.saturating_add(shift).saturating_add(end));
                if action.toggle {
                    last.serial = serial;
                }
            }
        }
        self.held = held;
        self.seen = serial;
        if self
            .current
            .as_ref()
            .and_then(|p| p.end)
            .is_some_and(|t| t <= now)
        {
            self.serial = self.current.take().unwrap().serial;
        }
        if self.pending.front().is_some_and(|p| p.start <= now) {
            let mut press = self.pending.pop_front().unwrap();
            if let (Some(old), Some(next)) = (self.current.as_ref().and_then(|p| p.end), press.end)
            {
                press.end = Some(old.max(next));
            }
            self.serial = press.serial;
            self.current = Some(press);
        }
        self.current.is_some()
    }
}
