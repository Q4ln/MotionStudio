//! Resolve the data root before creating the first WebView. Updated binaries
//! live under Versions, but every external shortcut keeps pointing at the root.
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub const FLAG: &str = "portable.flag";
pub const EXE: &str = "Motion Studio.exe";
pub const RUNTIME: &str = "StudioRuntime.exe";
const BACKUP: &str = "StudioRuntime.bak";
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
    pub fn resolve(
        exe: &Path,
        development: bool,
        installed: bool,
        custom: Option<PathBuf>,
    ) -> Result<Self> {
        let dir = exe.parent().context("Missing application directory")?;
        let portable = !development && (!installed || dir.join(FLAG).try_exists()?);
        let mut entry = if portable && exe.file_name().is_some_and(|name| name == RUNTIME) {
            dir.join(EXE)
        } else {
            exe.to_owned()
        };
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
    // Old updaters verify and start Motion Studio.exe *inside* the new
    // slot. That file is now a launcher bound to the packaged runtime.
    pub fn launch_target(&self, exe: &Path, packaged_hash: Option<&str>) -> Result<PathBuf> {
        let Some(mut state) = self.state()? else {
            ensure!(exe == self.entry, "Missing portable state");
            let runtime = self.root().join(RUNTIME);
            ensure!(
                Some(digest(&runtime)?.as_str()) == packaged_hash,
                "Invalid portable runtime"
            );
            return Ok(runtime);
        };
        if exe != self.entry {
            ensure!(
                !state.active.runtime && self.verify(&state.active)? == exe,
                "Inactive portable launcher"
            );
            let runtime = exe.with_file_name(RUNTIME);
            let hash = digest(&runtime)?;
            ensure!(
                Some(hash.as_str()) == packaged_hash,
                "Invalid portable runtime"
            );
            let launcher = fs::read(exe)?;
            if state.previous.id.is_empty() {
                let backup = self.root().join(BACKUP);
                let restored = self.root().join(RUNTIME);
                if restored.is_file() {
                    // A pre-launcher release was restored at the root and is
                    // updating again. Its own updater omits the runtime field.
                    ensure!(
                        digest(&restored)? == state.previous.hash,
                        "Unexpected root runtime"
                    );
                } else if !backup.try_exists()? {
                    let bytes = fs::read(&self.entry)?;
                    ensure!(
                        format!("{:x}", Sha256::digest(&bytes)) == state.previous.hash,
                        "Unexpected root application"
                    );
                    write_file(&backup, &bytes, false)?;
                } else {
                    ensure!(
                        digest(&backup)? == state.previous.hash,
                        "Invalid root backup"
                    );
                }
                state.previous.runtime = true;
            }
            // Install the launcher first. If interrupted, the old record
            // still points to this slot launcher and conversion can resume.
            if digest(&self.entry)? != state.active.hash {
                write_file(&self.entry, &launcher, true)?;
            }
            state.active.runtime = true;
            state.active.hash = hash;
            return self.switch(state);
        }
        let target = self.verify(&state.active).or_else(|_| self.rollback())?;
        ensure!(target != self.entry, "Invalid recursive launch");
        Ok(target)
    }
    // Called once after the engine handshake. Take a snapshot under the same
    // lock as publish/activate and rollback. New updates always use fresh UUIDs,
    // so the expensive work can run without blocking mapping or updates.
    pub fn prune_versions(&self, current: &Path, operations: &std::sync::Mutex<()>) -> Result<()> {
        if !self.portable || self.development {
            return Ok(());
        }
        let versions = self.versions();
        let (state, candidates) = {
            let _operation = operations
                .lock()
                .map_err(|_| anyhow::anyhow!("Studio busy"))?;
            let Some(state) = self.state()? else {
                return Ok(());
            };
            if state.active.id.eq_ignore_ascii_case(&state.previous.id)
                || self.target(&state.active)? != current
            {
                return Ok(());
            }
            if state.active.runtime {
                // Do not rename the running process during an update. Only the
                // next healthy runtime archives its predecessor.
                self.archive_previous(&state, current)?;
            }
            if !versions.try_exists()? || !plain_directory(&versions)? {
                return Ok(());
            }
            let mut candidates = Vec::new();
            for item in fs::read_dir(&versions)? {
                let item = item?;
                let name = item.file_name();
                let Some(id) = name.to_str() else { continue };
                if valid_slot(id)
                    && !id.eq_ignore_ascii_case(&state.active.id)
                    && !id.eq_ignore_ascii_case(&state.previous.id)
                {
                    candidates.push(item.path());
                }
            }
            (state, candidates)
        };
        if candidates.is_empty()
            || (!state.previous.id.is_empty() && !valid_slot(&state.previous.id))
            || self.verify(&state.active)? != current
        {
            return Ok(());
        }
        let data = self.data.as_deref().map(fs::canonicalize).transpose()?;
        let mut failures = Vec::new();
        for dir in candidates {
            if let Err(error) = remove_old_slot(&dir, data.as_deref()) {
                failures.push(format!("{}: {error}", dir.display()));
            }
        }
        ensure!(failures.is_empty(), "{}", failures.join(", "));
        Ok(())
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
    fn target(&self, slot: &Slot) -> Result<PathBuf> {
        let dir = if slot.id.is_empty() {
            self.root().to_owned()
        } else {
            ensure!(valid_slot(&slot.id), "Invalid application slot");
            let dir = self.versions().join(&slot.id);
            ensure!(
                plain_directory(&self.versions())?
                    && plain_directory(&dir)?
                    && dir.join(FLAG).is_file()
                    && dir.join("resources/motion-engine.exe").is_file(),
                "Missing version resources"
            );
            dir
        };
        Ok(dir.join(if slot.runtime { RUNTIME } else { EXE }))
    }
    fn archive_previous(&self, state: &VersionState, active: &Path) -> Result<()> {
        let legacy = active.with_file_name(EXE);
        let previous = self.target(&state.previous)?;
        let needs_archive =
            previous != self.entry && previous != active && previous.try_exists()?;
        let bridge = legacy != self.entry && legacy.is_file();
        let expired = state.retired_root.is_some()
            && !state.active.id.is_empty()
            && !state.previous.id.is_empty()
            && self.root().join(BACKUP).is_file();
        if !needs_archive && !bridge && !expired {
            return Ok(());
        }
        self.verify(&state.active)?;
        if bridge && digest(&legacy)? == digest(&self.entry)? {
            fs::remove_file(legacy)?;
        }
        if needs_archive {
            let backup = previous.with_file_name(BACKUP);
            ensure!(!backup.try_exists()?, "Backup already exists");
            self.verify(&state.previous)?;
            fs::rename(previous, backup)?;
        }
        if let Some(hash) = &state.retired_root {
            let path = self.root().join(BACKUP);
            if expired && digest(&path)? == *hash {
                fs::remove_file(path)?;
            }
        }
        Ok(())
    }
    fn verify(&self, slot: &Slot) -> Result<PathBuf> {
        let target = self.target(slot)?;
        ensure!(
            digest(&target)? == slot.hash,
            "Application checksum mismatch"
        );
        Ok(target)
    }
    fn switch(&self, state: VersionState) -> Result<PathBuf> {
        let exe = self.verify(&state.active)?;
        write_file(
            &self.root().join(STATE),
            &serde_json::to_vec_pretty(&state)?,
            true,
        )?;
        Ok(exe)
    }
    // A pinned shortcut can point to an older Versions/<id> executable.
    // Check before extraction and again at activation so a stale process
    // cannot overwrite the active version or its rollback target.
    fn current_slot(&self, current: &Path, version: &str) -> Result<Option<Slot>> {
        match self.state()? {
            Some(state) => {
                let path = self.verify(&state.active)?;
                Ok((path == current).then_some(state.active))
            }
            None if current == self.entry || current == self.root().join(RUNTIME) => {
                Ok(Some(Slot {
                    runtime: current != self.entry,
                    id: String::new(),
                    version: version.to_string(),
                    hash: digest(current)?,
                }))
            }
            None => Ok(None),
        }
    }
    pub fn is_active(&self, current: &Path) -> Result<bool> {
        Ok(self.current_slot(current, "")?.is_some())
    }
    pub fn activate(
        &self,
        dir: &Path,
        version: &str,
        current: &Path,
        installed: &str,
    ) -> Result<PathBuf> {
        ensure!(
            self.portable && dir.parent() == Some(self.versions().as_path()),
            "Invalid portable destination"
        );
        let previous = self
            .current_slot(current, installed)?
            .context("Inactive portable version")?;
        let runtime = dir.join(RUNTIME).is_file();
        let active = Slot {
            runtime,
            id: dir.file_name().unwrap().to_string_lossy().into_owned(),
            version: version.into(),
            hash: digest(&dir.join(if runtime { RUNTIME } else { EXE }))?,
        };
        let retired_root = self.state()?.and_then(|s| {
            if s.previous.id.is_empty() && s.previous.runtime {
                Some(s.previous.hash)
            } else {
                s.retired_root
            }
        });
        self.switch(VersionState {
            active,
            previous,
            retired_root,
        })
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
        let target = self.target(&state.previous)?;
        if !target.try_exists()? && target != self.entry {
            let backup = target.with_file_name(BACKUP);
            ensure!(
                digest(&backup)? == state.previous.hash,
                "Invalid rollback backup"
            );
            fs::rename(backup, target)?;
        }
        std::mem::swap(&mut state.active, &mut state.previous);
        self.switch(state)
    }
}
#[derive(Serialize, Deserialize)]
struct VersionState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    retired_root: Option<String>,
    active: Slot,
    previous: Slot,
}
#[derive(Serialize, Deserialize)]
struct Slot {
    #[serde(default)]
    runtime: bool,
    id: String,
    version: String,
    hash: String,
}
fn valid_slot(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn plain_directory(path: &Path) -> Result<bool> {
    use std::os::windows::fs::MetadataExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    let meta = fs::symlink_metadata(path)?;
    Ok(meta.is_dir() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0)
}

fn remove_old_slot(dir: &Path, data: Option<&Path>) -> Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    if !plain_directory(dir)? {
        return Ok(());
    }
    let flag = dir.join(FLAG);
    if !flag.try_exists()?
        || !fs::symlink_metadata(&flag)?.is_file()
        || fs::metadata(&flag)?.len() != b"Motion Studio Portable\n".len() as u64
        || fs::read(&flag)? != b"Motion Studio Portable\n"
    {
        return Ok(());
    }
    let resolved = dir.canonicalize()?;
    if data.is_some_and(|path| path.starts_with(&resolved)) {
        return Ok(());
    }
    // Match the portable package layout. Leave unknown files, user data and
    // links alone. Keep the marker until last so interrupted removals retry.
    let mut files = Vec::new();
    let mut directories = Vec::new();
    for item in fs::read_dir(dir)? {
        let item = item?;
        let path = item.path();
        match item.file_name().to_str() {
            Some(FLAG) if item.file_type()?.is_file() => {}
            Some(EXE | RUNTIME | BACKUP | "LICENSE" | "README.md" | "THIRD_PARTY_NOTICES.md")
                if item.file_type()?.is_file() =>
            {
                files.push(path)
            }
            Some("resources" | "drivers" | "licenses" | "docs" | "examples")
                if plain_directory(&path)? =>
            {
                directories.push(path)
            }
            _ => return Ok(()),
        }
    }
    for binary in [
        dir.join(EXE),
        dir.join(RUNTIME),
        dir.join("resources/motion-engine.exe"),
    ] {
        if binary.try_exists()? {
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(binary)?;
        }
    }
    for path in files {
        fs::remove_file(path)?;
    }
    for path in directories {
        fs::remove_dir_all(path)?;
    }
    fs::remove_file(flag)?;
    fs::remove_dir(dir)?;
    Ok(())
}
fn write_file(path: &Path, bytes: &[u8], replace: bool) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().context("Invalid path")?)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    if replace {
        // Legacy updaters spawn the slot launcher just before exiting. Windows
        // may still hold their root executable open during the first rename.
        let mut retries = if path.file_name().is_some_and(|name| name == EXE) {
            20
        } else {
            0
        };
        loop {
            match temp.persist(path) {
                Ok(_) => break,
                Err(err)
                    if retries > 0 && matches!(err.error.raw_os_error(), Some(5 | 32 | 33)) =>
                {
                    retries -= 1;
                    temp = err.file;
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
                Err(err) => return Err(err.into()),
            }
        }
    } else {
        temp.persist_noclobber(path)?;
    }
    Ok(())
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
    fn package(app: &Layout) -> PathBuf {
        let dir = app
            .versions()
            .join(uuid::Uuid::new_v4().simple().to_string());
        fs::create_dir_all(dir.join("resources")).unwrap();
        fs::write(dir.join(FLAG), b"Motion Studio Portable\n").unwrap();
        fs::write(dir.join(EXE), b"test application").unwrap();
        fs::write(dir.join("resources/motion-engine.exe"), b"test engine").unwrap();
        dir
    }

    fn modern_package(app: &Layout, bytes: &[u8]) -> PathBuf {
        let dir = package(app);
        fs::remove_file(dir.join(EXE)).unwrap();
        fs::write(dir.join(RUNTIME), bytes).unwrap();
        dir
    }

    #[test]
    fn fresh_install_update_rollback_and_retirement() {
        let root = tempfile::tempdir().unwrap();
        let entry = root.path().join(EXE);
        let initial = root.path().join(RUNTIME);
        fs::write(&entry, "launcher").unwrap();
        fs::write(root.path().join(FLAG), "1").unwrap();
        fs::write(&initial, "initial").unwrap();
        let app = Layout::resolve(&initial, false, false, None).unwrap();
        let lock = std::sync::Mutex::new(());
        fs::create_dir_all(app.data.as_ref().unwrap()).unwrap();
        assert_eq!(app.entry, entry);
        assert!(app.launch_target(&entry, Some("invalid")).is_err());
        assert_eq!(
            app.launch_target(&entry, Some(&digest(&initial).unwrap()))
                .unwrap(),
            initial
        );
        assert!(app.is_active(&initial).unwrap());
        let a = modern_package(&app, b"second");
        let second = app.activate(&a, "2", &initial, "1").unwrap();
        assert!(initial.exists());
        assert_eq!(app.launch_target(&entry, None).unwrap(), second);
        app.prune_versions(&second, &lock).unwrap();
        assert!(!initial.exists() && root.path().join(BACKUP).exists());
        assert_eq!(app.rollback().unwrap(), initial);
        app.prune_versions(&initial, &lock).unwrap();
        assert!(!second.exists() && a.join(BACKUP).exists());
        assert_eq!(app.rollback().unwrap(), second);
        app.prune_versions(&second, &lock).unwrap();
        let b = modern_package(&app, b"third");
        let third = app.activate(&b, "3", &second, "2").unwrap();
        app.prune_versions(&third, &lock).unwrap();
        assert!(!root.path().join(BACKUP).exists());
        assert!(a.join(BACKUP).exists() && !second.exists());
        let c = modern_package(&app, b"fourth");
        let fourth = app.activate(&c, "4", &third, "3").unwrap();
        app.prune_versions(&fourth, &lock).unwrap();
        assert!(!a.exists() && b.join(BACKUP).exists());
        for dir in [&b, &c] {
            assert!(!dir.join(EXE).exists());
        }
        fs::write(&fourth, b"damaged").unwrap();
        assert_eq!(app.launch_target(&entry, None).unwrap(), third);
        assert_eq!(fs::read(third).unwrap(), b"third");
        assert_eq!(fs::read(entry).unwrap(), b"launcher");
    }

    #[test]
    fn legacy_launcher_waits_for_root_executable_to_be_released() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = tempfile::tempdir().unwrap();
        let entry = root.path().join(EXE);
        fs::write(&entry, b"old host").unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&entry)
            .unwrap();
        let exiting = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(150));
            drop(lock);
        });
        write_file(&entry, b"new launcher", true).unwrap();
        exiting.join().unwrap();
        assert_eq!(fs::read(&entry).unwrap(), b"new launcher");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn legacy_updater_migrates_only_after_validating_runtime() {
        for from_slot in [false, true] {
            let root = tempfile::tempdir().unwrap();
            let entry = root.path().join(EXE);
            fs::write(&entry, "original").unwrap();
            fs::write(root.path().join(FLAG), "1").unwrap();
            let app = Layout::resolve(&entry, false, false, None).unwrap();
            fs::create_dir_all(app.data.as_ref().unwrap()).unwrap();
            let old = if from_slot {
                app.activate(&package(&app), "2", &entry, "1").unwrap()
            } else {
                entry.clone()
            };
            let old_bytes = fs::read(&old).unwrap();
            let dir = package(&app);
            let bridge = dir.join(EXE);
            fs::write(&bridge, "light launcher").unwrap();
            app.activate(&dir, "3", &old, "2").unwrap();
            let runtime = dir.join(RUNTIME);
            fs::write(&runtime, "host").unwrap();
            let hash = digest(&runtime).unwrap();
            let launch = Layout::resolve(&bridge, false, false, None).unwrap();
            assert!(launch.launch_target(&bridge, Some("invalid")).is_err());
            assert_eq!(fs::read(&entry).unwrap(), b"original");
            assert_eq!(launch.launch_target(&bridge, Some(&hash)).unwrap(), runtime);
            assert_eq!(fs::read(&entry).unwrap(), b"light launcher");
            assert_eq!(app.launch_target(&entry, None).unwrap(), runtime);
            app.prune_versions(&runtime, &std::sync::Mutex::new(()))
                .unwrap();
            assert!(!bridge.exists());
            assert_eq!(fs::read(old.with_file_name(BACKUP)).unwrap(), old_bytes);
            let restored = app.rollback().unwrap();
            assert_eq!(fs::read(&restored).unwrap(), old_bytes);
            assert_eq!(app.launch_target(&entry, None).unwrap(), restored);

            // An old updater writes only id/version/hash, even after rollback.
            let next = package(&app);
            let next_bridge = next.join(EXE);
            let next_runtime = next.join(RUNTIME);
            fs::write(&next_bridge, "new launcher").unwrap();
            fs::write(&next_runtime, "new runtime").unwrap();
            let state = app.state().unwrap().unwrap();
            let legacy = serde_json::json!({
                "active":{"id":next.file_name().unwrap().to_str().unwrap(),"version":"4","hash":digest(&next_bridge).unwrap()},
                "previous":{"id":state.active.id,"version":state.active.version,"hash":state.active.hash}
            });
            fs::write(
                root.path().join(STATE),
                serde_json::to_vec(&legacy).unwrap(),
            )
            .unwrap();
            assert_eq!(
                app.launch_target(&next_bridge, Some(&digest(&next_runtime).unwrap()))
                    .unwrap(),
                next_runtime
            );
            app.prune_versions(&next_runtime, &std::sync::Mutex::new(()))
                .unwrap();
            assert!(!dir.exists() && !next_bridge.exists());
            let backup = restored.with_file_name(BACKUP);
            assert_eq!(fs::read(&backup).unwrap(), old_bytes);
            fs::write(&backup, b"tampered").unwrap();
            assert!(app.rollback().is_err());
            assert!(app.is_active(&next_runtime).unwrap());
        }
    }

    #[test]
    fn startup_prunes_only_old_packages_and_preserves_rollback() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = tempfile::tempdir().unwrap();
        let base = root.path().join(EXE);
        fs::write(&base, b"launcher").unwrap();
        fs::write(root.path().join(FLAG), "1").unwrap();
        let app = Layout::resolve(&base, false, false, None).unwrap();
        let data = app.data.as_ref().unwrap();
        fs::create_dir_all(data).unwrap();
        fs::write(data.join("settings.json"), b"settings").unwrap();
        let lock = std::sync::Mutex::new(());
        let old = package(&app);
        app.prune_versions(&base, &lock).unwrap();
        assert!(old.exists());
        let first = app.activate(&old, "1.0.0", &base, "0.9.0").unwrap();
        app.prune_versions(&first, &lock).unwrap();
        assert!(first.exists() && base.exists());
        let second = app
            .activate(&package(&app), "1.1.0", &first, "0.9.0")
            .unwrap();
        let third = app
            .activate(&package(&app), "1.2.0", &second, "0.9.0")
            .unwrap();
        let foreign = package(&app);
        fs::write(foreign.join("personal.txt"), b"keep").unwrap();
        let staging = app.versions().join(".motion-studio-update-test");
        fs::rename(package(&app), &staging).unwrap();
        let no_flag = package(&app);
        fs::remove_file(no_flag.join(FLAG)).unwrap();
        let locked = package(&app);
        let handle = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(locked.join(EXE))
            .unwrap();
        app.prune_versions(&first, &lock).unwrap();
        assert!(first.exists());
        assert!(app.prune_versions(&third, &lock).is_err());
        assert!(!old.exists());
        assert!(locked.join("resources/motion-engine.exe").exists());
        drop(handle);
        assert_eq!(app.rollback().unwrap(), second);
        app.prune_versions(&second, &lock).unwrap();
        assert!(!locked.exists());
        assert!(second.exists() && third.exists() && base.exists());
        assert!(foreign.join("personal.txt").exists() && staging.exists() && no_flag.exists());
        assert_eq!(fs::read(data.join("settings.json")).unwrap(), b"settings");
        assert_eq!(app.rollback().unwrap(), third);
        let extra = package(&app);
        fs::write(root.path().join(STATE), b"invalid").unwrap();
        assert!(app.prune_versions(&third, &lock).is_err());
        assert!(extra.exists());
    }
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
            current = app.activate(&dir, version, &current, "0.9.0").unwrap();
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
        assert!(app
            .activate(current.parent().unwrap(), "1.2.0", &old, "0.9.0")
            .is_err());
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
