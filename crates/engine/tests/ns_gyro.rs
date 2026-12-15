//! Synthetic SDL FIFO replay. Each Switch Pro report carries three IMU samples
//! with a shared arrival time and independent, advancing sensor timestamps.
use motion_core::{
    engine::{Engine, ImuState, InputEvent},
    profile::{GamepadTarget, GyroOutput, Profile, TimestampSource},
    storage::parse_profile,
    timing::{SampleTime, MAX_GAP_NS},
};

const STEP: u64 = 3_329_321;

fn time(i: u64) -> SampleTime {
    SampleTime {
        host_ns: 80_000_000_000 + (i / 3) * 3 * STEP,
        sensor_ns: (i + 1) * STEP,
    }
}

fn gyro(i: u64, yaw: f32) -> InputEvent {
    InputEvent::Gyro {
        time: time(i),
        value: [0., -yaw.to_radians(), 0.],
    }
}

fn profile() -> Profile {
    let mut p = parse_profile(include_str!("../../../examples/gyro-mouse.toml")).unwrap();
    p.gyro.activation = "always".into();
    p.gyro.timestamp_source = TimestampSource::Host;
    p
}

fn switch(p: Profile) -> Engine {
    let mut engine = Engine::new(p).unwrap();
    engine.set_source_identity(0x057e, 0x2009);
    engine
}

#[test]
fn switch_reports_integrate_every_sample_at_sensor_cadence() {
    let mut engine = switch(profile());
    let mut explicit = profile();
    explicit.gyro.timestamp_source = TimestampSource::Sensor;
    let mut reference = Engine::new(explicit).unwrap();
    let mut mismatches = 0;
    let mut moving = [0; 3];
    for i in 0..6003 {
        let slot = (i % 3) as usize;
        let event = gyro(i, [25., 110., 60.][slot]);
        let actual = engine.process(&event).mouse_delta;
        if actual != reference.process(&event).mouse_delta {
            mismatches += 1;
        }
        if actual[0] > 0. {
            moving[slot] += 1;
        }
    }
    let stats = &engine.clock.stats;
    assert_eq!(stats.samples, 6003);
    assert_eq!(stats.invalid_timestamps, 0);
    assert_eq!(stats.gaps, 0);
    assert_eq!(stats.integrated, 6002);
    assert!((stats.integrated_seconds - (6002 * STEP) as f64 * 1e-9).abs() < 1e-9);
    assert_eq!(mismatches, 0);
    assert_eq!(moving, [2000, 2001, 2001]);
}

#[test]
fn profile_handoff_keeps_the_switch_source_and_starts_a_new_baseline() {
    let mut first = switch(profile());
    for i in 0..3 {
        first.process(&gyro(i, 60.));
    }
    let mut next = Engine::new(profile()).unwrap();
    next.inherit_profile_input(&first, Default::default());
    assert_eq!(next.process(&gyro(3, 60.)).mouse_delta, [0.; 2]);
    for i in 4..9 {
        assert!(next.process(&gyro(i, 60.)).mouse_delta[0] > 0.);
    }
    assert_eq!(next.clock.stats.invalid_timestamps, 0);
}

#[test]
fn switch_measurement_accepts_shared_arrivals_and_rejects_real_gaps() {
    let mut engine = switch(profile());
    engine.begin_measurement("yaw").unwrap();
    for i in 0..301 {
        engine.process(&gyro(i, 90.));
    }
    let expected = 90. * (300 * STEP) as f32 * 1e-9;
    assert!(engine.motion.telemetry.measurement_error.is_none());
    assert!((engine.motion.telemetry.measured_degrees - expected).abs() < 0.01);
    assert_eq!(engine.process(&gyro(330, 90.)).mouse_delta, [0.; 2]);
    assert!(engine.motion.telemetry.measurement_error.is_some());
}

#[test]
fn switch_pause_edges_apply_in_fifo_order_within_a_report() {
    let mut p = profile();
    p.gyro.pause_input = Some("south".into());
    let mut engine = switch(p);
    for i in 0..4 {
        engine.process(&gyro(i, 60.));
    }
    assert!(engine.frame.mouse_delta[0] > 0.);
    let pause = |down| InputEvent::Button {
        time: SampleTime {
            host_ns: time(3).host_ns,
            sensor_ns: 0,
        },
        index: 0,
        down,
    };
    engine.process(&pause(true));
    assert_eq!(engine.process(&gyro(4, 60.)).mouse_delta, [0.; 2]);
    engine.process(&pause(false));
    // The last sample shares the release's host time. Motion starts at the next report.
    assert_eq!(engine.process(&gyro(5, 60.)).mouse_delta, [0.; 2]);
    assert!(engine.process(&gyro(6, 60.)).mouse_delta[0] > 0.);
}

