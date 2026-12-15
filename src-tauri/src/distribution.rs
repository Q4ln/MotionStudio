pub use portable_launcher::{Layout, show_error};
pub fn detect() -> anyhow::Result<Layout> {
    use tauri::utils::{config::BundleType, platform::bundle_type};
    let exe = std::env::current_exe()?;
    let custom = std::env::var_os("MOTION_STUDIO_DATA_DIR")
        .filter(|v| !v.is_empty())
        .map(std::path::absolute)
        .transpose()?;
    Layout::resolve(
        &exe,
        cfg!(debug_assertions),
        bundle_type() == Some(BundleType::Nsis),
        custom,
    )
}
