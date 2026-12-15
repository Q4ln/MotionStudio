//! Resolve the data root before creating the first WebView. Updated binaries
//! live under Versions, but every external shortcut keeps pointing at the root.
use anyhow::{ensure, Context, Result};
use motion_core::storage::atomic_write;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub const FLAG: &str = "portable.flag";
pub const EXE: &str = "Motion Studio.exe";
const STATE: &str = "portable-versions.json";
const VERSIONS: &str = "Versions";

#[derive(Clone, Debug)]
pub struct Layout {
    pub entry: PathBuf,
    pub data: Option<PathBuf>,
    pub portable: bool,
    pub development: bool,
}
impl Layout {
    pub fn detect() -> Result<Self> {
        use tauri::utils::{config::BundleType, platform::bundle_type};
        let exe = std::env::current_exe()?;
        let custom = std::env::var_os("MOTION_STUDIO_DATA_DIR")
            .filter(|v| !v.is_empty())
            .map(std::path::absolute)
            .transpose()?;
        Self::resolve(
            &exe,
            cfg!(debug_assertions),
            bundle_type() == Some(BundleType::Nsis),
            custom,
        )
    }
    fn resolve(
        exe: &Path,
        development: bool,
        installed: bool,
        custom: Option<PathBuf>,
    ) -> Result<Self> {
        let dir = exe.parent().context("Missing application directory")?;
        let portable = !development && (!installed || dir.join(FLAG).try_exists()?);
        let mut entry = exe.to_owned();
        if portable
            && dir
                .parent()
                .and_then(Path::file_name)
                .is_some_and(|v| v == VERSIONS)
            && dir
                .file_name()
                .and_then(|s| s.to_str())
                .is_some_and(valid_slot)
        {
            let root = dir
                .parent()
                .unwrap()
                .parent()
                .context("Missing portable root")?;
            ensure!(
                root.join(FLAG).is_file() && root.join(EXE).is_file(),
                "Missing portable launcher"
            );
            entry = root.join(EXE);
        }
        let data = custom.or_else(|| {
            if development {
                Some(
                    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                        .parent()
                        .unwrap()
                        .join("target/studio-dev-data/Studio"),
                )
            } else if portable {
                Some(entry.parent().unwrap().join("Data/Studio"))
            } else {
                None
            }
        });
        Ok(Self {
            entry,
            data,
            portable,
            development,
        })
    }
    pub fn root(&self) -> &Path {
        self.entry.parent().unwrap()
    }
    pub fn managed(&self) -> bool {
        self.portable && self.data.as_deref() == Some(self.root().join("Data/Studio").as_path())
    }
    pub fn initialize(&self) -> Result<()> {
        if let Some(path) = &self.data {
            fs::create_dir_all(path)?;
            tempfile::NamedTempFile::new_in(path).context("Cannot write application data")?;
            let web = if self.managed() {
                self.root().join("Data/WebView2")
            } else {
                path.join("WebView2")
            };
            fs::create_dir_all(&web)?;
            // WebView2 applies this process-local override to all Studio windows.
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", web);
        }
        Ok(())
    }
    pub fn versions(&self) -> PathBuf {
        self.root().join(VERSIONS)
    }
    pub fn redirect(&self, exe: &Path) -> Result<Option<PathBuf>> {
        if !self.portable || exe != self.entry {
            return Ok(None);
        }
        let Some(state) = self.state()? else {
            return Ok(None);
        };
        if state.active.id.is_empty() {
            return Ok(None);
        }
        match self.verify(&state.active) {
            Ok(target) => Ok(Some(target)),
            Err(_) => self
                .rollback()
                .map(|file| (file != self.entry).then_some(file)),
        }
    }
    fn state(&self) -> Result<Option<VersionState>> {
        let path = self.root().join(STATE);
        if !path.try_exists()? {
            return Ok(None);
        }
        Ok(Some(serde_json::from_slice(&fs::read(path)?)?))
    }
    fn verify(&self, slot: &Slot) -> Result<PathBuf> {
        let target = if slot.id.is_empty() {
            self.entry.clone()
        } else {
            ensure!(valid_slot(&slot.id), "Invalid application slot");
            let dir = self.versions().join(&slot.id);
            ensure!(
                dir.join(FLAG).is_file() && dir.join("resources/motion-engine.exe").is_file(),
                "Missing version resources"
            );
            dir.join(EXE)
        };
        ensure!(
            digest(&target)? == slot.hash,
            "Application checksum mismatch"
        );
        Ok(target)
    }
    fn switch(&self, state: VersionState) -> Result<PathBuf> {
        let exe = self.verify(&state.active)?;
        atomic_write(
            &self.root().join(STATE),
            &serde_json::to_vec_pretty(&state)?,
        )?;
        Ok(exe)
    }
    // A pinned shortcut can point to an older Versions/<id> executable.
    // Check before extraction and again at activation so a stale process
    // cannot overwrite the active version or its rollback target.
    fn current_slot(&self, current: &Path) -> Result<Option<Slot>> {
        match self.state()? {
            Some(state) => {
                let path = self.verify(&state.active)?;
                Ok((path == current).then_some(state.active))
            }
            None if current == self.entry => Ok(Some(Slot {
                id: String::new(),
                version: env!("CARGO_PKG_VERSION").into(),
                hash: digest(current)?,
            })),
            None => Ok(None),
        }
    }
    pub fn is_active(&self, current: &Path) -> Result<bool> {
        Ok(self.current_slot(current)?.is_some())
    }
    pub fn activate(&self, dir: &Path, version: &str, current: &Path) -> Result<PathBuf> {
        ensure!(
            self.portable && dir.parent() == Some(self.versions().as_path()),
            "Invalid portable destination"
        );
        let previous = self.current_slot(current)?.context("Inactive portable version")?;
        let active = Slot {
            id: dir.file_name().unwrap().to_string_lossy().into_owned(),
            version: version.into(),
            hash: digest(&dir.join(EXE))?,
        };
        self.switch(VersionState { active, previous })
    }
    pub fn previous(&self) -> Result<Option<String>> {
        if !self.portable {
            return Ok(None);
        }
        Ok(self.state()?.map(|state| state.previous.version))
    }
    pub fn rollback(&self) -> Result<PathBuf> {
        ensure!(self.portable, "Portable mode required");
        let mut state = self.state()?.context("Missing previous version")?;
        std::mem::swap(&mut state.active, &mut state.previous);
        self.switch(state)
    }
}
#[derive(Serialize, Deserialize)]
struct VersionState {
    active: Slot,
    previous: Slot,
}
#[derive(Serialize, Deserialize)]
struct Slot {
    id: String,
    version: String,
    hash: String,
}
fn valid_slot(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}
fn digest(file: &Path) -> Result<String> {
    Ok(format!("{:x}", Sha256::digest(fs::read(file)?)))
}

