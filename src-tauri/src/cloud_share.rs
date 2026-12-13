//! Anonymous share capabilities never cross into the WebView.
use crate::{text, AppState};
use motion_core::storage::atomic_write;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{State, WebviewWindow};
use uuid::Uuid;

const BASE: &str = "https://ms-share-xxnaqnbp.sealosbja.site/v1";
const LIMIT: usize = 512 * 1024;
static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize, Deserialize, Clone)]
struct Record {
    code: String,
    expires: u64,
    token: String,
    digest: String,
    days: u64,
    title: String,
    kind: String,
}
impl Record {
    fn view(&self) -> Value {
        json!({"code":self.code,"expires":self.expires,"days":self.days,"title":self.title,"kind":self.kind})
    }
}
fn valid(code: &str) -> bool {
    code.len() == 12
        && code.starts_with("MS-")
        && code.bytes().enumerate().skip(3).all(|(i, c)| {
            if i == 7 {
                c == b'-'
            } else {
                b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ".contains(&c)
            }
        })
}
fn load(path: &Path) -> Result<Vec<Record>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(text(e)),
    }
}
fn save(path: &Path, items: &[Record]) -> Result<(), String> {
    atomic_write(path, &serde_json::to_vec(items).map_err(text)?).map_err(text)
}
async fn request(req: reqwest::RequestBuilder) -> Result<Option<Value>, String> {
    let mut res = req
        .send()
        .await
        .map_err(|_| "无法连接分享服务，请检查网络或使用离线分享。")?;
    match res.status().as_u16() {
        200 | 201 => (),
        404 => return Ok(None),
        403 => return Err("撤销凭证无效。".into()),
        413 => return Err("内容过大，请使用文件分享。".into()),
        429 => return Err("操作过于频繁，请稍后重试。".into()),
        400 => return Err("分享数据格式无效。".into()),
        _ => return Err("分享服务暂不可用，请稍后重试。".into()),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(text)? {
        if bytes.len() + chunk.len() > LIMIT + 4096 {
            return Err("分享数据格式无效。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map(Some).map_err(text)
}
#[tauri::command]
pub async fn cloud_share(
    window: WebviewWindow,
    state: State<'_, AppState>,
    action: String,
    code: Option<String>,
    data: Option<String>,
    title: Option<String>,
    days: Option<u64>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    perform(&state.store.root, &action, code, data, title, days).await
}

pub(crate) async fn perform(
    root: &Path,
    action: &str,
    code: Option<String>,
    data: Option<String>,
    title: Option<String>,
    days: Option<u64>,
) -> Result<Value, String> {
    let path = root.join("shares-v1.json");
    let code = code.as_deref().unwrap_or("");
    let _guard = LOCK.lock().await;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(text)?
        .as_millis() as u64;
    let mut items = if action == "get" {
        vec![]
    } else {
        load(&path)?
    };
    let old_len = items.len();
    items.retain(|r| r.expires > now.saturating_sub(30 * 86400000));
    if items.len() != old_len {
        save(&path, &items)?;
    }
    if action == "list" {
        return Ok(Value::Array(items.iter().map(Record::view).collect()));
    }
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(text)?;
    let invalid = "分享数据格式无效。";
    match action {
        "get" if valid(code) => {
            let result = request(client.get(format!("{BASE}/{code}")))
                .await?
                .ok_or("分享码不存在、已过期或已撤销。")?;
            let payload = result["data"]
                .as_str()
                .filter(|s| s.len() <= LIMIT)
                .ok_or(invalid)?;
            Ok(json!(payload))
        }
        "revoke" if valid(code) => {
            let item = items.iter().find(|r| r.code == code).ok_or(invalid)?;
            request(
                client
                    .delete(format!("{BASE}/{code}"))
                    .bearer_auth(&item.token),
            )
            .await?;
            items.retain(|r| r.code != code);
            save(&path, &items)?;
            Ok(Value::Null)
        }
        "create" => {
            let data = data.ok_or(invalid)?;
            let days = days
                .filter(|n| matches!(n, 1 | 7 | 30 | 90))
                .ok_or(invalid)?;
            let title = title
                .filter(|s| !s.is_empty() && s.len() <= 1200)
                .ok_or(invalid)?;
            if data.len() > LIMIT {
                return Err("内容过大，请使用文件分享。".into());
            }
            let kind = if data.starts_with("MS1.") {
                "profile"
            } else if data.starts_with("MSG1.") {
                "game"
            } else if data.starts_with('{') {
                "filter"
            } else {
                return Err(invalid.into());
            };
            let digest = format!("{:x}", Sha256::digest(data.as_bytes()));

            let token = items
                .iter()
                .find(|x| x.digest == digest && x.days == days && x.expires > now)
                .map(|x| x.token.clone())
                .unwrap_or_else(|| {
                    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
                });
            let body = serde_json::to_vec(&json!({"data":data,"days":days,"token":token}))
                .map_err(text)?;
            let res = request(
                client
                    .post(BASE)
                    .header("Content-Type", "application/json")
                    .body(body),
            )
            .await?
            .ok_or(invalid)?;
            let code = res["code"]
                .as_str()
                .filter(|c| valid(c))
                .ok_or(invalid)?
                .to_owned();
            let expires = res["expires"].as_u64().ok_or(invalid)?;
            let record = Record {
                code,
                expires,
                token,
                digest,
                days,
                title,
                kind: kind.into(),
            };
            let response = record.view();
            let reused = items.iter().any(|r| r.code == record.code);
            items
                .retain(|r| r.code != record.code && r.expires > now.saturating_sub(30 * 86400000));
            items.insert(0, record);
            if let Err(e) = save(&path, &items) {
                if !reused {
                    let _ = request(
                        client
                            .delete(format!("{BASE}/{}", items[0].code))
                            .bearer_auth(&items[0].token),
                    )
                    .await;
                }
                return Err(e);
            }
            Ok(response)
        }
        _ => Err(invalid.into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn code_is_a_single_path_component() {
        assert!(valid("MS-7K3P-9X2A"));
        for c in [
            "MS-1234-5678",
            "MS-A../-BCCC",
            "MS-OIAB-WXYZ",
            "MS-AAAA-BBBB/",
            "MS-AAAA-🦊",
        ] {
            assert!(!valid(c))
        }
    }
    #[test]
    fn secrets_stay_local() {
        let r = Record {
            code: "MS-AAAA-BBBB".into(),
            expires: 1,
            days: 1,
            title: "Example".into(),
            kind: "game".into(),
            digest: "digest".into(),
            token: "private".into(),
        };
        assert!(r.view().get("token").is_none());
        assert!(r.view().get("digest").is_none());
    }
}
