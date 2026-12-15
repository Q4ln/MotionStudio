//! Pure engine regressions; these never open devices or send desktop input.
use motion_core::{
    controller_input::StickDirections,
    engine::{Engine, InputEvent, PadState},
    gamepad_bindings::GamepadBinding,
    profile::{Action, GamepadTarget, Profile, Trigger},
    storage::parse_profile,
    timing::SampleTime,
};
use serde_json::json;

fn profile() -> Profile {
    let mut p = parse_profile(include_str!("../../../examples/blank.toml")).unwrap();
    p.virtual_gamepad = GamepadTarget::Xbox360;
    p.gamepad_bindings = Some(vec![]);
    p
}

fn key(mode: Trigger) -> Action {
    serde_json::from_value(json!({
        "name":"keyboard", "input":"south", "output":"key:SPACE",
        "trigger":mode, "trigger_ms":100,
    }))
    .unwrap()
}

fn pad(output: &str, mode: Trigger, ms: u32) -> GamepadBinding {
    serde_json::from_value(json!({
        "input":"south", "output":output, "trigger":mode, "trigger_ms":ms,
    }))
    .unwrap()
}

fn time(ms: u64) -> SampleTime {
    SampleTime {
        host_ns: ms * 1_000_000,
        sensor_ns: ms * 1_000_000,
    }
}

fn press(engine: &mut Engine, ms: u64, down: bool) {
    engine.process(&InputEvent::Button {
        time: time(ms),
        index: 0,
        down,
    });
}

fn buttons(engine: &Engine) -> u16 {
    engine.frame.pad.unwrap().buttons
}

#[test]
fn short_long_and_double_compete_across_keyboard_and_virtual_buttons() {
    let mut p = profile();
    p.actions.push(key(Trigger::Down));
    p.gamepad_bindings = Some(vec![
        pad("south", Trigger::Short, 100),
        pad("east", Trigger::Long, 250),
        pad("west", Trigger::Double, 200),
    ]);

    let mut e = Engine::new(p.clone()).unwrap();
    press(&mut e, 1, true);
    press(&mut e, 41, false);
    assert!(e.frame.held.is_empty());
    assert_eq!(buttons(&e), 0);
    e.advance_input(time(201).host_ns);
    assert_eq!(buttons(&e), 0); // Second press still allowed at the deadline.
    e.advance_input(time(201).host_ns + 1);
    assert_eq!(buttons(&e), 0x1000);
    assert!(e.frame.held.is_empty());
    e.advance_input(time(242).host_ns);
    assert_eq!(buttons(&e), 0);

    let mut e = Engine::new(p.clone()).unwrap();
    press(&mut e, 1, true);
    press(&mut e, 41, false);
    press(&mut e, 81, true);
    assert_eq!(buttons(&e), 0x4000);
    e.advance_input(time(700).host_ns);
    assert_eq!(buttons(&e), 0x4000); // Holding the second press cannot turn into Long.
    assert!(e.frame.held.is_empty());
    press(&mut e, 701, false);
    assert_eq!(buttons(&e), 0);
    e.advance_input(time(1000).host_ns);
    assert!(e.frame.held.is_empty());

    let mut e = Engine::new(p.clone()).unwrap();
    press(&mut e, 1, true);
    e.advance_input(time(251).host_ns);
    assert_eq!(buttons(&e), 0x2000);
    assert!(e.frame.held.is_empty());
    press(&mut e, 260, false);
    assert_eq!(buttons(&e), 0);
    assert!(e.frame.held.is_empty());

    let mut e = Engine::new(p).unwrap();
    press(&mut e, 1, true);
    press(&mut e, 211, false); // Too long for Short, too short for Long.
    assert!(e.frame.held.contains("key:SPACE"));
    assert_eq!(buttons(&e), 0);
}

