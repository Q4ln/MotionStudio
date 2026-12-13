//! User-selected DualSense effects, independent of virtual pad output.
use crate::controller_input::{InputConfig, TriggerStagesConfig};
use anyhow::{ensure, Result};
use flexinput_core::automap::TriggerMode;
use flexinput_devices::gyro::{encode_trigger_effect, TriggerParams};
use flexinput_engine::eval::{JsmTriggerMode, JSM_TRIGGER_REST};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Game,
    Off,
    Resistance,
    Click,
    Bow,
    Vibration,
    Progressive,
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncPoint {
    #[default]
    Manual,
    Soft,
    Full,
    Both,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Preview {
    pub left: Trigger,
    pub right: Trigger,
    pub stages: TriggerStagesConfig,
    pub input: InputConfig,
}
impl Preview {
    pub fn resolve(&self) -> Result<[Trigger; 2]> {
        self.left.validate()?;
        self.right.validate()?;
        self.stages.validate()?;
        self.input.validate()?;
        Ok(resolve(self.right, self.left, &self.stages, &self.input))
    }
}

pub fn resolve(
    right: Trigger,
    left: Trigger,
    stages: &TriggerStagesConfig,
    input: &InputConfig,
) -> [Trigger; 2] {
    [
        right.synced(
            stages.thresholds()[1],
            !matches!(stages.right_mode, JsmTriggerMode::NoFull),
            input.rtrig_min,
            input.rtrig_max,
        ),
        left.synced(
            stages.thresholds()[0],
            !matches!(stages.left_mode, JsmTriggerMode::NoFull),
            input.ltrig_min,
            input.ltrig_max,
        ),
    ]
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Trigger {
    pub mode: Mode,
    pub sync: SyncPoint,
    pub start: u8,
    pub end: u8,
    pub strength: u8,
    pub snap: u8,
    pub frequency: u8,
}
impl Default for Trigger {
    fn default() -> Self {
        Self {
            mode: Mode::Game,
            sync: SyncPoint::Manual,
            start: 2,
            end: 6,
            strength: 4,
            snap: 4,
            frequency: 20,
        }
    }
}
impl Trigger {
    pub fn validate(self) -> Result<()> {
        ensure!(
            self.start <= 9
                && self.end <= 8
                && (1..=8).contains(&self.strength)
                && (1..=8).contains(&self.snap)
                && self.frequency > 0,
            "Invalid DualSense trigger parameters"
        );
        if matches!(self.mode, Mode::Click | Mode::Bow) {
            ensure!(
                self.start < self.end && (self.mode != Mode::Click || self.start >= 2),
                "Invalid DualSense trigger range"
            );
        }
        Ok(())
    }
    // Invert apply_trigger_range. Moving soft pulls have no fixed point.
    fn synced(mut self, soft: f32, full: bool, min: f32, max: f32) -> Self {
        use SyncPoint::*;
        if self.sync == Manual {
            return self;
        }
        let span = matches!(self.mode, Mode::Click | Mode::Bow);
        let zone = |v: f32| (v * 10. + 0.500001).floor() as u8;
        let lo = if self.mode == Mode::Click { 2 } else { 0 };
        let start = if matches!(self.sync, Soft | Both) && soft >= 0. {
            zone(min + (max - min) * soft.max(JSM_TRIGGER_REST))
        } else if self.sync == Full && full && !span {
            zone(max)
        } else {
            self.start
        };
        self.start = if span {
            start.clamp(lo, 7)
        } else {
            start.min(9)
        };
        if span {
            if matches!(self.sync, Full | Both) && full {
                self.end = zone(max).min(8).max(1);
            }
            if self.sync == Full && full {
                self.start = self.start.min(self.end - 1).max(lo);
            }
            self.end = self.end.max(self.start + 1);
        }
        self
    }

    fn encode(self) -> Option<[u8; 11]> {
        let mode = match self.mode {
            Mode::Game => return None,
            Mode::Off => TriggerMode::Off,
            Mode::Resistance | Mode::Progressive => TriggerMode::Feedback,
            Mode::Click => TriggerMode::Weapon,
            Mode::Bow => TriggerMode::Bow,
            Mode::Vibration => TriggerMode::Vibration,
        };
        let params = TriggerParams {
            mode: TriggerMode::ALL.iter().position(|m| *m == mode).unwrap() as u8,
            start: self.start,
            end: self.end,
            strength: self.strength.saturating_sub(1),
            strength2: self.snap.saturating_sub(1),
            freq: self.frequency,
            period: 0,
        };
        let mut bytes = encode_trigger_effect(params);
        if self.mode == Mode::Progressive && self.start < 9 {
            // Compose successive suffixes with the upstream encoder's own force masks.
            for start in self.start..=9 {
                let strength = params.strength * (start - self.start) / (9 - self.start);
                let mask = encode_trigger_effect(TriggerParams {
                    start,
                    strength: 7,
                    ..params
                });
                let level = encode_trigger_effect(TriggerParams {
                    start,
                    strength,
                    ..params
                });
                for i in 3..7 {
                    bytes[i] = (bytes[i] & !mask[i]) | level[i];
                }
            }
        }
        Some(bytes)
    }
}

pub type Updates = [Option<[u8; 11]>; 2];

#[derive(Default)]
pub struct Overrides {
    applied: [Option<Trigger>; 2],
    game: Updates,
}
impl Overrides {
    pub fn owned(&self) -> bool {
        self.applied.iter().any(Option::is_some)
    }

    // Wire order is R2 then L2. Remember game commands while overridden so
    // returning to Game doesn't require the game to resend a static effect.
    pub fn update(&mut self, settings: Option<[Trigger; 2]>, incoming: Updates) -> Updates {
        let mut changes = [None; 2];
        for side in 0..2 {
            self.game[side] = settings.and(incoming[side].or(self.game[side]));
            let next = settings.map(|s| s[side]).filter(|t| t.mode != Mode::Game);
            if self.applied[side] != next {
                changes[side] = next
                    .and_then(Trigger::encode)
                    .or(self.game[side])
                    .or_else(|| {
                        Trigger {
                            mode: Mode::Off,
                            ..Default::default()
                        }
                        .encode()
                    });
                self.applied[side] = next;
            } else if next.is_none() && settings.is_some() {
                changes[side] = incoming[side];
            }
        }
        changes
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn adaptive_sync_calibrates_each_side_and_respects_limits() {
        let trigger = Trigger {
            mode: Mode::Click,
            sync: SyncPoint::Both,
            ..Default::default()
        };
        let mut input = InputConfig::default();
        input.ltrig_min = 0.2;
        input.ltrig_max = 0.7;
        let stages = TriggerStagesConfig {
            soft_threshold: 0.5,
            ..Default::default()
        };
        let [right, left] = resolve(trigger, trigger, &stages, &input);
        assert_eq!((right.start, right.end), (5, 8));
        assert_eq!((left.start, left.end), (5, 7));
        let moving = trigger.synced(-1., false, 0.1, 1.);
        assert_eq!(moving, trigger);
        let near_end = trigger.synced(0.98, true, 0., 1.);
        assert_eq!((near_end.start, near_end.end), (7, 8));
        let full = Trigger {
            mode: Mode::Resistance,
            sync: SyncPoint::Full,
            ..trigger
        };
        assert_eq!(full.synced(0.2, true, 0., 1.).start, 9);
        assert_eq!(full.synced(0.2, false, 0., 1.).start, trigger.start);
        assert_eq!(
            Trigger {
                sync: SyncPoint::Soft,
                ..full
            }
            .synced(0.25, true, 0., 1.)
            .start,
            3
        );
    }

    #[test]
    fn adaptive_progressive_ramp_uses_native_zones() {
        let t = Trigger {
            mode: Mode::Progressive,
            start: 2,
            strength: 8,
            ..Default::default()
        };
        let bytes = t.encode().unwrap();
        assert_eq!(bytes[0], 0x21);
        assert_eq!(u16::from_le_bytes([bytes[1], bytes[2]]), 0x3fc);
        let forces = u32::from_le_bytes(bytes[3..7].try_into().unwrap());
        for zone in 2..10 {
            assert_eq!((forces >> (zone * 3)) & 7, zone - 2);
        }
        assert_eq!(
            Trigger { start: 9, ..t }.encode(),
            Trigger {
                mode: Mode::Resistance,
                start: 9,
                ..t
            }
            .encode()
        );
    }

    #[test]
    fn adaptive_game_handoff_and_pause() {
        let mut state = Overrides::default();
        let game = Trigger::default();
        let custom = [
            Trigger {
                mode: Mode::Resistance,
                ..game
            },
            game,
        ];
        let input = [Some([20; 11]), Some([30; 11])];
        let first = state.update(Some(custom), input);
        assert_eq!(first[0].unwrap()[0], 0x21);
        assert_eq!(first[1], input[1]);
        assert_eq!(
            state.update(Some(custom), [Some([40; 11]), None]),
            [None; 2]
        );
        assert_eq!(
            state.update(Some([game; 2]), [None; 2]),
            [Some([40; 11]), None]
        );
        state.update(Some(custom), [None; 2]);
        assert_eq!(state.update(None, [None; 2])[0].unwrap()[0], 5);
        assert_eq!(state.update(None, [None; 2]), [None; 2]);
        assert_eq!(state.update(Some(custom), [None; 2])[0], first[0]);
        assert_eq!(state.update(Some([game; 2]), [None; 2])[0].unwrap()[0], 5);
    }
    #[test]
    fn adaptive_parameters_and_legacy_defaults() {
        let cfg: crate::feedback::FeedbackConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(cfg.left_trigger.encode(), None);
        for (mode, id) in [
            (Mode::Click, 0x25),
            (Mode::Bow, 0x22),
            (Mode::Vibration, 0x26),
            (Mode::Off, 5),
        ] {
            let t = Trigger {
                mode,
                ..Default::default()
            };
            assert_eq!(t.encode().unwrap()[0], id);
            if mode == Mode::Vibration {
                assert_eq!(t.encode().unwrap()[9], 20);
            }
        }
        for t in [
            Trigger {
                mode: Mode::Click,
                start: 1,
                ..Default::default()
            },
            Trigger {
                mode: Mode::Bow,
                start: 6,
                ..Default::default()
            },
            Trigger {
                strength: 0,
                ..Default::default()
            },
        ] {
            assert!(t.validate().is_err());
        }
    }
}
