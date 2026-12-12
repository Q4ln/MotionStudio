//! A signed manifest binds the module bytes, identity, API and compatible hosts.
//! Local unsigned previews must exactly match the catalog compiled into Studio.
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, sync::LazyLock};

pub const LIMIT: usize = 12 * 1024 * 1024;
pub const INVALID: &str = "插件校验失败，请使用官方插件包。";
pub const INCOMPATIBLE: &str = "插件与当前版本不兼容，请检查更新。";
#[derive(Deserialize)]
pub struct Definition {
    #[serde(default)]
    legacy: BTreeMap<String, Version>,
}
pub static REGISTRY: LazyLock<BTreeMap<String, Definition>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../src/plugins.json")).expect("Plugin registry")
});
pub static BUNDLED: LazyLock<BTreeMap<String, Manifest>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/plugin-catalog.json"
    )))
    .expect("Plugin catalog")
});
static KEY: LazyLock<String> = LazyLock::new(|| {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    config["plugins"]["updater"]["pubkey"]
        .as_str()
        .unwrap()
        .to_owned()
});
pub fn registered(id: &str) -> Result<()> {
    ensure!(
        REGISTRY.contains_key(id)
            && !id.is_empty()
            && id.len() <= 40
            && id
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'),
        "Unknown plugin"
    );
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub format: String,
    pub id: String,
    pub version: Version,
    pub api: u32,
    pub min_host: Version,
    pub max_host: Version,
    pub size: usize,
    pub sha256: String,
    pub notes: String,
}
impl Manifest {
    pub fn compatible(&self) -> bool {
        let host = Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
        self.api == 1 && self.min_host <= host && host < self.max_host
    }
    pub fn file(&self) -> String {
        format!("MotionStudio-{}-{}.msplugin", self.id, self.version)
    }
}
#[derive(Deserialize)]
pub struct Descriptor {
    pub manifest: String,
    #[serde(default)]
    pub signature: Option<String>,
}
impl Descriptor {
    pub fn check(&self, online: bool) -> Result<Manifest> {
        self.verify(online, &KEY)
    }
    fn verify(&self, online: bool, key: &str) -> Result<Manifest> {
        ensure!(self.manifest.len() <= 16384, INVALID);
        let m: Manifest = serde_json::from_str(&self.manifest)?;
        registered(&m.id)?;
        ensure!(
            m.format == "msplugin-v1"
                && m.size > 0
                && m.size <= LIMIT
                && m.notes.len() <= 4096
                && m.sha256.len() == 64
                && m.sha256.bytes().all(|c| c.is_ascii_hexdigit())
                && m.version.pre.is_empty()
                && m.version.build.is_empty()
                && m.min_host < m.max_host,
            INVALID
        );
        if let Some(sig) = &self.signature {
            let key = PublicKey::decode(std::str::from_utf8(&STANDARD.decode(key)?)?)?;
            let signature = Signature::decode(std::str::from_utf8(&STANDARD.decode(sig)?)?)?;
            key.verify(self.manifest.as_bytes(), &signature, false)?;
            let versions: Vec<_> = signature
                .trusted_comment()
                .split('\t')
                .filter_map(|s| s.strip_prefix("version:"))
                .collect();
            ensure!(versions == [m.version.to_string()], INVALID);
        } else {
            ensure!(!online && BUNDLED.get(&m.id) == Some(&m), INVALID);
        }
        Ok(m)
    }
}
#[derive(Deserialize)]
struct Envelope {
    #[serde(flatten)]
    descriptor: Descriptor,
    code: String,
}
pub struct Package {
    pub meta: Manifest,
    pub code: Vec<u8>,
    pub signed: bool,
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn parse(id: &str, bytes: &[u8], online: bool) -> Result<Package> {
    registered(id)?;
    ensure!(bytes.len() <= LIMIT, INVALID);
    // Only the two previously distributed local previews can use raw JS.
    if !online && !REGISTRY[id].legacy.is_empty() && bytes.first() != Some(&b'{') {
        let digest = hash(bytes);
        let version = REGISTRY[id].legacy.get(&digest).context(INVALID)?;
        return Ok(Package {
            meta: Manifest {
                format: "legacy".into(),
                id: id.into(),
                version: version.clone(),
                api: 1,
                min_host: "0.20.7".parse()?,
                max_host: "1.0.0".parse()?,
                size: bytes.len(),
                sha256: digest,
                notes: String::new(),
            },
            code: bytes.to_vec(),
            signed: false,
        });
    }
    let data: Envelope = serde_json::from_slice(bytes)?;
    let meta = data.descriptor.check(online)?;
    ensure!(
        meta.id == id && meta.size == data.code.len() && meta.sha256 == hash(data.code.as_bytes()),
        INVALID
    );
    Ok(Package {
        meta,
        code: data.code.into_bytes(),
        signed: data.descriptor.signature.is_some(),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires the disposable key fixture; run npm run test:plugins"]
    fn signed_descriptor_fixture() {
        // Generated only with a disposable key by tests/plugin-signature.mjs.
        let path = std::env::var_os("MS_PLUGIN_TEST_FIXTURE").unwrap();
        let fixture: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let key = fixture["key"].as_str().unwrap();
        let mut ids = std::collections::BTreeSet::new();
        for value in fixture["descriptors"].as_array().unwrap() {
            let mut desc: Descriptor = serde_json::from_value(value.clone()).unwrap();
            let meta = desc.verify(true, key).unwrap();
            assert!(meta.compatible());
            assert!(REGISTRY.contains_key(&meta.id) && ids.insert(meta.id));
            assert!(desc.check(true).is_err());
            desc.manifest.push(' ');
            assert!(desc.verify(true, key).is_err());
        }
        assert_eq!(ids.len(), REGISTRY.len());
    }
}