#[test]
fn simultaneous_regular_binding_starts_immediately_and_coexists_with_long() {
    let mut p = profile();
    let mut regular = key(Trigger::Down);
    regular.allow_simultaneous = true;
    p.actions.push(regular);
    p.gamepad_bindings = Some(vec![pad("east", Trigger::Long, 100)]);
    let mut e = Engine::new(p).unwrap();
    press(&mut e, 1, true);
    assert!(e.frame.held.contains("key:SPACE"));
    assert_eq!(buttons(&e), 0);
    e.advance_input(time(101).host_ns);
    assert!(e.frame.held.contains("key:SPACE"));
    assert_eq!(buttons(&e), 0x2000);
    press(&mut e, 102, false);
    assert!(e.frame.held.is_empty());
    assert_eq!(buttons(&e), 0);
}

#[test]
fn opting_long_into_simultaneous_mode_also_stops_it_from_delaying_regular() {
    let mut p = profile();
    p.actions.push(key(Trigger::Down));
    let mut long = pad("east", Trigger::Long, 100);
    long.allow_simultaneous = true;
    p.gamepad_bindings = Some(vec![long]);
    let mut e = Engine::new(p).unwrap();
    press(&mut e, 1, true);
    assert!(e.frame.held.contains("key:SPACE"));
    e.advance_input(time(101).host_ns);
    assert!(e.frame.held.contains("key:SPACE"));
    assert_eq!(buttons(&e), 0x2000);
}

#[test]
fn double_deadline_and_late_repress_do_not_drop_a_completed_single_tap() {
    let mut p = profile();
    p.actions.push(key(Trigger::Short));
    p.gamepad_bindings = Some(vec![pad("east", Trigger::Double, 100)]);
    for extra in [0, 1] {
        let mut e = Engine::new(p.clone()).unwrap();
        press(&mut e, 1, true);
        press(&mut e, 41, false);
        e.advance_output(0.004, time(500).host_ns); // Never advances recognition.
        let ns = time(101).host_ns + extra;
        e.process(&InputEvent::Button {
            time: SampleTime {
                host_ns: ns,
                sensor_ns: ns,
            },
            index: 0,
            down: true,
        });
        assert_eq!(buttons(&e), if extra == 0 { 0x2000 } else { 0 });
        assert_eq!(e.frame.held.contains("key:SPACE"), extra != 0);
    }
}

#[test]
fn virtual_edge_pulses_and_turbo_advance_on_the_input_clock() {
    for mode in [Trigger::OnPress, Trigger::OnRelease] {
        let mut p = profile();
        p.gamepad_bindings = Some(vec![pad("east", mode, 100)]);
        let mut e = Engine::new(p).unwrap();
        press(&mut e, 1, true);
        assert_eq!(
            buttons(&e),
            if mode == Trigger::OnPress { 0x2000 } else { 0 }
        );
        press(&mut e, 2, false);
        assert_eq!(buttons(&e), 0x2000);
        e.advance_input(time(103).host_ns);
        assert_eq!(buttons(&e), 0);
    }
    let mut p = profile();
    let mut turbo = pad("east", Trigger::Long, 100);
    turbo.turbo_ms = Some(100);
    p.gamepad_bindings = Some(vec![turbo]);
    let mut e = Engine::new(p).unwrap();
    press(&mut e, 1, true);
    e.advance_input(time(101).host_ns);
    assert_eq!(buttons(&e), 0x2000);
    e.advance_input(time(161).host_ns);
    assert_eq!(buttons(&e), 0);
    e.advance_input(time(211).host_ns);
    assert_eq!(buttons(&e), 0x2000);
    e.process(&InputEvent::Disconnected { time: time(220) });
    assert_eq!(e.frame.pad, Some(PadState::default()));
}

