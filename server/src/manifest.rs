//! What an operator lets extensions add to a relay, in one file instead of thirteen variables.
//!
//! `EXTENSIONS_FILE` names a JSON file, or `EXTENSIONS` holds the JSON itself (a deploy that has no file to put anywhere). It is an
//! object from a kind of extension content to the list of names the relay lets in (`deploy/extensions.example.json` shows all
//! thirteen kinds). A list is the same list the variable of that kind takes (`EXTRA_POWER_UPS` and the rest), written as an array of
//! strings: the variables stay, for a relay that has set them, and the manifest wins where it names a kind. A mistake stops the relay,
//! as a wrong `EXTRA_RULES` does: one that misreads what its rooms may have must not start. The relay reads it once, at start.

use std::collections::HashMap;

use serde_json::Value;

/// The kinds of content and the variable each stands for: the one table the parser, the deploy files and their test read.
pub const KINDS: [(&str, &str); 13] = [
    ("powerUps", "EXTRA_POWER_UPS"),
    ("anomalies", "EXTRA_ANOMALIES"),
    ("rules", "EXTRA_RULES"),
    ("gameModes", "EXTRA_GAME_MODES"),
    ("cpuLevels", "EXTRA_CPU_LEVELS"),
    ("avatars", "EXTRA_AVATARS"),
    ("emblems", "EXTRA_EMBLEMS"),
    ("roomSymbols", "EXTRA_ROOM_SYMBOLS"),
    ("roomColors", "EXTRA_ROOM_COLORS"),
    ("badges", "EXTRA_BADGES"),
    ("planetStyles", "EXTRA_PLANET_STYLES"),
    ("sunKinds", "EXTRA_SUN_KINDS"),
    ("bonuses", "EXTRA_BONUSES"),
];

/// The most a manifest may be: it is an operator's file, but a mistaken path (a database, a log) must not be read whole.
const MAX_BYTES: usize = 64 * 1024;
/// The most names of one kind.
const MAX_NAMES: usize = 256;

/// The lists a manifest gave, by the variable they stand for.
#[derive(Debug, Default)]
pub struct Manifest {
    lists: HashMap<&'static str, String>,
}

impl Manifest {
    /// The manifest the environment names: `EXTENSIONS_FILE`, else `EXTENSIONS`, else none.
    pub fn from_env() -> Result<Self, String> {
        if let Ok(path) = std::env::var("EXTENSIONS_FILE") {
            let meta =
                std::fs::metadata(&path).map_err(|e| format!("EXTENSIONS_FILE {path}: {e}"))?;
            if meta.len() as usize > MAX_BYTES {
                return Err(format!(
                    "EXTENSIONS_FILE {path}: more than {MAX_BYTES} bytes"
                ));
            }
            let text = std::fs::read_to_string(&path)
                .map_err(|e| format!("EXTENSIONS_FILE {path}: {e}"))?;
            return Self::parse(&text).map_err(|e| format!("EXTENSIONS_FILE {path}: {e}"));
        }
        match std::env::var("EXTENSIONS") {
            Ok(text) if !text.trim().is_empty() => {
                Self::parse(&text).map_err(|e| format!("EXTENSIONS: {e}"))
            }
            _ => Ok(Self::default()),
        }
    }

    /// A manifest out of its text: an object of arrays of strings, with the kinds above and no others.
    pub fn parse(text: &str) -> Result<Self, String> {
        if text.len() > MAX_BYTES {
            return Err(format!("more than {MAX_BYTES} bytes"));
        }
        let value: Value = serde_json::from_str(text).map_err(|e| format!("not JSON: {e}"))?;
        let object = value.as_object().ok_or("expected an object of lists")?;
        let mut lists = HashMap::new();
        for (key, list) in object {
            let Some((_, variable)) = KINDS.iter().find(|(name, _)| name == key) else {
                let known: Vec<&str> = KINDS.iter().map(|(name, _)| *name).collect();
                return Err(format!(
                    "unknown kind \"{key}\" (known: {})",
                    known.join(", ")
                ));
            };
            let names = list
                .as_array()
                .ok_or_else(|| format!("\"{key}\" must be an array of strings"))?;
            if names.len() > MAX_NAMES {
                return Err(format!("\"{key}\" has more than {MAX_NAMES} names"));
            }
            let names: Vec<&str> = names
                .iter()
                .map(|name| {
                    name.as_str()
                        .filter(|name| !name.is_empty() && !name.contains(','))
                        .ok_or_else(|| {
                            format!("\"{key}\" must hold plain names, none with a comma")
                        })
                })
                .collect::<Result<_, _>>()?;
            lists.insert(*variable, names.join(","));
        }
        Ok(Self { lists })
    }

    /// The list of a kind, in the shape its variable takes: the manifest's where it names the kind, else the variable's own.
    pub fn list(&self, variable: &str) -> Option<String> {
        self.lists
            .get(variable)
            .cloned()
            .or_else(|| std::env::var(variable).ok())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../../deploy/extensions.example.json");

    #[test]
    fn the_example_names_every_kind_once_and_every_list_parses_as_its_variable_does() {
        let manifest = Manifest::parse(EXAMPLE).unwrap();
        for (kind, variable) in KINDS {
            assert!(
                manifest.lists.contains_key(variable),
                "the example has no {kind}"
            );
        }
        assert_eq!(
            manifest.lists["EXTRA_CPU_LEVELS"],
            "pilots:daredevil,pilots:careful"
        );
        assert_eq!(
            crate::protocol::parse_extra_power_ups(&manifest.lists["EXTRA_POWER_UPS"]),
            vec!["ghost-shot:ghost"]
        );
        assert!(crate::protocol::parse_extra_rules(&manifest.lists["EXTRA_RULES"]).is_ok());
        assert_eq!(
            crate::cosmetics::parse_list(&manifest.lists["EXTRA_AVATARS"]),
            vec!["badge-pack:fox"]
        );
        assert_eq!(
            crate::worlds::parse(&manifest.lists["EXTRA_PLANET_STYLES"]),
            vec!["prism-worlds:prism"]
        );
    }

    #[test]
    fn a_mistake_is_named_and_never_half_read() {
        assert!(Manifest::parse("[]").unwrap_err().contains("object"));
        assert!(Manifest::parse("{").unwrap_err().contains("JSON"));
        assert!(Manifest::parse(r#"{"powerup": []}"#)
            .unwrap_err()
            .contains("unknown kind \"powerup\""));
        assert!(Manifest::parse(r#"{"powerUps": "a:b"}"#)
            .unwrap_err()
            .contains("array"));
        assert!(Manifest::parse(r#"{"powerUps": ["a:b,c:d"]}"#)
            .unwrap_err()
            .contains("comma"));
        assert!(Manifest::parse(r#"{"powerUps": [3]}"#).is_err());
        let many = format!(
            r#"{{"powerUps": [{}]}}"#,
            vec![r#""a:b""#; MAX_NAMES + 1].join(",")
        );
        assert!(Manifest::parse(&many).unwrap_err().contains("more than"));
    }

    #[test]
    fn a_kind_the_manifest_leaves_out_falls_back_to_its_variable() {
        let manifest = Manifest::parse(r#"{"bonuses": ["a:b"]}"#).unwrap();
        assert_eq!(manifest.list("EXTRA_BONUSES").as_deref(), Some("a:b"));
        assert_eq!(manifest.list("EXTRA_NOT_SET_ANYWHERE"), None);
    }
}
