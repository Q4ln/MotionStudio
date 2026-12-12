//! Copy only Studio documents. Keep machine-specific integration, plugin
//! files, WebView storage and driver state outside every restore transaction.
use crate::distribution::Layout;
use anyhow::{ensure, Context, Result};
use motion_core::storage::atomic_write;
use serde::Serialize;
use std::{
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};
const ITEMS: [&str; 7] = [
    "profiles",
    "personal",
    "history",
    "settings.json",
    "settings.json.bak",
    "initialized",
    "passthrough-presets-v1",
];
fn base(l: &Layout) -> PathBuf {
    l.root().join("Data/Backups")
}
fn valid(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}
fn plain(p: &Path) -> Result<fs::Metadata> {
    let m = fs::symlink_metadata(p)?;
    ensure!(m.file_attributes() & 0x400 == 0, "Linked path in backup");
    Ok(m)
}
fn copy(src: &Path, dst: &Path, depth: usize) -> Result<()> {
    let meta = plain(src)?;
    if meta.is_file() {
        if depth == 0
            || ["json", "toml", "bak"]
                .iter()
                .any(|ext| src.extension().is_some_and(|s| s == *ext))
        {
            fs::copy(src, dst)?;
        }
    } else {
        ensure!(meta.is_dir() && depth < 2, "Invalid backup directory");
        fs::create_dir(dst)?;
        for entry in fs::read_dir(src)? {
            let item = entry?;
            copy(&item.path(), &dst.join(item.file_name()), depth + 1)?;
        }
    }
    Ok(())
}
fn snapshot(l: &Layout, src: &Path) -> Result<String> {
    ensure!(
        l.managed() && plain(src)?.is_dir() && src.join("profiles").is_dir(),
        "Missing Studio workspace"
    );
    let root = base(l);
    fs::create_dir_all(&root)?;
    plain(&root)?;
    let dir = tempfile::tempdir_in(&root)?;
    for name in ITEMS {
        if src.join(name).try_exists()? {
            copy(&src.join(name), &dir.path().join(name), 0)?;
        }
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    fs::rename(dir.path(), root.join(&id))?;
    Ok(id)
}
pub fn save(l: &Layout) -> Result<String> {
    snapshot(l, l.data.as_deref().context("Missing portable data")?)
}
#[derive(Serialize)]
pub struct Backup {
    id: String,
    time: u64,
}
pub fn list(l: &Layout) -> Result<Vec<Backup>> {
    let mut result = Vec::new();
    if l.managed() && base(l).try_exists()? {
        for entry in fs::read_dir(base(l))? {
            let entry = entry?;
            let id = entry.file_name().to_string_lossy().into_owned();
            if valid(&id) && entry.path().join("profiles").is_dir() {
                result.push(Backup {
                    id,
                    time: entry
                        .metadata()?
                        .modified()?
                        .duration_since(std::time::UNIX_EPOCH)?
                        .as_millis() as u64,
                });
            }
        }
    }
    result.sort_by_key(|b| std::cmp::Reverse(b.time));
    Ok(result)
}
fn pending(l: &Layout) -> PathBuf {
    l.root().join("Data/restore.json")
}
pub fn prepare(l: &Layout, source: &Path) -> Result<()> {
    // Validate and stage before asking the main process to restart.
    ensure!(l.managed(), "Portable mode required");
    let id = snapshot(l, source)?;
    atomic_write(&pending(l), id.as_bytes())
}
pub fn restore(l: &Layout, id: &str) -> Result<()> {
    ensure!(valid(id), "Invalid backup");
    prepare(l, &base(l).join(id))
}
pub fn finish_restore(l: &Layout) -> Result<()> {
    if !l.managed() || !pending(l).try_exists()? {
        return Ok(());
    }
    let id = fs::read_to_string(pending(l))?;
    ensure!(valid(&id), "Invalid pending restore");
    let data = l.data.as_deref().unwrap();
    let src = base(l).join(&id);
    plain(&src)?;
    // Move documents aside only after the engine and all windows have exited.
    // Repeat after an interruption without overwriting the original documents.
    let old = base(l).join(format!("before-{id}"));
    fs::create_dir_all(&old)?;
    plain(&old)?;
    for name in ITEMS {
        let out = data.join(name);
        if out.try_exists()?
            && !old.join(name).try_exists()?
            && !src.join(format!("done-{name}")).exists()
        {
            fs::rename(&out, old.join(name))?;
        }
        if src.join(name).try_exists()? {
            plain(&src.join(name))?;
            atomic_write(&src.join(format!("done-{name}")), b"1")?;
            fs::rename(src.join(name), &out)?;
        }
    }
    fs::remove_file(pending(l))?;
    fs::rename(old, base(l).join(uuid::Uuid::new_v4().simple().to_string()))?;
    for name in ITEMS {
        let _ = fs::remove_file(src.join(format!("done-{name}")));
    }
    let _ = fs::remove_dir(src);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restore_keeps_machine_files_and_previous_profiles() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Data/Studio");
        let l = Layout {
            entry: tmp.path().join("Motion Studio.exe"),
            portable: true,
            development: false,
            data: Some(root.clone()),
        };
        fs::create_dir_all(root.join("profiles")).unwrap();
        let profile = root.join("profiles/test.toml");
        fs::write(&profile, "old").unwrap();
        let id = save(&l).unwrap();
        fs::write(&profile, "new").unwrap();
        fs::write(root.join("integration.json"), "keep").unwrap();
        assert!(restore(&l, "../bad").is_err());
        restore(&l, &id).unwrap();
        finish_restore(&l).unwrap();
        assert_eq!(fs::read_to_string(&profile).unwrap(), "old");
        assert_eq!(
            fs::read_to_string(root.join("integration.json")).unwrap(),
            "keep"
        );
        assert_eq!(list(&l).unwrap().len(), 2);
    }
}