#[test]
fn layer_change_cancels_a_changed_gamepad_gesture_and_snapshot_needs_release() {
    let mut p = profile();
    p.actions.push(key(Trigger::Down));
    p.gamepad_bindings = Some(vec![pad("south", Trigger::Double, 100)]);
    let mut e = Engine::new(p.clone()).unwrap();
    press(&mut e, 1, true);
    press(&mut e, 21, false);
    p.gamepad_bindings.as_mut().unwrap()[0].output = "east".into();
    e.apply_layer(p).unwrap();
    press(&mut e, 41, true);
    assert_eq!(buttons(&e), 0);
    press(&mut e, 61, false);
    press(&mut e, 81, true);
    assert_eq!(buttons(&e), 0x2000);
    e.advance_input(time(250).host_ns);
    assert!(e.frame.held.is_empty());
    assert_eq!(buttons(&e), 0x2000);
    e.reset();
    e.process_snapshot(&InputEvent::Button {
        time: time(301),
        index: 0,
        down: true,
    });
    press(&mut e, 321, false);
    press(&mut e, 341, true);
    assert_eq!(buttons(&e), 0);
}

#[test]
fn trigger_depth_takes_the_maximum_and_releases_to_current_travel() {
    for target in [GamepadTarget::Xbox360, GamepadTarget::DualShock4, GamepadTarget::DualSense] {
        let mut p = profile();
        p.virtual_gamepad = target;
        let analog: GamepadBinding = serde_json::from_value(json!({
            "input":"right_trigger", "output":"right_trigger"
        })).unwrap();
        p.gamepad_bindings = Some(vec![analog, pad("right_trigger", Trigger::Down, 100)]);
        let mut action = key(Trigger::Down);
        action.input = "east".into();
        action.output = "pad:right_trigger:50+pad:left_trigger:30".into();
        p.actions.push(action);
        let loaded = parse_profile(&toml::to_string_pretty(&p).unwrap()).unwrap();
        let mut e = Engine::new(loaded).unwrap();
        e.process(&InputEvent::Axis { time: time(1), index: 5, value: 8192 });
        e.process(&InputEvent::Button { time: time(2), index: 1, down: true });
        let half = e.frame.pad.unwrap();
        assert_eq!((half.left_trigger, half.right_trigger), (77, 128));
        assert!(half.left_trigger_pressed && half.right_trigger_pressed);
        press(&mut e, 3, true);
        assert_eq!(e.frame.pad.unwrap().right_trigger, 255);
        e.process(&InputEvent::Axis { time: time(4), index: 5, value: 24576 });
        press(&mut e, 5, false);
        assert!((190..=192).contains(&e.frame.pad.unwrap().right_trigger));
        e.process(&InputEvent::Axis { time: time(6), index: 5, value: 0 });
        assert_eq!(e.frame.pad.unwrap().right_trigger, 128);
        e.process(&InputEvent::Button { time: time(7), index: 1, down: false });
        let released = e.frame.pad.unwrap();
        assert_eq!((released.left_trigger, released.right_trigger), (0, 0));
        assert!(!released.left_trigger_pressed && !released.right_trigger_pressed);
    }
}

#[test]
fn trigger_validation_allows_multiple_buttons_but_one_continuous_axis() {
    let mut p = profile();
    let binding = |input: &str| -> GamepadBinding {
        serde_json::from_value(json!({"input":input, "output":"right_trigger"})).unwrap()
    };
    p.gamepad_bindings = Some(vec![binding("south"), binding("east"), binding("right_trigger")]);
    assert!(p.validate().is_ok());
    p.gamepad_bindings.as_mut().unwrap().push(binding("left_trigger"));
    assert!(p.validate().is_err());
    p.gamepad_bindings = Some(vec![]);
    for output in ["pad:left_trigger:0", "pad:right_trigger:101", "pad:south:50", "pad:right_trigger:1:2"] {
        let mut action = key(Trigger::Down);
        action.output = output.into();
        p.actions = vec![action];
        assert!(p.validate().is_err(), "{output}");
    }
}

