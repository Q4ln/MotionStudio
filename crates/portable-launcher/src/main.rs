#![windows_subsystem = "windows"]

use portable_launcher::{show_error, Layout};

fn launch() -> anyhow::Result<()> {
    let exe = std::env::current_exe()?;
    let layout = Layout::resolve(&exe, false, false, None)?;
    let target = layout.launch_target(&exe, option_env!("MS_RUNTIME_SHA256"))?;
    if let Err(error) = std::process::Command::new(target)
        .args(std::env::args_os().skip(1))
        .spawn()
    {
        let _ = layout.rollback();
        return Err(error.into());
    }
    Ok(())
}

fn main() {
    if let Err(error) = launch() {
        show_error(&error);
    }
}
