//! Synthetic samples only. Compare the editor with an in-memory virtual pad.
use motion_core::{
    engine::{preview_stick_zones, Engine, InputEvent},
    profile::{GamepadTarget, Profile, StickRegion},
    storage::parse_profile,
    timing::SampleTime,
};
use serde_json::json;

fn profile() -> Profile {
    let mut p = parse_profile(include_str!("../../../examples/blank.toml")).unwrap();
    p.virtual_gamepad = GamepadTarget::Xbox360;
    p.input.deadzone_left = Some(0.2);
    p.input.deadzone_right = Some(0.2);
    p.gamepad_bindings = Some(
        serde_json::from_value(json!([
            {"input":"left_stick","output":"right_stick"},
            {"input":"right_stick","output":"left_stick"}
        ]))
        .unwrap(),
    );
    p
}

fn preview(p: &Profile, x: f32, y: f32) -> serde_json::Value {
    json!(preview_stick_zones(
        &p.stick_zones,
        &p.input,
        [
            p.input.deadzone_left.unwrap(),
            p.input.deadzone_right.unwrap()
        ],
        [x, y, x, y],
        [StickRegion::Center; 2],
        &p.stick_curves,
    ))
}

fn near(actual: f64, expected: f64) {
    assert!((actual - expected).abs() < 0.0002, "{actual} vs {expected}");
}

#[test]
fn diagonal_limits_and_legacy_passthrough() {
    let mut p = profile();
    assert_eq!(p.stick_curves.left.tuning.output_square, None);
    near(preview(&p, 1., 1.)[0]["output"][0].as_f64().unwrap(), 1.);
    for amount in [0., 0.5, 1.] {
        p.stick_curves.left.tuning.output_square = Some(amount);
        let expected = f64::from(amount) + (1. - f64::from(amount)) / 2f64.sqrt();
        for x in [-1., 1.] {
            for y in [-1., 1.] {
                let v = preview(&p, x, y);
                near(v[0]["output"][0].as_f64().unwrap(), f64::from(x) * expected);
                near(v[0]["output"][1].as_f64().unwrap(), f64::from(y) * expected);
                assert_eq!(v[0]["region"], v[1]["region"]);
            }
        }
        near(preview(&p, 1., 0.)[0]["output"][0].as_f64().unwrap(), 1.);
    }
}

#[test]
fn shaped_input_and_output_follow_source_when_swapped() {
    let mut p = profile();
    p.input.lstick_deadzone_square = 1.;
    p.stick_curves.left.tuning.output_square = Some(0.65);
    p.stick_curves.right.tuning.output_square = Some(1.);
    p.stick_curves.right.tuning.vertical_ratio = 0.8;
    p.stick_curves.left.mode = motion_core::stick_curves::Mode::Slow;
    let v = preview(&p, 0.16, -0.16);
    assert_eq!(v[0]["region"], "center");
    assert_eq!(v[1]["region"], "inner");
    let mut e = Engine::new(p.clone()).unwrap();
    for (n, value) in [5200, 16000, 23170, -17000, 0].into_iter().enumerate() {
        for index in 0..4 {
            let ns = (n as u64 + 1) * 1_000_000;
            e.process(&InputEvent::Axis {
                time: SampleTime {
                    host_ns: ns,
                    sensor_ns: ns,
                },
                index,
                value: if index % 2 == 0 { value } else { -value },
            });
        }
        let x = f32::from(value) / 32767.;
        let v = preview(&p, x, -x);
        let pad = e.frame.pad.unwrap();
        // The preview uses screen coordinates, while virtual pad Y is positive up.
        for (i, axes) in [[pad.right_x, -pad.right_y], [pad.left_x, -pad.left_y]]
            .iter()
            .enumerate()
        {
            for (j, axis) in axes.iter().enumerate() {
                near(
                    f64::from(*axis) / 32767.,
                    v[i]["output"][j].as_f64().unwrap(),
                );
            }
        }
    }
}

#[test]
fn profiles_round_trip_and_layers_can_restore_original_output() {
    let mut p = profile();
    let original = toml::to_string_pretty(&p).unwrap();
    assert!(!original.contains("output_square"));
    p.input.rstick_deadzone_square = 0.34;
    p.stick_curves.left.tuning.output_square = Some(0.);
    p.stick_curves.right.tuning.output_square = Some(0.75);
    p.layers.push(
        serde_json::from_value(json!({
            "id":"shapes", "name":"Shapes", "input":"left_shoulder",
            "settings":{
                "input":{"lstick_deadzone_square":1.0},
                "stick_curves":{"right":{"tuning":{"output_square":{"clear":true}}}}
            }
        }))
        .unwrap(),
    );
    let base = parse_profile(&toml::to_string_pretty(&p).unwrap()).unwrap();
    assert_eq!(base.stick_curves, p.stick_curves);
    let layer = motion_core::layers::resolve(&base, &[0]).unwrap();
    assert_eq!(layer.input.rstick_deadzone_square, 0.34);
    assert_eq!(layer.input.lstick_deadzone_square, 1.);
    assert_eq!(layer.stick_curves.right.tuning.output_square, None);
    assert_eq!(layer.stick_curves.left.tuning.output_square, Some(0.));
    let mut e = Engine::new(base.clone()).unwrap();
    for index in 0..2 {
        e.process(&InputEvent::Axis {
            time: SampleTime {
                host_ns: 1_000_000,
                sensor_ns: 1_000_000,
            },
            index,
            value: 5200,
        });
    }
    assert_ne!(e.frame.pad.unwrap().right_x, 0);
    e.apply_layer(layer).unwrap();
    assert_eq!(e.frame.pad.unwrap().right_x, 0);
    e.apply_layer(base).unwrap();
    assert_ne!(e.frame.pad.unwrap().right_x, 0);
}

#[test]
fn large_deadzone_retains_diagonal_travel_and_shapes_are_validated() {
    let mut p = profile();
    p.input.deadzone_left = Some(0.94);
    p.input.lstick_deadzone_square = 1.;
    p.stick_curves.left.tuning.output_square = Some(1.);
    p.validate().unwrap();
    let d = std::f32::consts::FRAC_1_SQRT_2;
    near(preview(&p, d, d)[0]["output"][0].as_f64().unwrap(), 1.);
    p.input.rstick_deadzone_square = -0.1;
    assert!(p.validate().is_err());
    p.input.rstick_deadzone_square = 0.;
    p.stick_curves.right.tuning.output_square = Some(1.1);
    assert!(p.validate().is_err());
}
