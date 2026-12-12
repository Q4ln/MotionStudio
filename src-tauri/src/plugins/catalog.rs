use super::package::{Descriptor, Manifest, LIMIT};
use anyhow::{ensure, Result};
use motion_core::storage::UpdateSource;
use serde::Deserialize;
use std::{collections::BTreeMap, time::Duration};

#[derive(Clone)]
pub struct Offer {
    pub meta: Manifest,
    pub url: String,
}
pub type Offers = BTreeMap<String, Offer>;

fn base(source: UpdateSource) -> &'static str {
    match source {
        UpdateSource::GitHub => "https://github.com/hotuns/MotionStudio/releases/download",
        UpdateSource::Sealos => include_str!("../../sealos-release-url.txt").trim(),
    }
}
async fn fetch(url: &str, limit: usize) -> Result<Option<Vec<u8>>> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(if limit == LIMIT { 40 } else { 12 }))
        .build()?;
    let mut response = client.get(url).send().await?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    response = response.error_for_status()?;
    let mut bytes = Vec::new();
    while let Some(part) = response.chunk().await? {
        ensure!(bytes.len() + part.len() <= limit, "Download too large");
        bytes.extend_from_slice(&part);
    }
    Ok(Some(bytes))
}
pub async fn download(offer: &Offer) -> Result<Vec<u8>> {
    fetch(&offer.url, LIMIT)
        .await?
        .ok_or_else(|| anyhow::anyhow!("Missing plugin"))
}
#[derive(Deserialize)]
struct Catalog {
    version: Option<semver::Version>,
    #[serde(default)]
    plugins: Vec<Descriptor>,
}
fn merge(offers: &mut Offers, offer: Offer) {
    let m = &offer.meta;
    if let Some(old) = offers.get(&m.id) {
        // Prefer the newest compatible release, even if a newer host exists.
        if (m.compatible(), &m.version) <= (old.meta.compatible(), &old.meta.version) {
            return;
        }
    }
    offers.insert(m.id.clone(), offer);
}
async fn channel(source: UpdateSource, standalone: bool) -> Result<Offers> {
    let root = base(source);
    let url = if standalone {
        format!("{root}/plugins-v1/plugins.json")
    } else {
        crate::updates::manifest_url(source)
    };
    let mut offers = Offers::new();
    let Some(bytes) = fetch(&url, 512 * 1024).await? else {
        return Ok(offers);
    };
    let catalog: Catalog = serde_json::from_slice(&bytes)?;
    let tag = if standalone {
        "plugins-v1".to_owned()
    } else {
        format!(
            "v{}",
            catalog
                .version
                .ok_or_else(|| anyhow::anyhow!("No host version"))?
        )
    };
    ensure!(catalog.plugins.len() <= 128, "Plugin catalog too large");
    for descriptor in catalog.plugins {
        // Never accept a URL, filename, or executable identity from an unsigned feed.
        let Ok(meta) = descriptor.check(true) else {
            continue;
        };
        merge(
            &mut offers,
            Offer {
                url: format!("{root}/{tag}/{}", meta.file()),
                meta,
            },
        );
    }
    Ok(offers)
}
pub async fn check(source: UpdateSource) -> Result<Offers> {
    let (normal, standalone) = tokio::join!(channel(source, false), channel(source, true));
    let mut offers = Offers::new();
    for entry in [normal, standalone].into_iter().flatten() {
        for offer in entry.into_values() {
            merge(&mut offers, offer)
        }
    }
    ensure!(!offers.is_empty(), "No verified plugins available");
    Ok(offers)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_channel_picks_the_newest_compatible_version() {
        let mut offers = Offers::new();
        for (version, api) in [("1.0.0", 1), ("1.2.0", 1), ("2.0.0", 2), ("1.1.0", 1)] {
            let meta = Manifest {
                format: "msplugin-v1".into(),
                id: "training".into(),
                version: version.parse().unwrap(),
                api,
                min_host: "0.1.0".parse().unwrap(),
                max_host: "1000.0.0".parse().unwrap(),
                size: 1,
                sha256: "a".repeat(64),
                notes: String::new(),
            };
            merge(
                &mut offers,
                Offer {
                    url: meta.file(),
                    meta,
                },
            );
        }
        assert_eq!(
            offers["training"].url,
            "MotionStudio-training-1.2.0.msplugin"
        );
    }
}
