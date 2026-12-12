//! Build sink-free preview profiles using Studio's normal input and output paths.
use motion_core::profile::{Gyro, Profile};
use serde::Deserialize;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Input {
    Gyro,
    Right,
    Mixed,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Output {
    Mouse,
    Stick,
}

#[derive(Deserialize)]
pub struct Route {
    input: Input,
    output: Output,
}

impl Route {
    pub fn prepare(self, source: Box<Profile>) -> Result<Box<Profile>, String> {
        let stick = matches!(self.output, Output::Stick);
        let thumb = !matches!(self.input, Input::Gyro);
        let mut profile = practice_profile(source.gyro, stick)?;
        profile.gyro.enabled = !matches!(self.input, Input::Right);
        if thumb {
            profile.input = source.input;
            profile.stick_deadzone = source.stick_deadzone;
            profile.stick_rebound_ms = source.stick_rebound_ms;
            profile.stick_curves.right = source.stick_curves.right;
            if !stick {
                profile.stick_mouse = source.stick_mouse;
                profile.stick_mouse.enabled = true;
                profile.stick_mouse.stick = "right".into();
            }
        }
        if stick {
            // A missing layout would cause the engine to add full passthrough,
            // leaking thumb movement into a gyro-only comparison.
            profile.materialize_gamepad_bindings();
            if let Some(bindings) = &mut profile.gamepad_bindings {
                bindings.retain(|b| thumb && b.input == "right_stick");
            }
        }
        Ok(profile)
    }
}

pub fn reference(gyro: Gyro) -> Result<Box<Profile>, String> {
    practice_profile(gyro, false)
}

fn practice_profile(mut gyro: Gyro, stick: bool) -> Result<Box<Profile>, String> {
    let mut profile =
        motion_core::storage::parse_profile(include_str!("../../examples/blank.toml"))
            .map_err(crate::text)?;
    let neutral = profile.gyro.clone();
    gyro.enabled = true;
    gyro.output = neutral.output;
    gyro.activation = neutral.activation;
    gyro.activation_mode = neutral.activation_mode;
    gyro.pause_input = None;
    if stick {
        profile.virtual_gamepad = motion_core::profile::GamepadTarget::Xbox360;
        gyro.output = motion_core::profile::GyroOutput::RightStick;
    } else {
        gyro.right_stick_curve = None;
    }
    gyro.motion.mode = neutral.motion.mode;
    gyro.motion.flick = neutral.motion.flick;
    gyro.motion.trackball = neutral.motion.trackball;
    gyro.motion.edge = neutral.motion.edge;
    gyro.motion.button_stability = neutral.motion.button_stability;
    gyro.motion.turns.clear();
    gyro.motion.bindings.clear();
    gyro.motion.custom_filters.clear();
    profile.gyro = gyro;
    Ok(Box::new(profile))
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_core::{
        engine::{Engine, InputEvent},
        timing::SampleTime,
    };
    fn preview(input: Input, output: Output) -> Engine {
        let mut source =
            motion_core::storage::parse_profile(include_str!("../../examples/blank.toml")).unwrap();
        source.stick_mouse.speed = 2400.;
        source.gyro.stick_full_scale_dps = 360.;
        source.gyro.jsm_response.smoothing_enabled = Some(false);
        let p = Route { input, output }.prepare(Box::new(source)).unwrap();
        assert!(p.layers.is_empty() && p.actions.is_empty());
        Engine::from_base_profile(&p).unwrap()
    }
    fn move_axis(e: &mut Engine, index: u8, value: i16, ms: u64) {
        let ns = ms * 1_000_000;
        e.process(&InputEvent::Axis {
            index,
            value,
            time: SampleTime {
                host_ns: ns,
                sensor_ns: ns,
            },
        });
        e.advance_input(ns + 1);
        e.advance_output(0.01, ns + 2);
    }
    fn rate(e: &Engine, output: Output) -> [f64; 2] {
        match output {
            Output::Mouse => {
                assert!(e.frame.pad.is_none());
                e.frame.mouse_delta.map(|v| v / 0.01)
            }
            Output::Stick => {
                assert_eq!(e.frame.mouse_delta, [0.; 2]);
                e.practice_camera_rate().map(f64::from)
            }
        }
    }
    #[test]
    fn physical_right_stick_drives_both_outputs_and_returns_to_center() {
        for output in [Output::Mouse, Output::Stick] {
            for input in [Input::Right, Input::Mixed] {
                let mut e = preview(input, output);
                move_axis(&mut e, 0, 32767, 1);
                assert_eq!(rate(&e, output), [0.; 2]);
                move_axis(&mut e, 2, 32767, 11);
                e.advance_output(0.01, 21_000_000);
                let expected = match output {
                    Output::Mouse => 2400.,
                    Output::Stick => 360.,
                };
                assert!(
                    (rate(&e, output)[0] - expected).abs() < 1.,
                    "{:?}",
                    rate(&e, output)
                );
                move_axis(&mut e, 2, 0, 31);
                move_axis(&mut e, 3, -32768, 41);
                assert!(rate(&e, output)[1] < 0.);
                move_axis(&mut e, 3, 0, 51);
                assert_eq!(rate(&e, output), [0.; 2]);
            }
        }
    }
    #[test]
    fn input_selection_isolates_gyro_and_thumb() {
        for output in [Output::Mouse, Output::Stick] {
            let mut gyro = preview(Input::Gyro, output);
            move_axis(&mut gyro, 2, 32767, 1);
            assert_eq!(rate(&gyro, output), [0.; 2]);
            for input in [Input::Right, Input::Mixed, Input::Gyro] {
                let mut e = preview(input, output);
                let mut moved = false;
                for i in 1..=30 {
                    let ns = i * 1_000_000;
                    e.process(&InputEvent::Gyro {
                        time: SampleTime {
                            host_ns: ns,
                            sensor_ns: ns,
                        },
                        value: [0., -1., 0.],
                    });
                    moved |= e.frame.mouse_delta[0].abs() > 0.;
                    e.advance_output(0.001, ns);
                    moved |= rate(&e, output)[0].abs() > 0.;
                }
                assert_eq!(moved, !matches!(input, Input::Right));
            }
        }
    }
}
