//! Explorer launches are requests to preview a local file, never to apply a profile.
use std::{
    fs::OpenOptions,
    io::{self, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Component, Path, PathBuf, Prefix},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::AsyncReadExt, net::windows::named_pipe::ServerOptions, time::timeout};
use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;

const MAX_PATH_BYTES: usize = 128 * 1024;

fn local_config(path: &Path) -> bool {
    // A second process may only request a local .msconfig preview. No URLs,
    // network paths, device names, alternate data streams, or arbitrary commands.
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    matches!(prefix.kind(), Prefix::Disk(_))
        && path.is_absolute()
        && path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("msconfig"))
        && path.to_str().is_some_and(|s| !s[2..].contains([':', '\0']))
}

pub fn launch_file() -> Option<PathBuf> {
    std::env::args_os().skip(1).find_map(|arg| {
        let path = PathBuf::from(arg);
        if !path.extension()?.eq_ignore_ascii_case("msconfig") {
            return None;
        }
        let path = std::path::absolute(path).ok()?;
        local_config(&path).then_some(path)
    })
}

// Keep paths until the main WebView has installed its listener, including cold start.
pub struct Pending(Mutex<Vec<PathBuf>>);

impl Pending {
    pub fn new(initial: Option<PathBuf>) -> Self {
        Self(Mutex::new(initial.into_iter().collect()))
    }
}

#[tauri::command]
pub fn take_config_files(
    window: tauri::WebviewWindow,
    pending: State<'_, Pending>,
) -> Vec<PathBuf> {
    if window.label() != "main" {
        return vec![];
    }
    std::mem::take(&mut *pending.0.lock().unwrap())
}

fn pipe_name() -> io::Result<String> {
    let mut session = 0;
    if unsafe { ProcessIdToSessionId(std::process::id(), &mut session) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(format!(r"\\.\pipe\MotionStudio.Profile.{session}"))
}

pub fn forward(path: &Path) {
    // The first instance may still be starting or redirecting a portable update.
    if let (Ok(name), Some(value)) = (pipe_name(), path.to_str()) {
        for _ in 0..80 {
            if let Ok(mut pipe) = OpenOptions::new()
                .write(true)
                .security_qos_flags(0) // SECURITY_ANONYMOUS
                .open(&name)
            {
                if pipe
                    .write_all(&(value.len() as u32).to_le_bytes())
                    .and_then(|_| pipe.write_all(value.as_bytes()))
                    .is_ok()
                {
                    return;
                }
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONWARNING, MB_OK};
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            windows_sys::core::w!("请在已打开的 Motion Studio 中选择「导入配置」。\nChoose Import profile in the running Motion Studio window."),
            windows_sys::core::w!("Motion Studio"),
            MB_OK | MB_ICONWARNING,
        );
    }
}

pub fn listen(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let result = receive(&app).await;
        if let Err(error) = result {
            eprintln!("Motion Studio profile open: {error}");
        }
    });
}

async fn read_path(pipe: &mut tokio::net::windows::named_pipe::NamedPipeServer) -> Option<PathBuf> {
    let len = pipe.read_u32_le().await.ok()? as usize;
    if len == 0 || len > MAX_PATH_BYTES {
        return None;
    }
    let mut bytes = vec![0u8; len];
    pipe.read_exact(&mut bytes).await.ok()?;
    let path = PathBuf::from(String::from_utf8(bytes).ok()?);
    local_config(&path).then_some(path)
}

async fn receive(app: &AppHandle) -> io::Result<()> {
    let name = pipe_name()?;
    let mut pipe = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .access_outbound(false)
        .create(&name)?;
    loop {
        pipe.connect().await?;
        let read = timeout(Duration::from_secs(2), read_path(&mut pipe)).await;
        // Create the next listener before dropping the previous pipe instance.
        pipe = ServerOptions::new()
            .reject_remote_clients(true)
            .access_outbound(false)
            .create(&name)?;
        let Ok(Some(path)) = read else { continue };
        let pending = app.state::<Pending>();
        {
            let mut files = pending.0.lock().unwrap();
            if files.len() >= 32 || files.contains(&path) {
                continue;
            }
            files.push(path);
        }
        crate::tray::restore_main(app.clone());
        let _ = app.emit_to("main", "studio-config-ready", ());
    }
}
