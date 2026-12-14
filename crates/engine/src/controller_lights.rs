//! Optional Studio DualSense indicators. Only the effect fields we own are written.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    #[default]
    Game,
    Solid,
    Breathe,
    Rainbow,
    Pressure,
    Layer,
    Battery,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(default)]
pub struct Lights {
    pub mode: Mode,
    pub color: [u8; 3],
    pub brightness: u8,
    pub period_secs: u8,
    pub player_battery: bool,
    pub player: Option<u8>,
    pub mic_led: Option<u8>,
}
impl Default for Lights {
    fn default() -> Self {
        Self { mode: Mode::Game, color: [45, 137, 255], brightness: 60, period_secs: 4, player_battery: false, player: None, mic_led: None }
    }
}
impl Lights {
    pub fn valid(self) -> bool {
        (1..=20).contains(&self.period_secs) && self.brightness <= 100 && self.player.unwrap_or(0) <= 4 && self.mic_led.unwrap_or(0) <= 2
    }
    pub fn frame(self, ms: u64, layer: bool, battery: Option<u8>, pressure: f32) -> Indicators {
        let period = u64::from(self.period_secs.max(1)) * 1000;
        let phase = (ms % period) as f32 / period as f32;
        let rgb = match self.mode {
            Mode::Game => None,
            Mode::Rainbow => {
                let wheel = phase * 6.;
                let up = (wheel.fract() * 255.).round() as u8;
                let down = 255 - up;
                Some(match wheel as u8 {
                    0 => [255, up, 0], 1 => [down, 255, 0], 2 => [0, 255, up],
                    3 => [0, down, 255], 4 => [up, 0, 255], _ => [255, 0, down],
                })
            }
            Mode::Pressure => Some(std::array::from_fn(|i| {
                let start = f32::from(self.color[i]);
                (start + ([255., 32., 16.][i] - start) * pressure.clamp(0., 1.)).round() as u8
            })),
            Mode::Layer if layer => Some([179, 85, 255]),
            Mode::Battery => Some(match battery {
                Some(0..=20) => [255, 49, 28],
                Some(21..=50) => [255, 155, 15],
                Some(_) => [30, 225, 116],
                None => self.color,
            }),
            _ => Some(self.color),
        };
        let factor = if self.mode == Mode::Breathe {
            0.55 - 0.45 * (phase * std::f32::consts::TAU).cos()
        } else { 1. };
        Indicators {
            rgb: rgb.map(|rgb| rgb.map(|v| (v as f32 * factor * self.brightness as f32 / 100.).round() as u8)),
            player: if self.player_battery {
                battery.map(|value| value.saturating_add(24).saturating_div(25).clamp(1, 4))
            } else { self.player }, mic_led: self.mic_led,
        }
    }
}

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Indicators {
    pub rgb: Option<[u8; 3]>,
    pub player: Option<u8>,
    pub mic_led: Option<u8>,
}
impl Indicators {
    pub fn transition(self, previous: Self) -> Option<[u8; 47]> {
        if self == previous { return None; }
        // SDL effect payload (without report ID). FlexInput gyro.rs::player_led_mask
        // and DualSense valid_flag1. Never touch audio, triggers or motors.
        let mut report = [0; 47];
        if self.rgb != previous.rgb {
            report[1] |= 4;
            report[44..].copy_from_slice(&self.rgb.unwrap_or_default());
        }
        if self.player != previous.player {
            report[1] |= 16;
            report[43] = [0, 4, 10, 21, 27][self.player.unwrap_or(0).min(4) as usize];
        }
        if self.mic_led != previous.mic_led {
            report[1] |= 1;
            report[8] = self.mic_led.unwrap_or_default();
        }
        Some(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pressure_rainbow_and_battery_levels() {
        let cfg = Lights { mode: Mode::Pressure, brightness: 100, player_battery: true, ..Default::default() };
        assert_eq!(cfg.frame(0, false, None, 0.).rgb, Some(cfg.color));
        assert_eq!(cfg.frame(0, false, Some(25), 1.).rgb, Some([255, 32, 16]));
        assert_eq!(cfg.frame(0, false, None, 1.).player, None);
        for (value, level) in [(0,1),(25,1),(26,2),(75,3),(100,4)] {
            assert_eq!(cfg.frame(0, false, Some(value), 0.).player, Some(level));
        }
        let rainbow = Lights { mode: Mode::Rainbow, period_secs: 3, ..cfg };
        assert_eq!(rainbow.frame(1000, false, None, 0.).rgb, Some([0,255,0]));
        assert_eq!(rainbow.frame(3000, false, None, 0.).rgb, Some([255,0,0]));
    }
    #[test]
    fn indicator_reports_are_incremental_and_release_only_owned_fields() {
        let off = Indicators::default();
        let cfg = Lights { mode: Mode::Battery, player: Some(2), brightness: 100, ..Default::default() };
        let low = cfg.frame(0, false, Some(19), 0.);
        let report = low.transition(off).unwrap();
        assert_eq!(report[1], 20);
        assert_eq!(&report[43..], &[10, 255, 49, 28]);
        assert!(report[2..43].iter().all(|v| *v == 0));
        assert!(low.transition(low).is_none());
        let high = cfg.frame(0, false, Some(80), 0.);
        assert_eq!(high.transition(low).unwrap()[1], 4);
        let release = off.transition(high).unwrap();
        assert_eq!(release[1], 20);
        assert!(release[2..].iter().all(|v| *v == 0));
        assert!(!Lights { player: Some(5), ..cfg }.valid());
    }
}
