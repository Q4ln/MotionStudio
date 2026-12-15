use super::*;

fn game(id: &str) -> Focus {
    Focus::Game {
        pid: 1,
        game: id.into(),
        entry: format!("{id}-default"),
    }
}

#[test]
fn focus_must_be_continuous_and_unknown_is_not_desktop() {
    let mut stable = Stable::default();
    let begin = Instant::now();
    let at = |ms| begin + Duration::from_millis(ms);
    let a = game("a");
    assert!(!stable.ready(Some(&a), at(0)));
    assert!(!stable.ready(Some(&a), at(499)));
    assert!(!stable.ready(None, at(500)));
    assert!(!stable.ready(Some(&a), at(502)));
    assert!(stable.ready(Some(&a), at(1002)));
    assert!(!stable.ready(Some(&game("b")), at(1200)));
    assert!(!stable.ready(Some(&a), at(1300)));
}

#[test]
fn game_badge_requires_confirmed_focus_and_never_uses_the_selected_profile() {
    let mut snapshot = Snapshot {
        game_selection: Some((1, "b-default".into())),
        ..Default::default()
    };
    assert!(serde_json::to_value(&snapshot)
        .unwrap()
        .get("detected_game")
        .is_none());
    let a = game("a");
    let mut stable = Stable::default();
    let start = Instant::now();
    for ms in [0, 499, 500] {
        let confirmed = stable.ready(Some(&a), start + Duration::from_millis(ms));
        snapshot.detected_game = detected_game(confirmed.then_some("a"), confirmed.then_some(&a));
        assert_eq!(snapshot.detected_game.is_some(), ms >= 500);
    }
    assert_eq!(
        serde_json::to_value(&snapshot).unwrap()["detected_game"],
        serde_json::json!({"id":"a","foreground":true})
    );
    for focus in [None, Some(&Focus::Desktop), Some(&game("b"))] {
        assert_eq!(
            detected_game(Some("a"), focus),
            Some(DetectedGame {
                id: "a".into(),
                foreground: false
            })
        );
    }
    assert_eq!(detected_game(None, Some(&a)), None);
}

#[test]
fn background_badge_requires_a_live_process_still_linked_to_the_same_game() {
    let path = r"C:\Games\Example.exe";
    let mut prefs = GameDetection {
        enabled: true,
        links: vec![motion_core::game_detection::GameLink {
            game_id: "a".into(),
            executables: vec![path.into()],
            ..Default::default()
        }],
        ..Default::default()
    };
    assert!(linked_process(&prefs, "a", path, true));
    assert!(!linked_process(&prefs, "a", path, false));
    assert!(!linked_process(&prefs, "b", path, true));
    prefs.enabled = false;
    assert!(!linked_process(&prefs, "a", path, true));
    prefs.enabled = true;
    prefs.links.clear();
    assert!(!linked_process(&prefs, "a", path, true));
}

#[test]
fn idle_is_selection_only_and_running_keeps_manual_edits() {
    for pad in [None, Some("pad")] {
        let mut s = Session::default();
        let p = GameDetection::default();
        let a = game("a");
        let enter = s.step(&a, &p, "home", pad, |_| true).unwrap();
        assert_eq!(enter.target.as_deref(), Some("a-default"));
        assert_eq!(enter.output, Output::Unchanged);
        assert!(s.step(&a, &p, "manual", pad, |_| true).is_none());
        assert_eq!(
            s.step(&Focus::Desktop, &p, "manual", pad, |_| true),
            Some(Plan::default())
        );
        assert!(s
            .step(&Focus::Desktop, &p, "manual", pad, |_| true)
            .is_none());
        assert_eq!(
            s.step(&a, &p, "manual", pad, |_| true),
            Some(Plan::default())
        );
        let exit = s
            .step(&Focus::Desktop, &p, "manual", pad, |_| false)
            .unwrap();
        assert_eq!(
            exit,
            Plan {
                target: Some("home".into()),
                output: Output::Unchanged
            }
        );
        assert!(s
            .step(&Focus::Desktop, &p, "home", pad, |_| false)
            .is_none());
    }
}

