use crate::{background, text, AppState};
use anyhow::{ensure, Context, Result};
use motion_core::storage::{atomic_write, parse_profile, read_small, Store};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;

const LIMIT: usize = 8 * 1024 * 1024;

fn personal_file(root: &Path, kind: &str) -> Result<PathBuf> {
    ensure!(kind == "reports", "Unknown personal file");
    Ok(root.join("personal").join(format!("{kind}.json")))
}

fn decode(path: &Path, kind: &str) -> Result<Value> {
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= LIMIT, "Personal file exceeds 8 MiB");
    let file: Value = serde_json::from_slice(&bytes)?;
    ensure!(
        file["version"] == 1 && file["revision"].is_string(),
        "Invalid personal file version"
    );
    validate(kind, &file["data"])?;
    Ok(file)
}

fn validate(kind: &str, data: &Value) -> Result<()> {
    ensure!(kind == "reports", "Unknown personal file");
    for item in data.as_array().context("Invalid personal list")? {
        ensure!(item["date"].is_number(), "Missing date");
        ensure!(
            ["profile", "mode", "variant", "source", "input"]
                .iter()
                .all(|k| item[*k].is_string())
                && [
                    "hits",
                    "attempts",
                    "time",
                    "tracking",
                    "meanMs",
                    "error",
                    "peak",
                    "sensitivity",
                    "ratio",
                    "fov"
                ]
                .iter()
                .all(|k| item[*k].is_number()),
            "Invalid training report"
        );
        let points = item["trace"].as_array().context("Missing trace")?;
        ensure!(
            points.len() <= 600
                && points.iter().all(|p| p
                    .as_array()
                    .is_some_and(|v| v.len() == 5 && v.iter().all(Value::is_number))),
            "Invalid trace"
        );
    }
    Ok(())
}

fn read_file(root: &Path, kind: &str) -> Result<Option<Value>> {
    let path = personal_file(root, kind)?;
    let backup = path.with_extension("json.bak");
    if !path.try_exists()? && !backup.try_exists()? {
        return Ok(None);
    }
    match decode(&path, kind) {
        Ok(v) => Ok(Some(v)),
        Err(err) => {
            let mut old = decode(&backup, kind)
                .with_context(|| format!("Personal file unavailable: {err}"))?;
            old["recovered"] = json!(true);
            Ok(Some(old))
        }
    }
}

fn write_file(root: &Path, kind: &str, data: Value, expected: Option<String>) -> Result<String> {
    let path = personal_file(root, kind)?;
    let old = read_file(root, kind)?;
    ensure!(
        old.as_ref().and_then(|v| v["revision"].as_str()) == expected.as_deref(),
        "Personal file changed. Reopen this page."
    );
    validate(kind, &data)?;
    let revision = uuid::Uuid::new_v4().to_string();
    let bytes = serde_json::to_vec_pretty(&json!({"version":1,"revision":revision,"data":data}))?;
    ensure!(bytes.len() <= LIMIT, "Personal file exceeds 8 MiB");
    if let Some(previous) = old {
        if previous["recovered"] != true {
            atomic_write(
                &path.with_extension("json.bak"),
                &serde_json::to_vec(&previous)?,
            )?;
        } else if path.try_exists()? {
            fs::copy(&path, path.with_extension(format!("{}.invalid", revision)))?;
        }
    }
    atomic_write(&path, &bytes)?;
    Ok(revision)
}

#[tauri::command]
pub async fn personal_read(
    state: State<'_, AppState>,
    kind: String,
) -> Result<Option<Value>, String> {
    // Older training and overlay plugins still query these optional libraries.
    if matches!(kind.as_str(), "games" | "library") {
        return Ok(None);
    }
    let state = state.inner().clone();
    background(move || {
        let _guard = state.operations.lock().map_err(text)?;
        read_file(&state.store.root, &kind).map_err(text)
    })
    .await
}

#[tauri::command]
pub async fn personal_write(
    state: State<'_, AppState>,
    kind: String,
    data: Value,
    expected: Option<String>,
) -> Result<String, String> {
    let state = state.inner().clone();
    background(move || {
        let _guard = state.operations.lock().map_err(text)?;
        write_file(&state.store.root, &kind, data, expected).map_err(text)
    })
    .await
}