#[test]
fn legacy_analog_bindings_and_new_activation_options_roundtrip() {
    let mut p = profile();
    let analog: GamepadBinding = serde_json::from_value(json!({
        "input":"left_trigger", "output":"right_trigger",
    }))
    .unwrap();
    assert_eq!(analog.trigger, Trigger::Down);
    assert!(!analog.allow_simultaneous);
    let mut digital = pad("east", Trigger::Double, 180);
    digital.allow_simultaneous = true;
    p.gamepad_bindings = Some(vec![analog, digital]);
    let loaded = parse_profile(&toml::to_string_pretty(&p).unwrap()).unwrap();
    assert_eq!(loaded.gamepad_bindings, p.gamepad_bindings);
    let mut e = Engine::new(loaded).unwrap();
    e.process(&InputEvent::Axis {
        time: time(1),
        index: 4,
        value: 16384,
    });
    let output = e.frame.pad.unwrap();
    assert!((127..=129).contains(&output.right_trigger));
    assert_eq!(output.left_trigger, 0);
    p.gamepad_bindings.as_mut().unwrap()[0].trigger = Trigger::Double;
    assert!(p.validate().is_err());
}

#[test]
fn eight_way_uses_radial_threshold_and_keeps_legacy_layout_available() {
    let mut p = profile();
    p.input.deadzone_left = Some(0.);
    p.input.lstick_directions = StickDirections::EightWay;
    p.actions = [("left_stick_up", "key:W"), ("left_stick_right", "key:D")]
        .map(|(input, output)| Action {
            input: input.into(),
            output: output.into(),
            ..key(Trigger::Down)
        })
        .into();
    let diagonal = |e: &mut Engine| {
        // Each component < 0.5 but radial magnitude > 0.5.
        e.process(&InputEvent::Axis {
            time: time(1),
            index: 0,
            value: 14000,
        });
        e.process(&InputEvent::Axis {
            time: time(2),
            index: 1,
            value: -14000,
        });
    };
    let mut e = Engine::new(p.clone()).unwrap();
    diagonal(&mut e);
    assert!(e.frame.held.contains("key:W"));
    assert!(e.frame.held.contains("key:D"));
    assert_eq!(e.frame.held.len(), 2);
    let base = p.clone();
    p.input.lstick_directions = StickDirections::AxisThreshold;
    e.apply_layer(p.clone()).unwrap();
    assert!(e.frame.held.is_empty());
    // Layer activation uses base geometry even after the active layout changes.
    assert!(e.layer_input_value("left_stick_up", &base, false) > 0.5);
    let mut legacy = Engine::new(p).unwrap();
    diagonal(&mut legacy);
    assert!(legacy.frame.held.is_empty());
}

#[test]
fn delayed_edges_share_one_clock_across_key_and_pad() {
    let mut p = profile();
    let mut keyboard = key(Trigger::Down);
    keyboard.start_delay_ms = 50;
    keyboard.end_delay_ms = 144;
    p.actions.push(keyboard);
    let mut gamepad = pad("east", Trigger::Down, 100);
    gamepad.start_delay_ms = 80;
    gamepad.end_delay_ms = 30;
    p.gamepad_bindings = Some(vec![gamepad]);
    let p = parse_profile(&toml::to_string(&p).unwrap()).unwrap();
    let mut e = Engine::new(p).unwrap();
    press(&mut e, 1, true);
    for (ms, space, east) in [(50,false,false),(51,true,false),(81,true,true),
        (201,true,true),(231,true,false),(344,true,false),(345,false,false)] {
        if ms == 201 { press(&mut e, ms, false); }
        e.advance_input(time(ms).host_ns);
        assert_eq!(e.frame.held.contains("key:SPACE"),space,"at {ms}");
        assert_eq!(buttons(&e)!=0,east,"at {ms}");
    }
}

#[test]
fn delayed_taps_keep_duration_and_cancel_on_reset() {
    let mut p = profile();
    let mut a = key(Trigger::Down);
    a.start_delay_ms = 100;
    p.actions.push(a);
    let mut e = Engine::new(p).unwrap();
    for ms in [1,51] {
        press(&mut e, ms, true);
        press(&mut e, ms+20, false);
    }
    for (ms,on) in [(100,false),(101,true),(121,false),(151,true),(171,false)] {
        e.advance_input(time(ms).host_ns);
        assert_eq!(e.frame.held.contains("key:SPACE"),on,"at {ms}");
    }
    press(&mut e, 200, true);
    e.reset();
    e.advance_input(time(300).host_ns);
    assert!(e.frame.held.is_empty());
}

