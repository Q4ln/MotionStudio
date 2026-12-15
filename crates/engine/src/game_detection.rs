//! Local executable associations. Keep machine paths out of games and profile files.
use crate::{
    game_library::Game,
    storage::{validate_profile_id, Settings},
};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, sync::LazyLock};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct GameDetection {
    pub enabled: bool,
    pub auto_start: bool,
    pub on_blur: BlurAction,
    pub on_exit: ExitAction,
    pub desktop_profile: String,
    pub links: Vec<GameLink>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlurAction {
    #[default]
    Keep,
    Desktop,
    Pause,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExitAction {
    #[default]
    Restore,
    Desktop,
    Stop,
    Keep,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GameLink {
    pub game_id: String,
    pub executables: Vec<String>,
    #[serde(default)]
    pub entry: EntryMode,
    #[serde(default)]
    pub profile_id: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryMode {
    #[default]
    Default,
    Last,
    Specific,
}

impl GameLink {
    pub fn profile<'a>(&'a self, game: &'a Game) -> Option<&'a str> {
        if game.id != self.game_id {
            return None;
        }
        let default = game.default_profile.as_deref();
        match self.entry {
            EntryMode::Default => default,
            EntryMode::Last => game.last_profile.as_deref().or(default),
            EntryMode::Specific => Some(self.profile_id.as_str()),
        }
        .filter(|id| game.contains(id))
    }
}

pub fn is_launcher(path: &str) -> bool {
    static LAUNCHERS: LazyLock<Vec<&str>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("game_launchers.json")).expect("game launcher list")
    });
    let name = path.rsplit(['/', '\\']).next().unwrap_or_default();
    LAUNCHERS.iter().any(|item| item.eq_ignore_ascii_case(name))
}

// Compare the recorded Win32 paths without opening the executable or touching network shares.
fn key(path: &str) -> String {
    let path = path.trim().replace('/', "\\").to_lowercase();
    if let Some(unc) = path.strip_prefix(r"\\?\unc\") {
        format!(r"\\{unc}")
    } else if let Some(drive) = path.strip_prefix(r"\\?\").filter(|s| drive_path(s)) {
        drive.to_owned()
    } else {
        path
    }
}

fn drive_path(path: &str) -> bool {
    path.as_bytes().first().is_some_and(u8::is_ascii_alphabetic) && path[1..].starts_with(r":\")
}

fn valid_executable(path: &str) -> bool {
    let file = path.rsplit('\\').next().unwrap_or_default();
    if file.len() <= 4 || !file.ends_with(".exe") || is_launcher(file) {
        return false;
    }
    let components = if let Some(unc) = path.strip_prefix(r"\\") {
        if unc.split('\\').count() < 3 {
            return false;
        }
        unc
    } else if drive_path(path) {
        &path[3..]
    } else if path == file {
        file
    } else {
        return false;
    };
    components.split('\\').all(|part| {
        !part.is_empty()
            && !part.ends_with(['.', ' '])
            && !part.contains([':', '<', '>', '"', '?', '*', '|'])
            && !part.chars().any(char::is_control)
    })
}

impl GameDetection {
    pub(crate) fn is_default(&self) -> bool {
        self == &Self::default()
    }

    /// A file name is a fallback only when the user explicitly registered one.
    pub fn match_game(&self, path: &str) -> Option<&GameLink> {
        if !self.enabled {
            return None;
        }
        let path = key(path);
        if !valid_executable(&path) {
            return None;
        }
        let name = path.rsplit('\\').next()?;
        let mut fallback = None;
        for link in &self.links {
            for exe in &link.executables {
                let candidate = key(exe);
                if candidate == path {
                    return Some(link);
                }
                if candidate == name {
                    fallback = Some(link);
                }
            }
        }
        fallback
    }

    pub(crate) fn validate(&self, games: &[Game]) -> Result<()> {
        if !self.desktop_profile.is_empty()
            || self.on_blur == BlurAction::Desktop
            || self.on_exit == ExitAction::Desktop
        {
            validate_profile_id(&self.desktop_profile)?;
        }
        let mut linked = HashSet::new();
        let mut executable_keys = HashSet::new();
        for link in &self.links {
            let game = games
                .iter()
                .find(|game| game.id == link.game_id)
                .context("Missing game for executable association")?;
            ensure!(linked.insert(&link.game_id), "Duplicate game association");
            ensure!(!link.executables.is_empty(), "Missing game executable");
            if link.entry == EntryMode::Specific {
                ensure!(
                    game.contains(&link.profile_id),
                    "Invalid game entry profile"
                );
            } else {
                ensure!(link.profile_id.is_empty(), "Unexpected game entry profile");
            }
            for executable in &link.executables {
                let path = key(executable);
                ensure!(valid_executable(&path), "Invalid game executable");
                ensure!(executable_keys.insert(path), "Duplicate game executable");
            }
        }
        Ok(())
    }

    pub(crate) fn forget_desktop(&mut self, id: &str) {
        if self.desktop_profile == id {
            self.desktop_profile.clear();
            if self.on_blur == BlurAction::Desktop {
                self.on_blur = BlurAction::Keep;
            }
            if self.on_exit == ExitAction::Desktop {
                self.on_exit = ExitAction::Restore;
            }
        }
    }
}

impl Settings {
    /// Repair associations after a move, ungroup or deletion. An empty game can
    /// keep its executable association until a new profile is added.
    pub fn prune_game_detection(&mut self) {
        self.game_detection.links.retain_mut(|link| {
            let Some(game) = self.games.iter().find(|game| game.id == link.game_id) else {
                return false;
            };
            if link.entry == EntryMode::Specific && !game.contains(&link.profile_id) {
                link.entry = EntryMode::Default;
                link.profile_id.clear();
            }
            true
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn linked_settings() -> Settings {
        let mut first = Game::new("first".into(), "A".into());
        first.add("default");
        first.add("last");
        first.add("specific");
        let mut second = Game::new("second".into(), "B".into());
        second.add("other");
        Settings {
            games: vec![first, second],
            game_detection: GameDetection {
                enabled: true,
                links: vec![
                    GameLink {
                        game_id: "first".into(),
                        executables: vec!["Game.exe".into()],
                        ..Default::default()
                    },
                    GameLink {
                        game_id: "second".into(),
                        executables: vec![
                            r"D:\Games\Beta\Game.exe".into(),
                            r"\\server\games\Alternate.exe".into(),
                        ],
                        ..Default::default()
                    },
                ],
                ..Default::default()
            },
            ..Default::default()
        }
    }

    #[test]
    fn old_settings_are_opt_in_and_paths_stay_out_of_portable_game_data() {
        let old: Settings = serde_json::from_str(r#"{"version":1}"#).unwrap();
        assert!(!old.game_detection.enabled && !old.game_detection.auto_start);
        assert_eq!(old.game_detection.on_blur, BlurAction::Keep);
        assert_eq!(old.game_detection.on_exit, ExitAction::Restore);
        assert!(!serde_json::to_string(&old)
            .unwrap()
            .contains("game_detection"));
        let settings = linked_settings();
        assert!(!serde_json::to_string(&settings.games)
            .unwrap()
            .contains(".exe"));
        let copy: Settings =
            serde_json::from_value(serde_json::to_value(&settings).unwrap()).unwrap();
        assert_eq!(copy.game_detection, settings.game_detection);
        copy.validate().unwrap();
    }

    #[test]
    fn explicit_names_are_fallbacks_only_after_path_matching() {
        let mut detection = linked_settings().game_detection;
        for path in [
            "d:/GAMES/Beta/GAME.exe",
            r"\\?\D:\games\beta\game.exe",
            r"\\?\UNC\Server\GAMES\Alternate.EXE",
        ] {
            assert_eq!(detection.match_game(path).unwrap().game_id, "second");
        }
        assert_eq!(
            detection.match_game(r"E:\Steam\GAME.exe").unwrap().game_id,
            "first"
        );
        assert!(detection.match_game(r"E:\Alternate.exe").is_none());
        assert!(detection.match_game("Alternate.exe").is_none());
        detection.enabled = false;
        assert!(detection.match_game("Game.exe").is_none());
    }

    #[test]
    fn rejects_relative_or_duplicate_paths_launchers_and_invalid_targets() {
        for path in [
            "",
            ".exe",
            "demo.bat",
            "game.exe --arg",
            "c:game.exe",
            "folder/Game.exe",
            "X:/A/../Game.exe",
            "**.exe",
            r"\\?\特殊.exe",
            "STEAM.exe",
            "C:/Epic/EpicGamesLauncher.exe",
            "X:/WeGame.exe",
            "d:/Games/beta/game.exe",
        ] {
            let mut settings = linked_settings();
            settings.game_detection.links[0].executables = vec![path.into()];
            assert!(settings.validate().is_err(), "{path}");
        }
        let mut settings = linked_settings();
        let link = &mut settings.game_detection.links[0];
        link.entry = EntryMode::Specific;
        link.profile_id = "other".into();
        assert!(settings.validate().is_err());
        settings.game_detection.links.clear();
        settings.game_detection.on_exit = ExitAction::Desktop;
        assert!(settings.validate().is_err());
    }

    #[test]
    fn entry_mode_respects_manual_history_and_profile_moves() {
        let mut settings = linked_settings();
        settings.game_detection.links[0].entry = EntryMode::Last;
        let entry = |s: &Settings| {
            s.game_detection.links[0]
                .profile(&s.games[0])
                .map(str::to_owned)
        };
        assert_eq!(entry(&settings).as_deref(), Some("default"));
        settings.remember_manual_profile("last");
        assert_eq!(entry(&settings).as_deref(), Some("last"));
        settings.game_detection.links[0].entry = EntryMode::Default;
        assert_eq!(entry(&settings).as_deref(), Some("default"));
        settings.game_detection.links[0].entry = EntryMode::Specific;
        settings.game_detection.links[0].profile_id = "specific".into();
        assert_eq!(entry(&settings).as_deref(), Some("specific"));
        settings.games[0].remove("specific");
        settings.games[1].add("specific");
        settings.prune_game_detection();
        settings.validate().unwrap();
        assert_eq!(entry(&settings).as_deref(), Some("default"));
        settings.forget_profile("default");
        settings.forget_profile("last");
        assert!(entry(&settings).is_none());
        settings.games.remove(0);
        settings.prune_game_detection();
        assert_eq!(settings.game_detection.links.len(), 1);
        assert!(settings.game_detection.match_game("Game.exe").is_none());
        settings.validate().unwrap();
    }

    #[test]
    fn deleting_ungrouped_desktop_profile_restores_safe_actions() {
        let mut settings = linked_settings();
        settings.game_detection.desktop_profile = "desktop".into();
        settings.game_detection.on_blur = BlurAction::Desktop;
        settings.game_detection.on_exit = ExitAction::Desktop;
        settings.forget_profile("desktop");
        settings.validate().unwrap();
        assert!(settings.game_detection.desktop_profile.is_empty());
        assert_eq!(settings.game_detection.on_blur, BlurAction::Keep);
        assert_eq!(settings.game_detection.on_exit, ExitAction::Restore);
    }
}