#[test]
fn switch_imu_forwards_sensor_time_and_expires_on_host_time() {
    let mut p = profile();
    p.virtual_gamepad = GamepadTarget::DualSense;
    p.gyro.output = GyroOutput::DualSenseImu;
    let mut engine = switch(p);
    for i in 0..9 {
        engine.process(&InputEvent::Accel {
            time: time(i),
            value: [0., 9.80665, 0.],
        });
        let imu = engine.process(&gyro(i, 60.)).imu;
        if i == 0 {
            assert_eq!(imu, ImuState::Neutral);
            continue;
        }
        let ImuState::Sample(sample) = imu else {
            panic!("missing IMU sample {i}")
        };
        assert_eq!(sample.timestamp_ns, time(i).sensor_ns);
    }
    engine.advance_output(0.001, time(8).host_ns + MAX_GAP_NS);
    assert_eq!(engine.frame.imu, ImuState::Neutral);
}

#[test]
fn switch_right_stick_survives_the_end_of_each_report_and_releases_on_silence() {
    let mut p = profile();
    p.virtual_gamepad = GamepadTarget::Xbox360;
    p.gyro.output = GyroOutput::RightStick;
    let mut engine = switch(p);
    for i in 0..30 {
        engine.process(&gyro(i, 90.));
        if i % 3 == 2 {
            let output = engine.advance_output(0.002, time(i).host_ns);
            assert!(output.pad.unwrap().right_x > 0);
        }
    }
    engine.advance_output(0.002, time(29).host_ns + MAX_GAP_NS);
    assert_eq!(engine.frame.pad.unwrap().right_x, 0);
}

#[test]
fn batch_timing_is_device_local_and_requires_a_working_sensor_clock() {
    let mut engine = switch(profile());
    let clock = &mut engine.clock;
    let sample = |ms, tick| SampleTime {
        host_ns: ms,
        sensor_ns: tick,
    };
    assert!(clock.step(sample(1000, 0)).is_none());
    assert!(clock.step(sample(2000, 0)).is_some());
    assert!(!clock.uses_batch_clock());
    clock.step(sample(3000, 100));
    assert!(clock.step(sample(3000, 200)).is_some());
    assert!(clock.uses_batch_clock());
    assert!(clock.step(sample(3000, 200)).is_none());
    assert!(!clock.uses_batch_clock());
    assert!(clock.step(sample(4000, 300)).is_none());
    assert!(clock.step(sample(4000, 400)).is_some());
    assert!(clock.step(sample(5000, 0)).is_none());
    assert!(!clock.uses_batch_clock());
    assert!(clock.step(sample(6000, 500)).is_none());
    assert!(clock.step(sample(6000, 600)).is_some());
    assert!(clock.step(sample(5999, 700)).is_none());
    assert!(clock.step(sample(7000, 800)).is_none());
    assert!(clock.step(sample(7000 + MAX_GAP_NS + 1, 900)).is_none());
    assert_eq!(clock.stats.gaps, 1);
    assert_eq!(clock.stats.invalid_timestamps, 3);
    engine.set_source_identity(0x054c, 0x0ce6);
    assert!(!engine.clock.uses_batch_clock());
    assert!(engine.clock.step(time(0)).is_none());
    assert!(engine.clock.step(time(1)).is_none());
    assert_eq!(engine.clock.stats.invalid_timestamps, 4);
}

#[test]
fn layer_clock_changes_retain_switch_identity_without_sharing_intervals() {
    let mut engine = switch(profile());
    engine.process(&gyro(0, 60.));
    engine.process(&gyro(1, 60.));
    assert!(engine.clock.uses_batch_clock());
    let mut layer = profile();
    layer.gyro.timestamp_source = TimestampSource::Sensor;
    engine.apply_layer(layer).unwrap();
    assert!(!engine.clock.uses_batch_clock());
    engine.process(&gyro(2, 60.));
    assert_eq!(engine.clock.stats.integrated, 0);
    engine.apply_layer(profile()).unwrap();
    assert!(engine.clock.uses_batch_clock());
    engine.process(&gyro(3, 60.));
    engine.process(&gyro(4, 60.));
    assert_eq!(engine.clock.stats.integrated, 1);
}