#[test]
fn keep_adopts_profile_applied_in_studio_while_game_is_in_background() {
    let mut session = Session::default();
    let prefs = GameDetection::default();
    let pad = Some("pad");
    session.step(&game("a"), &prefs, "home", pad, |_| true);
    session.step(&Focus::Desktop, &prefs, "a-default", pad, |_| true);
    assert!(session
        .step(&Focus::Desktop, &prefs, "alternate", pad, |_| true)
        .is_none());
    let back = session
        .step(&game("a"), &prefs, "alternate", pad, |_| true)
        .unwrap();
    assert_eq!(back, Plan::default());
    assert_eq!(session.profiles[0].1, "alternate");
    let exit = session
        .step(&Focus::Desktop, &prefs, "alternate", pad, |_| false)
        .unwrap();
    assert_eq!(exit.target.as_deref(), Some("home"));
}

#[test]
fn keep_then_switch_to_another_game_preserves_the_shortcut_profile() {
    let mut s = Session::default();
    let p = GameDetection::default();
    s.step(&game("a"), &p, "home", Some("pad"), |_| true);
    s.step(&Focus::Desktop, &p, "a-default", Some("pad"), |_| true);
    s.step(&game("b"), &p, "a-other", Some("pad"), |_| true);
    let back = s
        .step(&game("a"), &p, "b-default", Some("pad"), |_| true)
        .unwrap();
    assert_eq!(back.target.as_deref(), Some("a-other"));
    assert_eq!(back.output, Output::Unchanged);
}

#[test]
fn two_games_restore_each_choice_and_original_after_both_exit() {
    let mut s = Session::default();
    let p = GameDetection {
        on_blur: BlurAction::Desktop,
        desktop_profile: "desktop".into(),
        ..Default::default()
    };
    s.step(&game("a"), &p, "home", None, |_| true);
    assert_eq!(
        s.step(&game("b"), &p, "a2", None, |_| true)
            .unwrap()
            .target
            .as_deref(),
        Some("b-default")
    );
    assert_eq!(
        s.step(&Focus::Desktop, &p, "b2", None, |_| true)
            .unwrap()
            .target
            .as_deref(),
        Some("desktop")
    );
    assert_eq!(
        s.step(&game("b"), &p, "desktop", None, |_| true)
            .unwrap()
            .target
            .as_deref(),
        Some("b2")
    );
    assert_eq!(
        s.step(&game("a"), &p, "b2", None, |id| id == "a")
            .unwrap()
            .target
            .as_deref(),
        Some("a2")
    );
    assert_eq!(
        s.step(&Focus::Desktop, &p, "a2", None, |_| false)
            .unwrap()
            .target
            .as_deref(),
        Some("home")
    );
}

#[test]
fn auto_start_is_once_and_restore_releases_only_automatic_output() {
    let p = GameDetection {
        auto_start: true,
        ..Default::default()
    };
    for had_mapping in [false, true] {
        let mut s = Session::default();
        let enter = s
            .step(&game("a"), &p, "home", had_mapping.then_some("pad"), |_| {
                true
            })
            .unwrap();
        assert_eq!(
            enter.output,
            if had_mapping {
                Output::Unchanged
            } else {
                Output::Start
            }
        );
        assert!(s.step(&game("a"), &p, "a", Some("pad"), |_| true).is_none());
        let exit = s
            .step(&Focus::Desktop, &p, "a", Some("pad"), |_| false)
            .unwrap();
        assert_eq!(
            exit.output,
            if had_mapping {
                Output::Unchanged
            } else {
                Output::Stop
            }
        );
    }
}