// A history lookup never accepts a path from the frontend.
fn history(store: &Store, id: &str) -> Result<(PathBuf, Vec<String>)> {
    store.profile_path(id)?;
    let dir = store.root.join("history").join(id);
    let mut versions = Vec::new();
    if dir.try_exists()? {
        for f in fs::read_dir(&dir)? {
            let f = f?;
            if !f.file_type()?.is_file() {
                continue;
            }
            let name = f.file_name().to_string_lossy().into_owned();
            if let Some(v) = name
                .strip_suffix(".toml")
                .filter(|v| v.len() == 19 && v.bytes().all(|b| b.is_ascii_digit()))
            {
                versions.push(v.to_owned());
            }
        }
    }
    versions.sort_unstable_by(|a, b| b.cmp(a));
    Ok((dir, versions))
}

pub fn archive(store: &Store, id: &str) -> Result<()> {
    let path = store.profile_path(id)?.with_extension("toml.bak");
    if !path.try_exists()? {
        return Ok(());
    }
    let bytes = read_small(&path)?;
    parse_profile(&bytes)?;
    let (dir, versions) = history(store, id)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis();
    let stamp = now.max(
        versions
            .first()
            .and_then(|s| s.parse::<u128>().ok())
            .unwrap_or_default()
            + 1,
    );
    atomic_write(&dir.join(format!("{stamp:019}.toml")), bytes.as_bytes())?;
    for old in versions.iter().skip(19) {
        fs::remove_file(dir.join(format!("{old}.toml")))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn profile_history(
    state: State<'_, AppState>,
    id: String,
    version: Option<String>,
) -> Result<Value, String> {
    let state = state.inner().clone();
    background(move || {
        let _guard = state.operations.lock().map_err(text)?;
        let (dir, versions) = history(&state.store, &id).map_err(text)?;
        if let Some(v) = version {
            if !versions.contains(&v) {
                return Err("Unknown profile revision".into());
            }
            let content = read_small(&dir.join(format!("{v}.toml"))).map_err(text)?;
            return serde_json::to_value(parse_profile(&content).map_err(text)?).map_err(text);
        }
        Ok(json!(versions))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn personal_revision_recovery() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let data = json!([]);
        let first = write_file(dir, "reports", data.clone(), None).unwrap();
        assert!(write_file(dir, "reports", data.clone(), None).is_err());
        write_file(dir, "reports", data.clone(), Some(first.clone())).unwrap();
        fs::write(personal_file(dir, "reports").unwrap(), "not json").unwrap();
        let restored = read_file(dir, "reports").unwrap().unwrap();
        assert_eq!(restored["recovered"], true);
        assert_eq!(restored["revision"], first);
        write_file(dir, "reports", data.clone(), Some(first)).unwrap();
        assert!(read_file(dir, "../bad").is_err());
    }
    #[test]
    fn malformed_personal_documents_are_rejected_before_display() {
        assert!(validate("reports", &json!([{"date":0,"trace":[null]}])).is_err());
        assert!(personal_file(Path::new("."), "games").is_err());
        assert!(personal_file(Path::new("."), "library").is_err());
        let valid = json!([{"profile":"test","mode":"static","variant":"A","source":"mouse","input":"gyro",
            "date":0,"hits":1,"attempts":1,"time":20,"tracking":0.1,"meanMs":200,"error":1.2,"peak":5.0,
            "sensitivity":1,"ratio":1,"fov":90,"trace":[[0,1,2,3,4]]}]);
        validate("reports", &valid).unwrap();
    }
    #[test]
    fn personal_archive_bounds_and_checks_ids() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(tmp.path().to_owned()).unwrap();
        let entry = store.load("keyboard").unwrap();
        store.save(&entry).unwrap();
        for _ in 0..22 {
            archive(&store, "keyboard").unwrap();
        }
        assert_eq!(history(&store, "keyboard").unwrap().1.len(), 20);
        assert!(history(&store, "../other").is_err());
    }
}