#[test]
fn delayed_release_pulse_and_turbo_stop_on_disconnect() {
    let mut p = profile();
    let mut a = key(Trigger::OnRelease);
    a.start_delay_ms = 50;
    a.end_delay_ms = 30;
    p.actions.push(a);
    let mut b = pad("east",Trigger::Down,100);
    b.start_delay_ms = 20;
    b.turbo_ms = Some(100);
    b.end_delay_ms = 500;
    p.gamepad_bindings = Some(vec![b]);
    let mut e = Engine::new(p).unwrap();
    press(&mut e,1,true);
    press(&mut e,11,false);
    for (ms,space,east) in [(20,false,false),(21,false,true),(61,true,true),(81,true,false),
        (111,true,false),(131,true,true),(190,true,false),(192,false,false)] {
        e.advance_input(time(ms).host_ns);
        assert_eq!(e.frame.held.contains("key:SPACE"),space,"at {ms}");
        assert_eq!(buttons(&e)!=0,east,"at {ms}");
    }
    e.process(&InputEvent::Disconnected {time:time(201)});
    e.advance_input(time(226).host_ns);
    assert_eq!(buttons(&e),0);
}

#[test]
fn delay_is_bounded_and_digital_only() {
    let mut p = profile();
    let mut a = key(Trigger::Down);
    a.start_delay_ms = 1001;
    p.actions.push(a);
    assert!(p.validate().is_err());
    p.actions.clear();
    let mut b = pad("left_trigger",Trigger::Down,100);
    b.input = "left_trigger".into();
    b.end_delay_ms = 1;
    p.gamepad_bindings = Some(vec![b]);
    assert!(p.validate().is_err());
}

#[test]
fn delay_follows_recognition_and_toggle_off_cancels_a_pending_start() {
    let mut p = profile();
    let mut a = key(Trigger::Long);
    a.start_delay_ms = 40;
    a.end_delay_ms = 20;
    p.actions.push(a);
    let mut e = Engine::new(p.clone()).unwrap();
    press(&mut e, 1, true);
    e.advance_input(time(101).host_ns);
    assert_eq!(e.mapping_status()[0].reason, "waiting_start");
    e.advance_input(time(140).host_ns);
    assert!(e.frame.held.is_empty());
    e.advance_input(time(141).host_ns);
    assert!(e.frame.held.contains("key:SPACE"));
    press(&mut e, 170, false);
    assert_eq!(e.mapping_status()[0].reason, "waiting_end");
    e.advance_input(time(190).host_ns);
    assert!(e.frame.held.is_empty());

    p.actions[0].trigger = Trigger::Down;
    p.actions[0].toggle = true;
    let mut e = Engine::new(p).unwrap();
    press(&mut e, 1, true);
    press(&mut e, 2, false);
    press(&mut e, 11, true);
    press(&mut e, 12, false);
    e.advance_input(time(41).host_ns);
    assert!(e.frame.held.is_empty());
    press(&mut e, 50, true);
    press(&mut e, 51, false);
    e.advance_input(time(90).host_ns);
    assert!(e.frame.held.contains("key:SPACE"));
    press(&mut e, 101, true);
    e.advance_input(time(121).host_ns);
    assert!(e.frame.held.is_empty());
}

#[test]
fn changed_layer_discards_pending_delayed_output() {
    let mut p = profile();
    let mut a = key(Trigger::Down);
    a.start_delay_ms = 50;
    p.actions.push(a);
    let mut e = Engine::new(p.clone()).unwrap();
    press(&mut e, 1, true);
    p.actions[0].output = "key:E".into();
    e.apply_layer(p).unwrap();
    e.advance_input(time(61).host_ns);
    assert!(e.frame.held.is_empty());
    press(&mut e, 70, false);
    press(&mut e, 71, true);
    e.advance_input(time(121).host_ns);
    assert!(e.frame.held.contains("key:E"));
}