#[test]
fn pause_only_resumes_its_own_device_unless_user_stopped() {
    let p = GameDetection {
        auto_start: true,
        on_blur: BlurAction::Pause,
        ..Default::default()
    };
    for stop in [false, true] {
        let mut s = Session::default();
        s.step(&game("a"), &p, "home", Some("pad"), |_| true);
        assert_eq!(
            s.step(&Focus::Desktop, &p, "manual", Some("pad"), |_| true)
                .unwrap()
                .output,
            Output::Stop
        );
        assert!(s.block_arrivals());
        if stop {
            s.stop();
        }
        let back = s.step(&game("a"), &p, "manual", None, |_| true).unwrap();
        assert_eq!(back.target.as_deref(), Some("manual"));
        assert_eq!(s.block_arrivals(), stop);
        assert_eq!(
            back.output,
            if stop {
                Output::Unchanged
            } else {
                Output::Resume("pad".into())
            }
        );
        if stop {
            assert_eq!(
                s.step(&game("b"), &p, "manual", None, |_| true)
                    .unwrap()
                    .output,
                Output::Unchanged
            );
            s.step(&Focus::Desktop, &p, "b", None, |_| false);
            assert!(!s.block_arrivals());
            assert_eq!(
                s.step(&game("a"), &p, "home", None, |_| true)
                    .unwrap()
                    .output,
                Output::Start
            );
        }
    }
}

#[test]
fn exit_overrides_are_independent_of_blur() {
    for (on_exit, output, target) in [
        (ExitAction::Keep, Output::Unchanged, None),
        (ExitAction::Desktop, Output::Unchanged, Some("desktop")),
        (ExitAction::Stop, Output::Stop, None),
    ] {
        let mut s = Session::default();
        let p = GameDetection {
            on_exit,
            desktop_profile: "desktop".into(),
            ..Default::default()
        };
        s.step(&game("a"), &p, "home", Some("pad"), |_| true);
        let exit = s
            .step(&Focus::Desktop, &p, "a", Some("pad"), |_| false)
            .unwrap();
        assert_eq!(exit.output, output);
        assert_eq!(exit.target.as_deref(), target);
    }
}

#[test]
fn faults_worker_restart_and_manual_stop_cancel_pending_resume() {
    for (state, worker, stop) in [("idle", 1, false), ("faulted", 0, false), ("idle", 0, true)] {
        let mut monitor = Monitor::default();
        monitor.worker = Some(0);
        monitor.session.original = Some(("home".into(), true));
        monitor.session.paused = Some("pad".into());
        let mut snapshot = Snapshot {
            engine_ready: true,
            restart_count: worker,
            ..Default::default()
        };
        snapshot.status.state = state.into();
        monitor.interrupt(&snapshot, stop);
        assert!(monitor.session.paused.is_none());
        assert!(monitor.session.stopped);
    }
}

#[test]
fn auto_start_requires_an_unambiguous_physical_pad_and_safe_state() {
    let mut snapshot = Snapshot {
        engine_ready: true,
        devices_ready: true,
        ..Default::default()
    };
    snapshot.status.state = "observing".into();
    assert!(available(&snapshot));
    for state in [
        "waiting",
        "faulted",
        "capturing",
        "calibrating",
        "preparing_output",
    ] {
        snapshot.status.state = state.into();
        assert!(!available(&snapshot));
    }
    snapshot.status.state = "idle".into();
    snapshot.status.binding_capture = true;
    assert!(!available(&snapshot));
    snapshot.status.binding_capture = false;
    snapshot.status.ui_navigation = true;
    assert!(!available(&snapshot));
    snapshot.status.ui_navigation = false;
    let pad = |path: &str| {
        serde_json::from_value::<Device>(serde_json::json!({"name":"Mock","path":path,"id":1,"product":0,"vendor":0,"origin":"physical","gyro":true,"accelerometer":true,"gamepad":true,"buttons":[]})).unwrap()
    };
    assert!(physical_pad(&snapshot, "").is_none());
    snapshot.devices = vec![pad("one"), pad("two")];
    assert!(physical_pad(&snapshot, "").is_none());
    assert!(physical_pad(&snapshot, "one").is_some());
    snapshot.devices[0].origin = InputOrigin::Virtual;
    assert!(physical_pad(&snapshot, "one").is_none());
    snapshot.devices[0].origin = InputOrigin::Unknown;
    assert!(physical_pad(&snapshot, "one").is_none());
    snapshot.devices[1].name = "HIDMaestro XInput Companion".into();
    assert!(physical_pad(&snapshot, "").is_none());
}