pub fn show_error(error: &anyhow::Error) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let message=format!("Motion Studio could not open its application or data directory.\nPlease use a writable folder.\n\n{error:#}\0");
    let wide: Vec<_> = message.encode_utf16().collect();
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide.as_ptr(),
            windows_sys::core::w!("Motion Studio"),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dev_and_portable_never_fall_back_to_installed_data() {
        let d = tempfile::tempdir().unwrap();
        let exe = d.path().join(EXE);
        assert!(Layout::resolve(&exe, false, true, None)
            .unwrap()
            .data
            .is_none());
        fs::write(d.path().join(FLAG), "1").unwrap();
        let portable = Layout::resolve(&exe, false, true, None).unwrap();
        assert!(portable.managed());
        let dev = Layout::resolve(&exe, true, false, None).unwrap();
        assert!(
            dev.development
                && !dev.portable
                && dev.data.unwrap().ends_with("studio-dev-data/Studio")
        );
        let custom = d.path().join("LabData");
        assert_eq!(
            Layout::resolve(&exe, false, false, Some(custom.clone()))
                .unwrap()
                .data,
            Some(custom)
        );
    }
    #[test]
    fn fixed_entry_preserves_data_across_two_updates_and_rollback() {
        let root = tempfile::tempdir().unwrap();
        let base = root.path().join(EXE);
        fs::write(&base, b"old").unwrap();
        fs::write(root.path().join(FLAG), "1").unwrap();
        let app = Layout::resolve(&base, false, false, None).unwrap();
        let data = app.data.as_ref().unwrap();
        fs::create_dir_all(data).unwrap();
        fs::write(data.join("settings.json"), b"original").unwrap();
        let mut current = base.clone();
        for version in ["1.0.0", "1.1.0"] {
            let dir = app
                .versions()
                .join(uuid::Uuid::new_v4().simple().to_string());
            fs::create_dir_all(dir.join("resources")).unwrap();
            for file in [EXE, FLAG, "resources/motion-engine.exe"] {
                fs::write(dir.join(file), version).unwrap()
            }
            current = app.activate(&dir, version, &current).unwrap();
            assert_eq!(app.redirect(&base).unwrap(), Some(current.clone()));
            let next = Layout::resolve(&current, false, true, None).unwrap();
            assert_eq!(next.data, app.data);
            assert!(next.redirect(&current).unwrap().is_none());
        }
        assert_eq!(app.previous().unwrap().unwrap(), "1.0.0");
        assert!(app.is_active(&current).unwrap());
        assert!(!app.is_active(&base).unwrap());
        let old = app.verify(&app.state().unwrap().unwrap().previous).unwrap();
        assert!(!app.is_active(&old).unwrap());
        let before = fs::read(root.path().join(STATE)).unwrap();
        assert!(app.activate(current.parent().unwrap(), "1.2.0", &old).is_err());
        assert_eq!(fs::read(root.path().join(STATE)).unwrap(), before);
        let first = app.rollback().unwrap();
        assert!(app.is_active(&first).unwrap());
        assert_eq!(fs::read_to_string(&first).unwrap(), "1.0.0");
        fs::write(&first, "corrupt").unwrap();
        assert_eq!(app.redirect(&base).unwrap(), Some(current));
        assert_eq!(fs::read(data.join("settings.json")).unwrap(), b"original");
        assert!(!valid_slot("../other"));
    }
}
