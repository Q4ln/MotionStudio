//! Direct DualSense audio diagnostics. Only meters and transport state cross IPC.
//! Wire format references and SDL isolation rationale in docs/flexinput-reuse.md.
use super::dualsense_bt::{encode_speaker, speaker_encoder, PERIOD};
use crate::dualsense_relay::AudioOutput;
use anyhow::{ensure, Context, Result};
use flexinput_devices::{gyro::dualsense_bt_crc32, sdl_sys::hidapi};
use serde::{Deserialize, Serialize};
use std::{
    ffi::CString,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const MAX_CLIP: usize = 48000 * 10;
const LEASE: Duration = Duration::from_secs(2);
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Action {
    Monitor {
        gain: u16,
    },
    Record {
        gain: u16,
    },
    Gain {
        gain: u16,
    },
    Mute {
        muted: bool,
    },
    Play {
        output: AudioOutput,
        volume: u8,
        clip: bool,
    },
    Stop,
    Clear,
    Ping,
    End,
}
#[derive(Default, Clone, Debug, Serialize, Deserialize)]
pub struct Meter {
    pub session: u64,
    pub listening: bool,
    pub recording: bool,
    pub muted: bool,
    pub headset: bool,
    pub level: u8,
    pub peak: u8,
    pub clip_ms: usize,
    pub playing: Option<AudioOutput>,
    pub error: Option<String>,
}

fn sign<const N: usize>(mut data: [u8; N]) -> [u8; N] {
    let crc = dualsense_bt_crc32(&data[..N - 4]);
    data[N - 4..].copy_from_slice(&crc.to_le_bytes());
    data
}
fn mic_state(seq: u8, active: bool, muted: bool, headset: bool) -> [u8; 78] {
    let mut p = [0; 78];
    p[..5].copy_from_slice(&[0x31, seq << 4, 0x10, 0xc0, 0x83]);
    let live = active && !muted;
    p[9] = if live { 8 } else { 0 };
    p[10] = if headset { 8 } else { 9 };
    p[11] = muted as u8;
    p[12] = if live { 0x0f } else { 0x1f };
    p[40] = 1;
    sign(p)
}
fn mic_stream(seq: u8, active: bool) -> [u8; 142] {
    let mut p = [0; 142];
    p[..5].copy_from_slice(&[0x32, seq << 4, 0x91, 7, if active { 0xff } else { 0xfe }]);
    p[5..10].fill(64);
    p[10..13].copy_from_slice(&[seq & 15, 0x92, 64]);
    sign(p)
}

fn playback_frame(
    enc: &mut opus::Encoder,
    seq: u8,
    slot: u8,
    output: AudioOutput,
    volume: u8,
    pcm: &[[i16; 2]; 512],
) -> Result<[u8; 398]> {
    let settings = output.report(volume)?;
    let mut p = [0; 398];
    p[..4].copy_from_slice(&[0x36, seq << 4, 0x90, 63]);
    p[4..51].copy_from_slice(&settings);
    p[11] = 9;
    p[67..70].copy_from_slice(&[0x91, 7, 0xfe]);
    p[70..75].fill(64);
    p[75..78].copy_from_slice(&[
        slot,
        match output {
            AudioOutput::Speaker => 0x93,
            AudioOutput::Headphones => 0x96,
        },
        200,
    ]);
    encode_speaker(enc, pcm, &mut p[78..278])?;
    p[278..280].copy_from_slice(&[0x92, 64]);
    Ok(sign(p))
}

fn tone(i: usize, output: AudioOutput) -> [i16; 2] {
    let pos = i % 28800;
    if pos >= 24000 || i >= 57600 {
        return [0; 2];
    }
    let right = i >= 28800;
    let hz = if right { 660.0 } else { 440.0 };
    let fade = pos.min(23999 - pos).min(960) as f32 / 960.;
    let value = ((std::f32::consts::TAU * hz * pos as f32 / 48000.).sin() * fade * 6500.) as i16;
    match output {
        AudioOutput::Speaker => [value; 2],
        AudioOutput::Headphones if right => [0, value],
        _ => [value, 0],
    }
}

trait Wire {
    fn write(&mut self, p: &[u8]) -> Result<()>;
    fn read(&mut self, p: &mut [u8]) -> Result<usize>;
}
struct Hid(*mut hidapi::SDL_hid_device);
impl Drop for Hid {
    fn drop(&mut self) {
        unsafe {
            hidapi::SDL_hid_close(self.0);
        }
    }
}
// SDL's Windows HID backend pads short writes to OutputReportByteLength
// and can return the padded count, just like the BT haptics transport.
fn check_write(p: &[u8], n: i32) -> Result<()> {
    ensure!(
        n >= p.len() as i32,
        "Bluetooth audio write failed (0x{:02X}, {n}/{})",
        p[0],
        p.len()
    );
    Ok(())
}
impl Wire for Hid {
    fn write(&mut self, p: &[u8]) -> Result<()> {
        let n = unsafe { hidapi::SDL_hid_write(self.0, p.as_ptr(), p.len()) };
        check_write(p, n)
    }
    fn read(&mut self, p: &mut [u8]) -> Result<usize> {
        let n = unsafe { hidapi::SDL_hid_read_timeout(self.0, p.as_mut_ptr(), p.len(), 8) };
        ensure!(n >= 0, "Bluetooth audio disconnected");
        Ok(n as usize)
    }
}

struct Playback {
    encoder: opus::Encoder,
    volume: u8,
    clip: bool,
    cursor: usize,
    next: Instant,
}
struct Stream<W: Wire> {
    wire: W,
    gate: Arc<AtomicBool>,
    seq: u8,
    state_seq: u8,
    control_seq: u8,
    meter: Meter,
    decoder: opus::Decoder,
    gain: u16,
    down: bool,
    last_voice: Instant,
    clip: Vec<i16>,
    playback: Option<Playback>,
}
impl<W: Wire> Drop for Stream<W> {
    fn drop(&mut self) {
        let _ = self.stop();
        self.clip.fill(0);
    }
}
impl<W: Wire> Stream<W> {
    fn new(wire: W, gate: Arc<AtomicBool>, session: u64) -> Result<Self> {
        Ok(Self {
            wire,
            gate,
            seq: 0,
            state_seq: 0,
            control_seq: 0,
            meter: Meter {
                session,
                ..Default::default()
            },
            decoder: opus::Decoder::new(48000, opus::Channels::Mono)?,
            gain: 100,
            down: false,
            last_voice: Instant::now(),
            clip: vec![],
            playback: None,
        })
    }
    fn send(&mut self, p: &[u8]) -> Result<()> {
        // State, stream control and playback advance independently.
        let counter = match p[0] {
            0x31 => &mut self.state_seq,
            0x32 => &mut self.control_seq,
            _ => &mut self.seq,
        };
        *counter = counter.wrapping_add(1);
        self.wire.write(p)
    }
    fn state(&mut self, active: bool) -> Result<()> {
        self.send(&mic_state(
            self.state_seq,
            active,
            self.meter.muted,
            self.meter.headset,
        ))
    }
    fn stop(&mut self) -> Result<()> {
        self.playback = None;
        self.meter.playing = None;
        if self.meter.listening {
            let state = self.state(false);
            let end = self.send(&mic_stream(self.control_seq, false));
            // Retry both reports on failure via Drop. If the stream cannot be
            // closed the capture owner will reject re-use of this interface.
            state.and(end)?;
            self.meter.listening = false;
            self.meter.recording = false;
            self.meter.level = 0;
            self.down = false;
            self.gate.store(false, Ordering::Release);
        }
        Ok(())
    }
    fn action(&mut self, a: Action) -> Result<()> {
        match a {
            Action::Monitor { gain } | Action::Record { gain } => {
                self.gain = gain.min(200);
                if !self.meter.listening {
                    self.stop()?;
                    self.decoder.reset_state()?;
                    self.gate.store(true, Ordering::Release);
                    self.meter.listening = true;
                    self.meter.peak = 0;
                    self.last_voice = Instant::now();
                    self.state(true)?;
                    self.send(&mic_stream(self.control_seq, true))?;
                }
                if matches!(a, Action::Record { .. }) {
                    self.clip.fill(0);
                    self.clip.clear();
                    self.meter.clip_ms = 0;
                    self.meter.recording = true;
                }
            }
            Action::Gain { gain } => self.gain = gain.min(200),
            Action::Mute { muted } if self.meter.listening => {
                self.meter.muted = muted;
                self.meter.level = 0;
                self.last_voice = Instant::now();
                self.state(true)?;
            }
            Action::Play {
                output,
                volume,
                clip,
            } => {
                ensure!(!clip || !self.clip.is_empty(), "No recording");
                self.stop()?;
                self.playback = Some(Playback {
                    encoder: speaker_encoder()?,
                    volume,
                    clip,
                    cursor: 0,
                    next: Instant::now(),
                });
                self.meter.playing = Some(output);
            }
            Action::Stop => self.stop()?,
            Action::Clear => {
                self.stop()?;
                self.clip.fill(0);
                self.clip.clear();
                self.meter.clip_ms = 0;
            }
            _ => {}
        }
        Ok(())
    }
    fn input(&mut self, p: &[u8]) -> Result<()> {
        if p.len() < 2 || p[0] != 0x31 {
            return Ok(());
        }
        match p[1] & 15 {
            1 if p.len() >= 56 => {
                let down = p[11] & 4 != 0;
                let headset = p[55] & 2 != 0;
                let changed = self.meter.headset != headset;
                let toggle = down && !self.down;
                self.down = down;
                self.meter.headset = headset;
                if self.meter.listening && (toggle || changed) {
                    self.meter.muted ^= toggle;
                    self.meter.level = 0;
                    self.last_voice = Instant::now();
                    self.state(true)?;
                    if changed {
                        self.send(&mic_stream(self.control_seq, false))?;
                        self.send(&mic_stream(self.control_seq, true))?;
                    }
                }
            }
            2 if p.len() >= 74 && self.meter.listening && !self.meter.muted => {
                let mut samples = [0i16; 2880];
                let Ok(n) = self.decoder.decode(&p[3..74], &mut samples, false) else {
                    return Ok(());
                };
                self.last_voice = Instant::now();
                let mut peak = 0;
                for x in &mut samples[..n] {
                    *x = (*x as i32 * self.gain as i32 / 100).clamp(-32768, 32767) as i16;
                    peak = peak.max(x.unsigned_abs() as u32);
                }
                self.meter.level =
                    ((peak * 100 / 32768) as u8).max(self.meter.level.saturating_sub(4));
                self.meter.peak = self.meter.peak.max(self.meter.level);
                if self.meter.recording {
                    self.clip
                        .extend_from_slice(&samples[..n.min(MAX_CLIP - self.clip.len())]);
                    self.meter.clip_ms = self.clip.len() / 48;
                    if self.clip.len() == MAX_CLIP {
                        self.stop()?;
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }
    fn play(&mut self, output: AudioOutput) -> Result<()> {
        let player = self.playback.as_mut().unwrap();
        let now = Instant::now();
        let cursor = player.cursor;
        let end = if player.clip { self.clip.len() } else { 57600 };
        let pcm = std::array::from_fn(|j| {
            if player.clip {
                [self.clip.get(cursor + j).copied().unwrap_or_default(); 2]
            } else {
                tone(cursor + j, output)
            }
        });
        let frame = playback_frame(
            &mut player.encoder,
            self.seq,
            (cursor / 512) as u8,
            output,
            player.volume,
            &pcm,
        )?;
        player.next = (player.next + PERIOD).max(now);
        player.cursor += 512;
        self.send(&frame)?;
        if cursor >= end {
            self.stop()?;
        }
        Ok(())
    }
    fn run(&mut self, rx: mpsc::Receiver<(Instant, Action)>, view: &Mutex<Meter>) -> Result<()> {
        let mut lease = Instant::now();
        loop {
            let delay = self
                .playback
                .as_ref()
                .map(|p| p.next.saturating_duration_since(Instant::now()))
                .unwrap_or_default();
            match rx.recv_timeout(delay) {
                Ok((_, Action::End)) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Ok((when, a)) => {
                    if when.elapsed() >= LEASE {
                        break;
                    }
                    lease = when;
                    self.action(a)?;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if lease.elapsed() >= LEASE {
                        break;
                    }
                    if let Some(output) = self.meter.playing {
                        self.play(output)?;
                    } else {
                        let mut p = [0; 128];
                        let n = self.wire.read(&mut p)?;
                        self.input(&p[..n])?;
                        ensure!(
                            !self.meter.listening
                                || self.meter.muted
                                || self.last_voice.elapsed() < LEASE,
                            "No microphone audio"
                        );
                    }
                }
            }
            *view.lock().unwrap() = self.meter.clone();
        }
        self.stop()
    }
}

pub struct TestSession {
    pub id: u64,
    pub device: u32,
    view: Arc<Mutex<Meter>>,
    tx: mpsc::SyncSender<(Instant, Action)>,
    worker: Option<thread::JoinHandle<()>>,
}
impl TestSession {
    pub fn open(id: u64, device: &crate::sdl::Device, gate: Arc<AtomicBool>) -> Result<Self> {
        ensure!(
            !cfg!(test)
                && std::env::var_os("MOTION_STUDIO_DISABLE_PHYSICAL").is_none()
                && std::env::var("SDL_JOYSTICK_HIDAPI").as_deref() != Ok("0"),
            "Physical audio disabled"
        );
        ensure!(
            device.origin == crate::sdl::InputOrigin::Physical
                && crate::dualsense_relay::supports_triggers(device)
                && crate::sdl::Sdl::is_bluetooth(&device.path),
            "Select a Bluetooth DualSense"
        );
        let path = CString::new(device.path.clone())?;
        let (tx, rx) = mpsc::sync_channel(16);
        let view = Arc::new(Mutex::new(Meter {
            session: id,
            ..Default::default()
        }));
        let shared = view.clone();
        let worker = thread::Builder::new()
            .name("dualsense-audio-test".into())
            .spawn(move || {
                let result = (|| -> Result<()> {
                    let raw = unsafe { hidapi::SDL_hid_open_path(path.as_ptr()) };
                    ensure!(!raw.is_null(), "Cannot open Bluetooth audio");
                    let mut stream = Stream::new(Hid(raw), gate, id)?;
                    stream.run(rx, &shared)
                })();
                *shared.lock().unwrap() = Meter {
                    session: id,
                    error: result.err().map(|e| e.to_string()),
                    ..Default::default()
                };
            })?;
        Ok(Self {
            id,
            device: device.id,
            view,
            tx,
            worker: Some(worker),
        })
    }
    pub fn meter(&self) -> Option<Meter> {
        self.view.try_lock().ok().map(|m| m.clone())
    }
    pub fn finished(&self) -> bool {
        self.worker.as_ref().is_none_or(|w| w.is_finished())
    }
    pub fn request(&self, a: Action) -> Result<()> {
        self.tx
            .try_send((Instant::now(), a))
            .context("Audio test unavailable")
    }
}
impl Drop for TestSession {
    fn drop(&mut self) {
        if let Some(worker) = self.worker.take() {
            let _ = self.tx.send((Instant::now(), Action::End));
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct Mock(Vec<Vec<u8>>);
    impl Wire for Mock {
        fn write(&mut self, p: &[u8]) -> Result<()> {
            let end = p.len() - 4;
            assert_eq!(&p[end..], &dualsense_bt_crc32(&p[..end]).to_le_bytes());
            self.0.push(p.to_vec());
            Ok(())
        }
        fn read(&mut self, _: &mut [u8]) -> Result<usize> {
            anyhow::bail!("disconnected")
        }
    }
    #[test]
    fn windows_padded_writes_and_short_writes() {
        for (id, size) in [(0x31, 78), (0x32, 142), (0x36, 398)] {
            let p = vec![id; size];
            assert!(check_write(&p, size as i32).is_ok());
            assert!(check_write(&p, 547).is_ok());
            for n in [-1, 0, size as i32 - 1] {
                assert!(check_write(&p, n).is_err());
            }
        }
    }

    fn audio() -> [u8; 78] {
        let mut p = [0; 78];
        p[0] = 0x31;
        p[1] = 0x42;
        let mut enc =
            opus::Encoder::new(48000, opus::Channels::Mono, opus::Application::LowDelay).unwrap();
        enc.set_vbr(false).unwrap();
        enc.set_bitrate(opus::Bitrate::Bits(56800)).unwrap();
        let pcm: [i16; 480] = std::array::from_fn(|i| tone(i + 1000, AudioOutput::Speaker)[0]);
        assert_eq!(enc.encode(&pcm, &mut p[3..74]).unwrap(), 71);
        p
    }
    #[test]
    fn capture_headset_mute_edges_and_replay() -> Result<()> {
        let gate = Arc::new(AtomicBool::new(false));
        let mut s = Stream::new(Mock::default(), gate.clone(), 7)?;
        s.action(Action::Record { gain: 100 })?;
        assert!(gate.load(Ordering::Acquire));
        assert_eq!(s.wire.0[0][9], 8);
        assert_eq!(s.wire.0[1][4], 255);
        assert_eq!(s.wire.0[1][1], 0);
        let frame = audio();
        s.input(&frame[..73])?;
        assert!(s.clip.is_empty());
        s.input(&frame)?;
        assert_eq!(s.meter.clip_ms, 10);
        assert!(s.meter.peak > 0);
        let mut ctrl = [0; 78];
        ctrl[0] = 49;
        ctrl[1] = 1;
        ctrl[11] = 4;
        ctrl[55] = 2;
        s.input(&ctrl)?;
        s.input(&ctrl)?;
        assert!(s.meter.muted && s.meter.headset);
        assert_eq!(s.wire.0[2][10], 8);
        assert_eq!(s.wire.0[2][1], 16);
        assert_eq!(s.wire.0[3][1], 16);
        assert_eq!(s.wire.0[3][4], 254);
        assert_eq!(s.wire.0[4][4], 255);
        s.input(&frame)?;
        assert_eq!(s.meter.clip_ms, 10);
        s.action(Action::Mute { muted: false })?;
        s.action(Action::Stop)?;
        assert!(!gate.load(Ordering::Acquire));
        assert_eq!(s.wire.0.last().unwrap()[4], 254);
        for output in [AudioOutput::Headphones, AudioOutput::Speaker] {
            s.action(Action::Play {
                output,
                volume: 20,
                clip: true,
            })?;
            s.play(output)?;
            let p = s.wire.0.last().unwrap();
            assert_eq!(p.len(), 398);
            assert_eq!(
                p[76],
                if matches!(output, AudioOutput::Headphones) {
                    0x96
                } else {
                    0x93
                }
            );
            assert_eq!(p[4], output.report(20)?[0]);
            let mut dec = opus::Decoder::new(48000, opus::Channels::Stereo)?;
            assert_eq!(dec.decode(&p[78..278], &mut [0; 960], false)?, 480);
            s.play(output)?;
            assert!(s.meter.playing.is_none());
        }
        s.action(Action::Clear)?;
        assert!(s.clip.is_empty());
        Ok(())
    }
    #[test]
    fn cap_disconnect_and_expired_commands_release_microphone() -> Result<()> {
        let gate = Arc::new(AtomicBool::new(false));
        let mut s = Stream::new(Mock::default(), gate.clone(), 1)?;
        s.action(Action::Record { gain: 200 })?;
        s.clip.resize(MAX_CLIP - 1, 0);
        s.input(&audio())?;
        assert_eq!(s.clip.len(), MAX_CLIP);
        assert!(!s.meter.listening);
        let (tx, rx) = mpsc::sync_channel(2);
        tx.send((Instant::now() - LEASE, Action::Record { gain: 100 }))?;
        s.run(rx, &Mutex::default())?;
        assert!(!s.meter.listening);
        let (tx, rx) = mpsc::sync_channel(2);
        tx.send((Instant::now(), Action::Monitor { gain: 100 }))?;
        assert!(s.run(rx, &Mutex::default()).is_err());
        drop(s);
        assert!(!gate.load(Ordering::Acquire));
        assert_eq!(tone(1201, AudioOutput::Headphones)[1], 0);
        assert_eq!(tone(30001, AudioOutput::Headphones)[0], 0);
        Ok(())
    }
}
