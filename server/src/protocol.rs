//! Validation helpers for untrusted wire input, checked before the room logic sees it.

use std::sync::{LazyLock, OnceLock};

use rustrict::{Censor, Trie, Type};
use serde_json::{json, Value};

use crate::wire::{Avatar, CpuLevel, Emblem, RoomColor, RoomSymbol, Visibility, Wire};

/// Tips name a ship; there are at most six.
/// The version of the wire protocol the relay speaks. A client says which one it was built for (`?v=` on its address); one built
/// for an older protocol is told to reload and let go. Not raised by hand: a TypeScript test notices when the wire changed and
/// `npm run protocol` raises it here, in `src/net/net.ts` and in `server/protocol-contract.json`.
pub const PROTOCOL_VERSION: u32 = 17;

pub const MAX_TIP: i64 = 6;
/// A teleport offers a few spots to choose from; a pick names one by its place in the list.
const MAX_SPOT: usize = 8;
/// The power-ups a room can lay, in the order the client lists them (a test holds this to the contract's `powerUpKinds`).
pub const POWER_UP_KINDS: [&str; 12] = [
    "preview",
    "teleport",
    "splitter",
    "antigravity",
    "shield",
    "blackhole",
    "planetkiller",
    "nebula",
    "piercing",
    "wormhole",
    "defense",
    "plasma",
];

/// The power-ups beyond the game's own that this relay lays: set once when it starts (`EXTRA_POWER_UPS`), empty otherwise.
static EXTRA_POWER_UPS: OnceLock<Vec<&'static str>> = OnceLock::new();

/// The anomalies beyond the game's own that this relay lays: set once when it starts (`EXTRA_ANOMALIES`), empty otherwise.
static EXTRA_ANOMALIES: OnceLock<Vec<&'static str>> = OnceLock::new();

/// The game modes beyond the game's own that this relay lets rooms play: set once when it starts (`EXTRA_GAME_MODES`), empty otherwise.
static EXTRA_GAME_MODES: OnceLock<Vec<&'static str>> = OnceLock::new();

/// The names in a comma separated list of game modes that are well formed (`extension:name`), each once and none that is one of the game's own.
pub fn parse_extra_game_modes(list: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in list.split(',').map(str::trim) {
        if power_up_name_is_well_formed(name)
            && !crate::wire::GameMode::NAMES.contains(&name)
            && !names.iter().any(|known| known == name)
        {
            names.push(name.to_string());
        }
    }
    names
}

/// Lets rooms play these game modes, besides the game's own. Called once when the relay starts, from what the operator named.
pub fn allow_extra_game_modes(names: Vec<String>) {
    let leaked: Vec<&'static str> = names
        .into_iter()
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let _ = EXTRA_GAME_MODES.set(leaked);
}

/// The game modes of extensions this relay knows, in the order the operator named them.
pub fn extra_game_modes() -> Vec<&'static str> {
    EXTRA_GAME_MODES
        .get()
        .into_iter()
        .flatten()
        .copied()
        .collect()
}

/// The extras of extensions (bonuses on a kill) that this relay lets a game pay and a report name: set once when it starts
/// (`EXTRA_BONUSES`), empty otherwise. They are no rule of a room: a table plays by the ones every client at it has.
static EXTRA_BONUSES: OnceLock<Vec<&'static str>> = OnceLock::new();

/// The game's own anomalies, in the contract's order.
fn builtin_anomalies() -> Vec<&'static str> {
    contract()["rules"]["anomalies"]["options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect()
}

/// The names in a comma separated list of anomalies that are well formed, each once and none that is one of the game's own.
pub fn parse_extra_anomalies(list: &str) -> Vec<String> {
    let own = builtin_anomalies();
    let mut names: Vec<String> = Vec::new();
    for name in list.split(',').map(str::trim) {
        if power_up_name_is_well_formed(name)
            && !own.contains(&name)
            && !names.iter().any(|known| known == name)
        {
            names.push(name.to_string());
        }
    }
    names
}

/// Lets rooms play by these anomalies, besides the game's own. Called once when the relay starts, from what the operator named.
pub fn allow_extra_anomalies(names: Vec<String>) {
    let leaked: Vec<&'static str> = names
        .into_iter()
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let _ = EXTRA_ANOMALIES.set(leaked);
}

/// The anomalies of extensions this relay knows, in the order the operator named them.
pub fn extra_anomalies() -> Vec<&'static str> {
    EXTRA_ANOMALIES
        .get()
        .into_iter()
        .flatten()
        .copied()
        .collect()
}

/// The names in a comma separated list of extras that are well formed (`extension:name`), each once. The game's own have no colon, so
/// none of them can be named here.
pub fn parse_extra_bonuses(list: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in list.split(',').map(str::trim) {
        if power_up_name_is_well_formed(name) && !names.iter().any(|known| known == name) {
            names.push(name.to_string());
        }
    }
    names
}

/// Lets games pay these extras and reports name them, besides the game's own. Called once when the relay starts, from what the operator
/// named: nothing else can add to the list, so no client can invent one.
pub fn allow_extra_bonuses(names: Vec<String>) {
    let leaked: Vec<&'static str> = names
        .into_iter()
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let _ = EXTRA_BONUSES.set(leaked);
}

/// The extras of extensions this relay knows, in the order the operator named them.
pub fn extra_bonuses() -> Vec<&'static str> {
    EXTRA_BONUSES.get().into_iter().flatten().copied().collect()
}

/// The power-ups of extensions this relay knows.
pub fn extra_power_ups() -> Vec<&'static str> {
    known_power_ups()
        .into_iter()
        .skip(POWER_UP_KINDS.len())
        .collect()
}

/// What a set rule may hold beyond the contract's options: the extensions' names the operator gave the relay.
fn extras_for_rule(key: &str) -> Vec<&'static str> {
    match key {
        "powerUpKinds" => extra_power_ups(),
        "anomalies" => extra_anomalies(),
        _ => Vec::new(),
    }
}

/// What an extension's rule holds, as the operator described it (`EXTRA_RULES`): a switch, one of a few words or whole numbers, or
/// several words, each once.
#[derive(Clone, Debug, PartialEq)]
pub enum ExtraRuleShape {
    Flag,
    /// The options, all words or all whole numbers.
    Choice(Vec<Value>),
    Set(Vec<String>),
}

/// A rule of an extension that rooms may have, named by the operator: `extension:name` and the shape of what it holds. The relay needs
/// no default: a rule that is missing from a room's rules has its default on every client, and only the values that differ are sent.
#[derive(Clone, Debug, PartialEq)]
pub struct ExtraRule {
    pub id: &'static str,
    pub shape: ExtraRuleShape,
}

/// The rules beyond the game's own that this relay lets rooms have: set once when it starts (`EXTRA_RULES`), none otherwise.
static EXTRA_RULES: OnceLock<Vec<ExtraRule>> = OnceLock::new();

/// A word an option or a set's member can be: lower case, digits and hyphens, starting with a letter (so it never reads as a number).
fn option_word_is_well_formed(word: &str) -> bool {
    word.chars().next().is_some_and(|c| c.is_ascii_lowercase())
        && !word.ends_with('-')
        && !word.contains("--")
        && word
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// One rule out of the operator's list: `extension:name=flag`, `extension:name=choice:a|b|c` (words or whole numbers) or
/// `extension:name=set:a|b|c`.
fn parse_extra_rule(entry: &str) -> Result<ExtraRule, String> {
    let bad = |why: &str| format!("rule \"{entry}\": {why}");
    let (id, shape) = entry
        .split_once('=')
        .ok_or_else(|| bad("expected extension:name=flag, =choice:a|b or =set:a|b"))?;
    if !power_up_name_is_well_formed(id) {
        return Err(bad(
            "the name is not extension:name in lower case, digits and hyphens",
        ));
    }
    fn split_options(list: &str) -> Result<Vec<&str>, &'static str> {
        let options: Vec<&str> = list.split('|').collect();
        if options.len() > 32 {
            return Err("at most 32 options");
        }
        for (at, option) in options.iter().enumerate() {
            if options[..at].contains(option) {
                return Err("an option is listed twice");
            }
        }
        Ok(options)
    }
    let shape = match shape.split_once(':') {
        None if shape == "flag" => ExtraRuleShape::Flag,
        Some(("choice", list)) => {
            let options = split_options(list).map_err(bad)?;
            let number = |option: &str| {
                option
                    .parse::<i64>()
                    .ok()
                    .filter(|n| n.to_string() == option && n.abs() <= 9_007_199_254_740_991)
            };
            if options.iter().all(|option| number(option).is_some()) {
                ExtraRuleShape::Choice(
                    options
                        .iter()
                        .filter_map(|o| number(o))
                        .map(Value::from)
                        .collect(),
                )
            } else if options
                .iter()
                .all(|option| option_word_is_well_formed(option))
            {
                ExtraRuleShape::Choice(options.into_iter().map(Value::from).collect())
            } else {
                return Err(bad("the options of a choice are all whole numbers or all words (lower case, digits and hyphens, starting with a letter)"));
            }
        }
        Some(("set", list)) => {
            let options = split_options(list).map_err(bad)?;
            if !options
                .iter()
                .all(|option| option_word_is_well_formed(option))
            {
                return Err(bad("the options of a set are words (lower case, digits and hyphens, starting with a letter)"));
            }
            ExtraRuleShape::Set(options.into_iter().map(str::to_string).collect())
        }
        _ => return Err(bad("expected =flag, =choice:a|b or =set:a|b")),
    };
    Ok(ExtraRule {
        id: Box::leak(id.to_string().into_boxed_str()),
        shape,
    })
}

/// The rules in a comma separated list (`mine:drag=choice:none|light|heavy,mine:fog=flag`). An operator's mistake is an error, not a
/// rule quietly left out: a relay that misreads what its rooms may have must not start.
pub fn parse_extra_rules(list: &str) -> Result<Vec<ExtraRule>, String> {
    let mut rules: Vec<ExtraRule> = Vec::new();
    for entry in list.split(',').map(str::trim).filter(|e| !e.is_empty()) {
        let rule = parse_extra_rule(entry)?;
        if rules.iter().any(|known| known.id == rule.id) {
            return Err(format!("rule \"{}\" is named twice", rule.id));
        }
        rules.push(rule);
    }
    Ok(rules)
}

/// Lets rooms have these rules, besides the game's own. Called once when the relay starts, from what the operator named.
pub fn allow_extra_rules(rules: Vec<ExtraRule>) {
    let _ = EXTRA_RULES.set(rules);
}

/// The rules of extensions this relay knows, in the order the operator named them.
pub fn extra_rules() -> &'static [ExtraRule] {
    EXTRA_RULES.get().map_or(&[], Vec::as_slice)
}

/// A client's value for a rule of an extension, if it is a legal one: a boolean for a switch, one of the options for a choice, distinct
/// options for a set (in the operator's order).
fn legal_extra_value(shape: &ExtraRuleShape, value: &Value) -> Option<Value> {
    match shape {
        ExtraRuleShape::Flag => value.as_bool().map(Value::Bool),
        ExtraRuleShape::Choice(options) => {
            let given = match value.as_str() {
                Some(_) => value.clone(),
                None => Value::from(whole(value)?),
            };
            options.contains(&given).then_some(given)
        }
        ExtraRuleShape::Set(options) => {
            let chosen = value.as_array()?;
            let kept: Vec<Value> = options
                .iter()
                .filter(|option| chosen.iter().any(|item| item.as_str() == Some(option)))
                .map(|option| Value::from(option.as_str()))
                .collect();
            (kept.len() == chosen.len()).then_some(Value::Array(kept))
        }
    }
}

/// The values a client gave for rules of extensions: every one has to be a rule the operator named, with a legal value. None when
/// anything is off. In the operator's order.
fn legal_extra(value: &Value) -> Option<serde_json::Map<String, Value>> {
    let given = value.as_object()?;
    if given
        .keys()
        .any(|id| !extra_rules().iter().any(|rule| rule.id == id))
    {
        return None;
    }
    let mut kept = serde_json::Map::new();
    for rule in extra_rules() {
        if let Some(v) = given.get(rule.id) {
            kept.insert(rule.id.to_string(), legal_extra_value(&rule.shape, v)?);
        }
    }
    Some(kept)
}

/// Whether a name is one an extension can give a power-up: `extension:name`, lower case, digits and hyphens on both sides of the colon.
pub fn power_up_name_is_well_formed(name: &str) -> bool {
    let part = |part: &str| {
        !part.is_empty()
            && !part.starts_with('-')
            && !part.ends_with('-')
            && !part.contains("--")
            && part
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    matches!(name.split_once(':'), Some((a, b)) if part(a) && part(b))
}

/// The CPU levels of extensions that rooms may seat, set once when the relay starts (`EXTRA_CPU_LEVELS`): empty otherwise.
static EXTRA_CPU_LEVELS: OnceLock<Vec<&'static str>> = OnceLock::new();

/// The levels in a comma separated list (`mine:careful,mine:reckless`) that are well formed (`extension:name`), each once. The game's own
/// levels have no colon, so none of them can be named here.
pub fn parse_extra_cpu_levels(list: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in list.split(',').map(str::trim) {
        if power_up_name_is_well_formed(name) && !names.iter().any(|known| known == name) {
            names.push(name.to_string());
        }
    }
    names
}

/// Lets rooms seat these CPU levels, besides the game's own. Called once when the relay starts, from what the operator named: nothing
/// else can add to the list, so no client can invent a level. A second call changes nothing.
pub fn allow_extra_cpu_levels(names: Vec<String>) {
    let leaked: Vec<&'static str> = names
        .into_iter()
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let _ = EXTRA_CPU_LEVELS.set(leaked);
}

/// The CPU levels of extensions this relay knows, in the order the operator named them.
pub fn extra_cpu_levels() -> &'static [&'static str] {
    EXTRA_CPU_LEVELS.get().map_or(&[], Vec::as_slice)
}

/// The operator's spelling of a CPU level of an extension, when this relay knows it.
pub fn extra_cpu_level(name: &str) -> Option<&'static str> {
    extra_cpu_levels()
        .iter()
        .copied()
        .find(|known| *known == name)
}

/// The names in a comma separated list that are well formed, each once and none that is one of the game's own.
pub fn parse_extra_power_ups(list: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in list.split(',').map(str::trim) {
        if power_up_name_is_well_formed(name)
            && !POWER_UP_KINDS.contains(&name)
            && !names.iter().any(|known| known == name)
        {
            names.push(name.to_string());
        }
    }
    names
}

/// Lets rooms lay these power-ups, besides the game's own. Called once when the relay starts, from what the operator named: nothing
/// else can add to the list, so no client can invent one. A second call changes nothing.
pub fn allow_extra_power_ups(names: Vec<String>) {
    let leaked: Vec<&'static str> = names
        .into_iter()
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let _ = EXTRA_POWER_UPS.set(leaked);
}

/// Every power-up this relay knows: the game's own, then those the operator named.
pub fn known_power_ups() -> Vec<&'static str> {
    let mut kinds: Vec<&'static str> = POWER_UP_KINDS.to_vec();
    kinds.extend(EXTRA_POWER_UPS.get().into_iter().flatten().copied());
    kinds
}

/// Names the power-ups of extensions the tests lay: whichever test runs first sets them, and they are the same in all.
#[cfg(test)]
pub fn allow_test_power_ups() {
    allow_extra_power_ups(vec!["mine:ghost".to_string(), "pro:armour".to_string()]);
    allow_extra_cpu_levels(vec![
        "mine:careful".to_string(),
        "pro:daredevil".to_string(),
    ]);
    allow_extra_anomalies(vec!["mine:wind".to_string(), "pro:mirror".to_string()]);
    allow_extra_bonuses(vec!["mine:far-hit".to_string(), "pro:ace".to_string()]);
    allow_extra_game_modes(vec!["mine:orbit".to_string(), "pro:duel".to_string()]);
    allow_extra_rules(
        parse_extra_rules(
            "mine:drag=choice:none|light|heavy,mine:fog=flag,mine:tags=set:a|b|c,pro:level=choice:1|2|3",
        )
        .expect("the tests' rules are well formed"),
    );
}

/// The rules a game is played by when only some of the extensions' power-ups and anomalies are at the table: the kinds that are the
/// game's own or in `allowed` (and the anomalies in `allowed_anomalies`), in the usual order. When none is left the power-ups are switched off and the kinds stand as the standard rules have them,
/// so the rules stay as legal as they came.
pub fn rules_for_table(rules: &RoomRules, allowed: &[&str], allowed_anomalies: &[&str]) -> Value {
    let mut value = rules.to_value();
    let own = builtin_anomalies();
    let anomalies: Vec<Value> = rules
        .get("anomalies")
        .as_array()
        .into_iter()
        .flatten()
        .filter(|kind| {
            kind.as_str()
                .is_some_and(|name| own.contains(&name) || allowed_anomalies.contains(&name))
        })
        .cloned()
        .collect();
    value["anomalies"] = Value::Array(anomalies);
    let kinds: Vec<Value> = rules
        .get("powerUpKinds")
        .as_array()
        .into_iter()
        .flatten()
        .filter(|kind| {
            kind.as_str()
                .is_some_and(|name| POWER_UP_KINDS.contains(&name) || allowed.contains(&name))
        })
        .cloned()
        .collect();
    if kinds.is_empty() {
        value["powerUps"] = json!(false);
        value["powerUpKinds"] = json!(POWER_UP_KINDS);
    } else {
        value["powerUpKinds"] = Value::Array(kinds);
    }
    value
}

/// `rules_for_table`, and the rules of extensions cut down as well: those at the table (`allowed_rules`) keep their values, any other
/// is left out, which is its default on every client.
pub fn rules_for_table_with_rules(
    rules: &RoomRules,
    allowed: &[&str],
    allowed_anomalies: &[&str],
    allowed_rules: &[&str],
) -> Value {
    let mut value = rules_for_table(rules, allowed, allowed_anomalies);
    if let Some(extra) = value.get_mut("extra").and_then(Value::as_object_mut) {
        extra.retain(|id, _| allowed_rules.contains(&id.as_str()));
    }
    if value["extra"]
        .as_object()
        .is_some_and(|extra| extra.is_empty())
    {
        if let Some(object) = value.as_object_mut() {
            object.remove("extra");
        }
    }
    value
}

/// The most points one stake may name on the wire; the host holds a player to what they actually have.
const MAX_STAKE: f64 = 1_000_000.0;

/// The longest a player name may be.
pub const MAX_NAME_LENGTH: usize = 24;

/// `name.trim().slice(0, 24)`; None when the value is not a non-empty trimmed string.
pub fn clean_name_checked(value: Option<&Value>) -> Option<String> {
    let s = value.and_then(Value::as_str)?;
    let cleaned = clean_text(s, MAX_NAME_LENGTH);
    (!cleaned.is_empty()).then_some(cleaned)
}

/// A player name from a lobby message: cleaned like any name, then held to the profanity check the
/// boards and room names already pass. The error is what the player is told.
pub fn parse_player_name(value: Option<&Value>) -> Result<String, &'static str> {
    let name = clean_name_checked(value).ok_or(NAME_REQUIRED)?;
    if is_acceptable_name(&name) {
        Ok(name)
    } else {
        Err(NAME_REFUSED)
    }
}

/// A name close to `wanted` that nobody holds: "Anna" becomes "Anna 2", "Anna 2" becomes "Anna 3". `taken` says whether
/// somebody holds a name; None when the first hundred are all gone. The suffix fits within the longest a name may be.
pub fn free_name(wanted: &str, taken: impl Fn(&str) -> bool) -> Option<String> {
    // "Anna 2" counts on from its number; "Player1" keeps its digit, which is part of the name.
    let stem = wanted
        .rsplit_once(' ')
        .filter(|(stem, number)| {
            !stem.trim().is_empty()
                && !number.is_empty()
                && number.chars().all(|c| c.is_ascii_digit())
        })
        .map_or(wanted, |(stem, _)| stem.trim_end());
    (2..=100).find_map(|n| {
        let suffix = format!(" {n}");
        let candidate = format!(
            "{}{suffix}",
            clean_text(stem, MAX_NAME_LENGTH - suffix.len()).trim_end()
        );
        (!taken(&candidate) && is_acceptable_name(&candidate)).then_some(candidate)
    })
}

/// What the player is told when the name is missing or empty.
pub const NAME_REQUIRED: &str = "A non-empty player name is required";
/// What the player is told when the name fails the profanity check.
pub const NAME_REFUSED: &str = "That name is not allowed";

/// What a player is told when somebody in the room already goes by that name.
pub const NAME_TAKEN: &str = "That name is taken in this room";
/// What a player is told when a room plays a game mode of an extension their version does not have.
pub const NO_GAME_MODE: &str = "This game mode needs an extension your version does not have";
/// The most a seat's secret may be, as the JSON it is sent as. It is a choice (stay, or jump to a spot), not state.
pub const MAX_SECRET_BYTES: usize = 2048;
/// What a player is told when the room's game mode keeps secrets that their version cannot hold: it would be sent the whole state or
/// none of it. The seat is not given to a client that did not say it can keep them.
pub const NO_SECRET_STATE: &str = "This game mode keeps secrets that your version cannot hold";
/// What the host is told when somebody at the table lacks the extension's game mode the room would change to.
pub const NO_GAME_MODE_AT_TABLE: &str =
    "Somebody in this room does not have the extension of that game mode";
/// What a player is told when they rename again right after a rename.
pub const RENAME_TOO_FAST: &str = "Wait a moment before changing your name again";

/// What a player is told when the password they sent does not open the room (or they sent none).
pub const WRONG_PASSWORD: &str = "Wrong password";

/// Whether an error is about the room's password, so the client can put it at the password field.
pub fn is_password_refusal(message: &str) -> bool {
    [WRONG_PASSWORD, crate::auth::PASSWORDS_EXHAUSTED].contains(&message)
}

/// Whether an error is about the player's name, so the client can put it under the name field.
pub fn is_name_refusal(message: &str) -> bool {
    [
        NAME_REQUIRED,
        NAME_REFUSED,
        NAME_TAKEN,
        crate::tournament::NAME_TAKEN,
        RENAME_TOO_FAST,
    ]
    .contains(&message)
}

/// The longest a room name may be: room for a full-length player name plus "'s room".
pub const MAX_ROOM_NAME_LENGTH: usize = 40;

/// What the host typed as the room's name.
#[derive(Debug, PartialEq)]
pub enum RoomName {
    /// Nothing usable was typed; the room is called after its host.
    Default,
    Named(String),
    /// The words will not do on a public list.
    Refused,
}

/// A room name from a `create_room`, cleaned like a player name (longer allowed) and held to the
/// same profanity check. A blank or missing one is not an error: the room gets the default.
pub fn parse_room_name(value: Option<&Value>) -> RoomName {
    match value {
        None | Some(Value::Null) => RoomName::Default,
        Some(Value::String(s)) => {
            let cleaned = clean_text(s, MAX_ROOM_NAME_LENGTH);
            if cleaned.is_empty() {
                RoomName::Default
            } else if is_acceptable_name(&cleaned) {
                RoomName::Named(cleaned)
            } else {
                RoomName::Refused
            }
        }
        Some(_) => RoomName::Refused,
    }
}

/// "Ada's room"; a host name the check refuses gives "Room N" instead, so a default cannot slip a
/// bad word onto the list either.
pub fn default_room_name(host: &str, number: u64) -> String {
    let name = format!("{host}'s room");
    if is_acceptable_name(&name) {
        name
    } else {
        format!("Room {number}")
    }
}

/// Control characters (C0/C1, DEL, zero-width/bidi chars) are stripped so a name cannot smuggle
/// terminal escapes or invisible directionality into other clients' UIs; then the text is trimmed
/// and cut to `MAX_NAME_LENGTH` UTF-16 units. May come out empty.
fn clean_text(s: &str, max: usize) -> String {
    let stripped: String = s
        .chars()
        .filter(|c| {
            let u = *c as u32;
            !matches!(u, 0x00..=0x1F | 0x7F..=0x9F)
                && !matches!(u, 0x200B | 0x200E..=0x200F | 0x202A..=0x202E | 0x2060..=0x2064 | 0xFEFF
                    | 0x2066..=0x2069 | 0x061C | 0x115F | 0x1160 | 0x2800 | 0x3164 | 0xFFA0)
        })
        .collect();
    let stripped = stripped.trim();
    let mut units = 0;
    let mut end = stripped.len();
    for (index, character) in stripped.char_indices() {
        let width = character.len_utf16();
        if units + width > max {
            end = index;
            break;
        }
        units += width;
    }
    stripped[..end].to_string()
}

/// A CPU seat's level from a client. There is no default: anything but a level is None.
pub fn parse_cpu_level(value: Option<&Value>) -> Option<CpuLevel> {
    value.and_then(Value::as_str).and_then(CpuLevel::parse)
}

/// How a room presents itself: whether it is listed, and its symbol and colour.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoomLook {
    pub visibility: Visibility,
    pub symbol: RoomSymbol,
    pub color: RoomColor,
}

impl RoomLook {
    pub fn is_private(&self) -> bool {
        self.visibility == Visibility::Private
    }
}

/// A room's look from a client, read from an object that holds the keys (a `create_room` message,
/// or the `look` of a `set_room`). A missing key takes its default; a value that is not one of the
/// choices makes the whole look invalid.
pub fn parse_room_look(value: &Value) -> Option<RoomLook> {
    if !is_record(value) {
        return None;
    }
    Some(RoomLook {
        visibility: choice_of(value.get("visibility"))?,
        symbol: choice_of(value.get("symbol"))?,
        color: choice_of(value.get("color"))?,
    })
}

/// A player's symbol from a client; a missing one is the default, anything that is not a choice is None.
pub fn parse_avatar(value: Option<&Value>) -> Option<Avatar> {
    choice_of(value)
}

/// A tournament team's emblem from a client; a missing one is the default, anything that is not a choice is None.
pub fn parse_emblem(value: Option<&Value>) -> Option<Emblem> {
    choice_of(value)
}

/// One of the choices; a missing (or null) value is the default.
fn choice_of<T: Wire + Default>(value: Option<&Value>) -> Option<T> {
    match value.filter(|v| !v.is_null()) {
        None => Some(T::default()),
        Some(v) => v.as_str().and_then(T::parse),
    }
}

/// Largest double-precision integer (`Number.isSafeInteger`).
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

pub fn is_record(value: &Value) -> bool {
    value.is_object()
}

/// `Number.isFinite`, for JSON numbers (whole-number literals included).
fn is_finite_number(value: Option<&Value>) -> bool {
    value.and_then(Value::as_f64).is_some_and(|f| f.is_finite())
}

/// `Number.isSafeInteger`: an integer a double can hold exactly.
pub fn is_safe_integer(value: &Value) -> bool {
    let Some(n) = value.as_number() else {
        return false;
    };
    if let Some(i) = n.as_i64() {
        return (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&i);
    }
    if let Some(u) = n.as_u64() {
        return u <= MAX_SAFE_INTEGER as u64;
    }
    if let Some(f) = n.as_f64() {
        return f.fract() == 0.0 && f.abs() <= MAX_SAFE_INTEGER as f64;
    }
    false
}

/// `Number.isInteger(v) && v >= min && v <= max`.
fn is_int_between(value: &Value, min: i64, max: i64) -> bool {
    let Some(f) = value.as_f64() else {
        return false;
    };
    f.fract() == 0.0 && f >= min as f64 && f <= max as f64
}

/// A client's aim/fire request, as the host will apply it.
pub fn is_input_message(value: &Value) -> bool {
    if !is_record(value) {
        return false;
    }
    match value.get("kind").and_then(Value::as_str) {
        Some("adjust") => {
            is_finite_number(value.get("dAngle")) && is_finite_number(value.get("dPower"))
        }
        Some("aim") => is_finite_number(value.get("angle")) && is_finite_number(value.get("power")),
        Some("fire") | Some("skip") | Some("skipRound") | Some("power") | Some("cancel")
        | Some("cheer") => true,
        // A shot-down player calls the next shot of the ship they root for.
        Some("call") => matches!(
            value.get("call").and_then(Value::as_str),
            Some("hit" | "miss" | "hitBy")
        ),
        // A shot-down player roots for a ship (escape pods, no points).
        Some("fan") => value
            .get("pick")
            .is_some_and(|pick| is_int_between(pick, 0, MAX_TIP - 1)),
        // An answer to the vote to skip the round.
        Some("skipVote") => matches!(value.get("yes"), Some(Value::Bool(_))),
        // A teleport spot picked by number: there are only a few.
        Some("spot") => value
            .get("index")
            .is_some_and(|index| is_int_between(index, 0, MAX_SPOT as i64 - 1)),
        Some("bet") => match value.get("pick") {
            Some(pick) => {
                is_safe_integer(pick)
                    && pick
                        .as_f64()
                        .is_some_and(|f| f >= -1.0 && f < MAX_TIP as f64)
                    // `round` says the tip is about the winner of the round, `stake` bets points on it.
                    && matches!(value.get("round"), None | Some(Value::Bool(_)))
                    && value.get("stake").is_none_or(is_stake)
            }
            None => false,
        },
        _ => false,
    }
}

/// A stake on the round question: a whole number of points, not absurdly many (whether the player has them is the host's call).
fn is_stake(value: &Value) -> bool {
    is_safe_integer(value)
        && value
            .as_f64()
            .is_some_and(|f| (0.0..=MAX_STAKE).contains(&f))
}

/// The highest daily-challenge total the relay takes. Not a proof of anything — a run that scores
/// more than this is not a run — the board has no way to fly the challenge again (`leaderboard`).
pub const MAX_DAILY_SCORE: i64 = 10_000_000;
/// The four-digit years a submitted day may carry. The client only ever sends the days the daily
/// challenge has been played on, and `?daily=…` goes back no further than the game has existed.
const DAY_YEAR_RANGE: std::ops::RangeInclusive<i32> = 2000..=2999;

/// A `YYYY-MM-DD` calendar day from a client: the shape *and* a date that exists (the same rule as
/// the client's `isDateKey`).
pub fn is_date_key(value: &Value) -> bool {
    let Some(text) = value.as_str() else {
        return false;
    };
    let bytes = text.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    if !bytes
        .iter()
        .enumerate()
        .all(|(at, byte)| at == 4 || at == 7 || byte.is_ascii_digit())
    {
        return false;
    }
    let year = text[0..4].parse::<i32>().unwrap();
    let month = text[5..7].parse::<u32>().unwrap();
    let day = text[8..10].parse::<u32>().unwrap();
    DAY_YEAR_RANGE.contains(&year)
        && (1..=12).contains(&month)
        && day >= 1
        && day <= days_in_month(year, month)
}

/// The days of a month in the proleptic Gregorian calendar, February included.
fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
            if leap {
                29
            } else {
                28
            }
        }
    }
}

/// How many sectors a daily challenge has.
pub const DAILY_SECTORS: i64 = 5;
/// The most points of a path a daily shot may bring along.
pub const MAX_SHOT_TRAIL: usize = 240;
/// A path stays near the field; a shot that left it comes back or times out.
const MAX_SHOT_COORD: f64 = 100_000.0;
/// More than any sector has targets or shots; the client fills the fields, this only bounds them.
const MAX_SECTOR_COUNT: i64 = 32;

/// A daily run a client wants on the board: the day it was flown, the name to post it under, and
/// the total, with the run's best shot if it hit anything. The name is cleaned like any other
/// player name, and the day has to be a real one.
#[derive(Clone, Debug, PartialEq)]
pub struct DailyScore {
    pub day: String,
    pub name: String,
    pub score: i64,
    pub shot: Option<crate::leaderboard::Shot>,
}

/// The `day` of a `daily_top`: which day's board is wanted.
pub fn parse_daily_day(value: &Value) -> Option<String> {
    value
        .get("day")
        .filter(|day| is_date_key(day))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

/// An integer in a range, as a client sent it.
fn bounded_integer(value: Option<&Value>, range: std::ops::RangeInclusive<i64>) -> Option<i64> {
    let number = value.filter(|v| is_safe_integer(v))?.as_f64()? as i64;
    range.contains(&number).then_some(number)
}

/// A number in a range, as a client sent it.
fn bounded_number(value: Option<&Value>, range: std::ops::RangeInclusive<f64>) -> Option<f64> {
    value?.as_f64().filter(|number| range.contains(number))
}

/// The shot a `daily_submit` brought along, or None when it is not one.
fn parse_daily_shot(value: &Value) -> Option<crate::leaderboard::Shot> {
    if !is_record(value) {
        return None;
    }
    let down = value.get("down")?.as_array()?;
    let trail = value.get("trail")?.as_array()?;
    if down.len() > MAX_SECTOR_COUNT as usize
        || trail.len() < 4
        || trail.len() > MAX_SHOT_TRAIL * 2
        || trail.len() % 2 != 0
    {
        return None;
    }
    let terrain = match value.get("terrain") {
        None => Vec::new(),
        Some(value) => {
            let values = value.as_array()?;
            // One entry per planet: a daily sector has at most 7 (`PLANETS` in `src/sim/challenge.ts`).
            if values.len() > 7 {
                return None;
            }
            values
                .iter()
                .map(|hit| bounded_integer(Some(hit), 0..=32))
                .collect::<Option<Vec<_>>>()?
        }
    };
    Some(crate::leaderboard::Shot {
        terrain,
        points: bounded_integer(value.get("points"), 1..=MAX_DAILY_SCORE)?,
        sector: bounded_integer(value.get("sector"), 0..=DAILY_SECTORS - 1)?,
        down: down
            .iter()
            .map(|target| bounded_integer(Some(target), 1..=MAX_SECTOR_COUNT))
            .collect::<Option<Vec<_>>>()?,
        attempt: bounded_integer(value.get("attempt"), 1..=MAX_SECTOR_COUNT)?,
        left: bounded_integer(value.get("left"), 0..=MAX_SECTOR_COUNT)?,
        angle: bounded_number(value.get("angle"), -360.0..=720.0)?,
        power: bounded_number(value.get("power"), 0.0..=100.0)?,
        trail: trail
            .iter()
            .map(|point| bounded_number(Some(point), -MAX_SHOT_COORD..=MAX_SHOT_COORD))
            .collect::<Option<Vec<_>>>()?,
    })
}

/// A `daily_submit`, or None when the day, the name, the score or a shot it brought will not do.
pub fn parse_daily_submit(value: &Value) -> Option<DailyScore> {
    if !is_record(value) {
        return None;
    }
    let day = parse_daily_day(value)?;
    let name = clean_name_checked(value.get("name"))?;
    let score = value
        .get("score")
        .filter(|score| is_safe_integer(score))?
        .as_f64()? as i64;
    let shot = match value.get("shot") {
        None | Some(Value::Null) => None,
        Some(shot) => Some(parse_daily_shot(shot)?),
    };
    (0..=MAX_DAILY_SCORE)
        .contains(&score)
        .then_some(DailyScore {
            day,
            name,
            score,
            shot,
        })
}

/// German words the English dictionary takes for something else: "brauchen" and its kin contain
/// `bra`, which it reads as a word of its own. Each entry also clears the words built on it
/// (`brau` covers `brauchen`, `Brause`, `Braut`, `Braunschweig`), so these are stems; a stem here
/// must not be, or begin, a word the dictionary is right about.
const GERMAN_SAFE_WORDS: &[&str] = &[
    "brau",
    "bräu",
    "brav",
    "churer",
    "kanal",
    "analys",
    "analpha",
    "schwarzenegger",
    "tschure",
    "knutte",
    "spastik",
];

/// German profanity the English dictionary lacks, taken from the German list of LDNOOBW
/// (<https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words>, © Shutterstock,
/// Inc., CC BY 4.0) and cut down to words that do not turn up inside ordinary ones. Left out on
/// purpose: `nackt`, `porno`, `muschi`, `popel` and the like (ordinary or ambiguous), and `möse` and
/// `vögeln` (the check folds umlauts, so they would also refuse `Mose` and `Vogeln`). Lower case only,
/// and `rustrict` has already folded `ß` and umlauts when it compares.
const GERMAN_PROFANITY: &[&str] = &[
    "analritter",
    "arschloch",
    "arschficker",
    "arschlecker",
    "ficken",
    "fickt",
    "flittchen",
    "fotze",
    "hackfresse",
    "hure",
    "hurensohn",
    "kackbratze",
    "kackwurst",
    "kampflesbe",
    "kanake",
    "neger",
    "nutte",
    "pimmel",
    "pimpern",
    "pissen",
    "pisser",
    "schlampe",
    "scheisse",
    "scheisser",
    "schwanzlutscher",
    "schwuchtel",
    "tittchen",
    "titten",
    "wichse",
    "wichsen",
    "wichser",
    "vollpfosten",
    "bimbo",
    "mutterficker",
    "ficker",
    "spasti",
    "fotzen",
];

/// The default `rustrict` dictionary plus `GERMAN_PROFANITY` and `GERMAN_SAFE_WORDS`.
static DICTIONARY: LazyLock<Trie> = LazyLock::new(|| {
    let mut trie = Trie::default();
    for word in GERMAN_PROFANITY.iter().copied() {
        trie.set(word, Type::PROFANE | Type::MODERATE);
    }
    for word in GERMAN_SAFE_WORDS.iter().copied() {
        trie.set(word, Type::SAFE);
    }
    trie
});

/// Whether a name may stand on a public board. `clean_name_checked` has already dropped the control
/// characters and cut the length; this is about the words themselves.
///
/// It is `rustrict` at its "inappropriate" threshold: an English dictionary with the usual simple
/// evasions folded in (`f4ck`, `sh1t` and `a55hole` are all caught), and the German words it
/// mistakes (`brauchen`) cleared. Two honest limits come with it, and neither is a reason not to
/// have it: the dictionary is English, so German profanity is covered only in part — `Arsch` and
/// `Hurensohn` are, `Fick` is not — and it reads no context, so a few real surnames come out
/// unacceptable (`Hancock`, `Dick`). A name that is refused can simply be typed again.
pub fn is_acceptable_name(name: &str) -> bool {
    !Censor::from_str(name)
        .with_trie(&DICTIONARY)
        .analyze()
        .is(Type::INAPPROPRIATE)
}

/// The longest chat message, in UTF-16 units like a name.
pub const MAX_CHAT_LENGTH: usize = 200;

/// A chat message from a client: control and invisible characters stripped, trimmed, cut to length, and
/// every word the profanity check objects to starred out (`rustrict`, like names — with the same limits: the
/// dictionary is English). None when nothing is left to say.
pub fn clean_chat(value: Option<&Value>) -> Option<String> {
    let cleaned = clean_text(value.and_then(Value::as_str)?, MAX_CHAT_LENGTH);
    (!cleaned.is_empty()).then(|| censor(&cleaned))
}

/// `text` with the objectionable words starred out. `rustrict` also folds what it passes through
/// (`ä` comes out as `a`), so only the stars are taken from it and everything else stays as typed.
fn censor(text: &str) -> String {
    let censored = Censor::from_str(text).with_trie(&DICTIONARY).censor();
    if censored.chars().count() != text.chars().count() {
        return censored;
    }
    text.chars()
        .zip(censored.chars())
        .map(|(typed, out)| if out == '*' { '*' } else { typed })
        .collect()
}

/// `protocol-contract.json`, compiled in: the one place the rules' defaults, options and kinds are written. The client writes it
/// from its rule table (`npm run protocol`); the relay reads the rules it accepts from it, so a rule is never described twice.
pub fn contract() -> &'static Value {
    static CONTRACT: LazyLock<Value> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../protocol-contract.json"))
            .expect("protocol-contract.json is JSON")
    });
    &CONTRACT
}

/// The rules of an online game, chosen by whoever creates (and later edits) the room: a value for every rule of the contract, each
/// one a legal one (see `parse_rules`). Held as the JSON they travel as, since the relay passes them on far more than it reads them.
#[derive(Clone, Debug, PartialEq)]
pub struct RoomRules(serde_json::Map<String, Value>);

impl RoomRules {
    /// The rules as they leave the relay, keyed like the client-side `RoomRules` object.
    pub fn to_value(&self) -> Value {
        Value::Object(self.0.clone())
    }

    /// A rule's value, which the contract has a default for.
    pub fn get(&self, key: &str) -> &Value {
        &self.0[key]
    }

    /// These rules with one rule set to a value the caller knows to be legal (for tools and tests; a client's rules go through `parse_rules`).
    pub fn with(mut self, key: &str, value: Value) -> Self {
        assert!(self.0.contains_key(key), "no rule {key} in the contract");
        self.0.insert(key.to_string(), value);
        self
    }

    /// The values of the rules of extensions that differ from their default (a missing rule has its default); none when none does.
    pub fn extra(&self) -> Option<&serde_json::Map<String, Value>> {
        self.0.get("extra").and_then(Value::as_object)
    }

    pub fn mayhem(&self) -> i64 {
        self.get("mayhem").as_i64().unwrap_or(0)
    }

    pub fn chat_players_only(&self) -> bool {
        self.get("chatPlayersOnly").as_bool().unwrap_or(false)
    }
}

/// The standard rules: the contract's defaults.
pub static DEFAULT_RULES: LazyLock<RoomRules> = LazyLock::new(|| {
    RoomRules(
        contract()["defaults"]
            .as_object()
            .expect("the contract has defaults")
            .clone(),
    )
});

/// The rules as they leave the relay, keyed like the client-side `RoomRules` object.
pub fn rules_to_value(rules: &RoomRules) -> Value {
    rules.to_value()
}

/// A whole number out of a JSON number that is one (`5` and `5.0` are both 5).
fn whole(value: &Value) -> Option<i64> {
    let f = value.as_f64()?;
    (f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0).then_some(f as i64)
}

/// A client's value for one rule, if it is a legal one, as the relay keeps it: a boolean for a switch, one of the contract's options
/// (or, for a rule that says so, any whole number in its range) for a choice, and for a set a list of distinct options, in
/// the contract's order, never empty where the contract says so.
fn legal_value(key: &str, spec: &Value, value: &Value) -> Option<Value> {
    match spec["kind"].as_str()? {
        "flag" => value.as_bool().map(Value::Bool),
        "choice" => {
            let options = contract()["options"][key].as_array()?;
            if let Some(word) = value.as_str() {
                return options
                    .iter()
                    .any(|option| option.as_str() == Some(word))
                    .then(|| value.clone());
            }
            let number = whole(value)?;
            let listed = options.iter().any(|option| option.as_i64() == Some(number));
            let in_range = spec["accepts"].as_array().is_some_and(|range| {
                matches!((range[0].as_i64(), range[1].as_i64()), (Some(min), Some(max)) if (min..=max).contains(&number))
            });
            (listed || in_range).then(|| Value::from(number))
        }
        "set" => {
            let chosen = value.as_array()?;
            let mut options = spec["options"].as_array()?.clone();
            // What the operator named (power-ups, anomalies) is legal beside the contract's: nothing else is.
            options.extend(extras_for_rule(key).into_iter().map(Value::from));
            let mut kept = Vec::new();
            for option in &options {
                let times = chosen.iter().filter(|item| *item == option).count();
                if times > 1 {
                    return None;
                }
                if times == 1 {
                    kept.push(option.clone());
                }
            }
            // Every item has to have been one of the options.
            if kept.len() != chosen.len()
                || (spec["nonEmpty"].as_bool() == Some(true) && kept.is_empty())
            {
                return None;
            }
            Some(Value::Array(kept))
        }
        _ => None,
    }
}

/// Validates untrusted rules from a client; None when anything is off. A rule that is missing (or null) has its default; one that
/// is there has to be legal. Anything the contract does not name is left out.
pub fn parse_rules(value: &Value) -> Option<RoomRules> {
    if !is_record(value) {
        return None;
    }
    let contract = contract();
    let mut rules = serde_json::Map::new();
    for (key, spec) in contract["rules"].as_object()? {
        let given = value.get(key).filter(|v| !v.is_null());
        let legal = match given {
            None => contract["defaults"][key].clone(),
            Some(v) => legal_value(key, spec, v)?,
        };
        rules.insert(key.clone(), legal);
    }
    // The rules of extensions are not in the contract: the operator's list says which there are. A rule it did not name refuses the rules.
    if let Some(given) = value.get("extra").filter(|v| !v.is_null()) {
        let extra = legal_extra(given)?;
        if !extra.is_empty() {
            rules.insert("extra".to_string(), Value::Object(extra));
        }
    }
    Some(RoomRules(rules))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_taken_name_gets_the_next_free_number() {
        let held = ["Anna", "Anna 2", "Anna 3"];
        let taken = |n: &str| held.iter().any(|h| h.eq_ignore_ascii_case(n));
        assert_eq!(free_name("Anna", taken).as_deref(), Some("Anna 4"));
        // A number the player already put there is counted on, not piled up.
        assert_eq!(free_name("anna 2", taken).as_deref(), Some("anna 4"));
        assert_eq!(free_name("Bea", taken).as_deref(), Some("Bea 2"));
    }

    #[test]
    fn a_suggested_name_fits_the_longest_a_name_may_be() {
        let long = "Mara".repeat(MAX_NAME_LENGTH / 4);
        let suggestion = free_name(&long, |n| n == long).unwrap();
        assert_eq!(suggestion, format!("{} 2", &long[..MAX_NAME_LENGTH - 2]));
        assert_eq!(suggestion.encode_utf16().count(), MAX_NAME_LENGTH);
        // Nothing free in the first hundred: no suggestion.
        assert_eq!(free_name("Anna", |_| true), None);
    }

    #[test]
    fn input_validation_matches_wire_contract() {
        assert!(is_input_message(&json!({"kind":"bet","pick":-1})));
        assert!(is_input_message(&json!({"kind":"bet","pick":0})));
        assert!(is_input_message(&json!({"kind":"bet","pick":5})));
        assert!(is_input_message(
            &json!({"kind":"bet","pick":2,"round":true})
        ));
        assert!(is_input_message(
            &json!({"kind":"bet","pick":2,"round":false})
        ));
        assert!(is_input_message(
            &json!({"kind":"bet","pick":2,"round":true,"stake":200})
        ));
        for invalid in [
            json!({"kind":"bet"}),
            json!({"kind":"bet","pick":-2}),
            json!({"kind":"bet","pick":6}),
            json!({"kind":"bet","pick":1.5}),
            json!({"kind":"bet","pick":"1"}),
            json!({"kind":"bet","pick":2,"round":"yes"}),
            json!({"kind":"bet","pick":2,"round":true,"stake":-10}),
            json!({"kind":"bet","pick":2,"round":true,"stake":2.5}),
            json!({"kind":"bet","pick":2,"round":true,"stake":"100"}),
            json!({"kind":"bet","pick":2,"round":true,"stake":10000000}),
        ] {
            assert!(!is_input_message(&invalid), "rejected input: {invalid}");
        }
        assert!(is_input_message(
            &json!({"kind":"aim","angle":0,"power":55})
        ));
        assert!(!is_input_message(
            &json!({"kind":"aim","angle":"0","power":55})
        ));
        // Rooting for a ship names a ship (no draw), and a cheer is just that.
        assert!(is_input_message(&json!({"kind":"fan","pick":0})));
        assert!(is_input_message(&json!({"kind":"fan","pick":5})));
        assert!(is_input_message(&json!({"kind":"cheer"})));
        for call in ["hit", "miss", "hitBy"] {
            assert!(is_input_message(&json!({"kind":"call","call":call})));
        }
        for invalid in [
            json!({"kind":"call"}),
            json!({"kind":"call","call":"maybe"}),
            json!({"kind":"call","call":1}),
        ] {
            assert!(!is_input_message(&invalid), "rejected input: {invalid}");
        }
        for invalid in [
            json!({"kind":"fan"}),
            json!({"kind":"fan","pick":-1}),
            json!({"kind":"fan","pick":6}),
            json!({"kind":"fan","pick":"2"}),
        ] {
            assert!(!is_input_message(&invalid), "rejected input: {invalid}");
        }
    }

    #[test]
    fn clean_names_trim_after_stripping_controls_and_preserve_joiners() {
        assert_eq!(
            clean_name_checked(Some(&json!("\u{200b} Bob\u{200b}"))).as_deref(),
            Some("Bob")
        );
        assert_eq!(
            clean_name_checked(Some(&json!("👩‍🚀"))).as_deref(),
            Some("👩‍🚀")
        );
        assert_eq!(
            clean_name_checked(Some(&json!("می‌خواهم"))).as_deref(),
            Some("می‌خواهم")
        );
        assert_eq!(
            clean_name_checked(Some(&json!("  \u{0007}  Ada  "))).as_deref(),
            Some("Ada")
        );
        assert_eq!(
            clean_name_checked(Some(&json!("😀".repeat(13))))
                .unwrap()
                .encode_utf16()
                .count(),
            24
        );
    }

    fn valid_rules() -> Value {
        json!({
            "rounds":5,"maxPlanets":4,"invisiblePlanets":false,"edges":"wall",
            "fixedPower":true,"fixedPowerLevel":70,"maxPower":80,"shotTime":20,
            "styleBonuses":true,"neighborGrace":1,"simultaneousShots":true,
            "hiddenAim":false,"fadingTrails":2,"mayhem":2,"betting":true,"chatPlayersOnly":true,
            "powerUps":true,"powerUpKinds":["teleport","shield"],"powerUpAmount":3
        })
    }

    #[test]
    fn shared_menu_contract_matches_relay_defaults_and_slider_options() {
        assert_eq!(rules_to_value(&DEFAULT_RULES), contract()["defaults"]);
        for (key, options) in contract()["options"].as_object().unwrap() {
            for option in options.as_array().unwrap() {
                let mut rules = valid_rules();
                rules[key] = option.clone();
                assert!(
                    parse_rules(&rules).is_some(),
                    "relay rejected {key}={option}"
                );
            }
        }
    }

    #[test]
    fn every_rule_of_the_contract_has_a_default_a_kind_and_the_values_that_kind_needs() {
        let contract = contract();
        let rules = contract["rules"].as_object().unwrap();
        assert_eq!(
            rules.keys().collect::<Vec<_>>().len(),
            contract["defaults"].as_object().unwrap().len()
        );
        for (key, spec) in rules {
            let default = &contract["defaults"][key];
            assert!(!default.is_null(), "{key} has no default");
            match spec["kind"].as_str().unwrap() {
                "flag" => assert!(default.is_boolean(), "{key}"),
                "choice" => assert!(
                    contract["options"][key]
                        .as_array()
                        .is_some_and(|options| options.contains(default)),
                    "{key}: the default is not one of the options"
                ),
                "set" => assert!(
                    spec["options"].as_array().is_some_and(|options| default
                        .as_array()
                        .unwrap()
                        .iter()
                        .all(|item| options.contains(item))),
                    "{key}: the default holds something that is not an option"
                ),
                other => panic!("{key} has the unknown kind {other}"),
            }
        }
    }

    #[test]
    fn the_kinds_and_anomalies_the_relay_names_are_the_contracts() {
        assert_eq!(
            contract()["rules"]["powerUpKinds"]["options"],
            json!(POWER_UP_KINDS)
        );
    }

    #[test]
    fn rules_keep_complete_values_and_give_a_missing_rule_its_default() {
        let parsed = parse_rules(&valid_rules()).expect("complete rules accepted");
        let rules = rules_to_value(&parsed);
        assert_eq!(rules["rounds"], json!(5));
        assert_eq!(rules["fixedPowerLevel"], json!(70));
        assert_eq!(rules["maxPower"], json!(80));
        assert_eq!(rules["edges"], json!("wall"));
        assert_eq!(rules["betting"], json!(true));
        assert!(parsed.chat_players_only());
        assert_eq!(parsed.mayhem(), 2);

        let mut partial = valid_rules();
        for key in [
            "maxPower",
            "fixedPowerLevel",
            "betting",
            "suddenDeath",
            "killcam",
        ] {
            partial.as_object_mut().unwrap().remove(key);
        }
        partial["hiddenAim"] = Value::Null;
        let parsed = rules_to_value(&parse_rules(&partial).expect("omissions accepted"));
        assert_eq!(parsed["maxPower"], json!(100));
        assert_eq!(parsed["fixedPowerLevel"], json!(55));
        assert_eq!(parsed["betting"], json!(true));
        assert_eq!(parsed["suddenDeath"], json!(true));
        assert_eq!(parsed["killcam"], json!("auto"));
        assert_eq!(parsed["hiddenAim"], json!(false));
        // Every rule of the contract is there, and nothing else: what a client adds on its own goes no further.
        let mut extra = valid_rules();
        extra["party"] = json!(true);
        let parsed = rules_to_value(&parse_rules(&extra).unwrap());
        assert_eq!(
            parsed.as_object().unwrap().len(),
            contract()["rules"].as_object().unwrap().len()
        );
        assert!(parsed.get("party").is_none());
    }

    #[test]
    fn rules_that_are_not_a_record_are_refused() {
        for invalid in [json!(null), json!([]), json!("rules"), json!(5)] {
            assert!(parse_rules(&invalid).is_none(), "accepted {invalid}");
        }
        assert_eq!(parse_rules(&json!({})).unwrap(), *DEFAULT_RULES);
    }

    #[test]
    fn sudden_death_defaults_on_and_takes_only_a_boolean() {
        let parsed = parse_rules(&valid_rules()).expect("rules without suddenDeath accepted");
        assert_eq!(rules_to_value(&parsed)["suddenDeath"], json!(true));
        let mut rules = valid_rules();
        rules["suddenDeath"] = json!(false);
        let parsed = parse_rules(&rules).expect("suddenDeath false accepted");
        assert_eq!(rules_to_value(&parsed)["suddenDeath"], json!(false));
        for invalid in [json!("true"), json!(1), json!([])] {
            let mut rules = valid_rules();
            rules["suddenDeath"] = invalid;
            assert!(
                parse_rules(&rules).is_none(),
                "accepted invalid suddenDeath"
            );
        }
    }

    #[test]
    fn killcam_rules_preserve_choices_and_default_to_auto() {
        for choice in ["auto", "off", "every", "round"] {
            let mut rules = valid_rules();
            rules["killcam"] = json!(choice);
            let parsed = parse_rules(&rules).expect("killcam choice accepted");
            assert_eq!(rules_to_value(&parsed)["killcam"], json!(choice));
        }
        assert_eq!(
            rules_to_value(&parse_rules(&valid_rules()).unwrap())["killcam"],
            json!("auto")
        );
        for invalid in [json!(true), json!(1), json!("always"), json!([])] {
            let mut rules = valid_rules();
            rules["killcam"] = invalid;
            assert!(parse_rules(&rules).is_none());
        }
    }

    #[test]
    fn edge_rules_preserve_choices() {
        for choice in ["void", "wall", "loop"] {
            let mut rules = valid_rules();
            rules["edges"] = json!(choice);
            let parsed = parse_rules(&rules).expect("edge choice accepted");
            assert_eq!(rules_to_value(&parsed)["edges"], json!(choice));
        }
        // The yes/no `bounce` of before the loop is no longer read: a client that old is turned away by its protocol version.
        let mut rules = valid_rules();
        rules.as_object_mut().unwrap().remove("edges");
        rules["bounce"] = json!(true);
        assert_eq!(
            rules_to_value(&parse_rules(&rules).unwrap())["edges"],
            json!("void")
        );
        for invalid in [json!(true), json!(1), json!("ring"), json!([])] {
            let mut rules = valid_rules();
            rules["edges"] = invalid;
            assert!(parse_rules(&rules).is_none());
        }
    }

    #[test]
    fn anomalies_default_to_none_and_take_a_list_of_known_ones() {
        let parsed = parse_rules(&valid_rules()).expect("complete rules accepted");
        assert_eq!(rules_to_value(&parsed)["anomalies"], json!([]));

        let mut rules = valid_rules();
        rules["anomalies"] = json!(["fusion", "trickShots"]);
        let parsed = parse_rules(&rules).expect("known anomalies accepted");
        // They leave the relay in the client's order, whatever order they came in.
        assert_eq!(
            rules_to_value(&parsed)["anomalies"],
            json!(["trickShots", "fusion"])
        );

        rules["anomalies"] = json!(["whiteHole", "unstable"]);
        let parsed = parse_rules(&rules).expect("new anomalies accepted");
        assert_eq!(
            rules_to_value(&parsed)["anomalies"],
            json!(["whiteHole", "unstable"])
        );

        rules["anomalies"] = json!([]);
        assert_eq!(
            rules_to_value(&parse_rules(&rules).expect("none accepted"))["anomalies"],
            json!([])
        );

        for invalid in [
            json!("pinball"),
            json!(["pinball", "pinball"]),
            json!(["gravityStrike"]),
            json!([1]),
        ] {
            rules["anomalies"] = invalid;
            assert!(parse_rules(&rules).is_none());
        }
    }

    #[test]
    fn power_up_rules_default_off_and_take_a_list_of_known_kinds() {
        let parsed = parse_rules(&valid_rules()).expect("complete rules accepted");
        let rules = rules_to_value(&parsed);
        assert_eq!(rules["powerUps"], json!(true));
        assert_eq!(rules["powerUpAmount"], json!(3));
        assert_eq!(rules["powerUpKinds"], json!(["teleport", "shield"]));

        let mut legacy = valid_rules();
        for key in ["powerUps", "powerUpKinds", "powerUpAmount"] {
            legacy.as_object_mut().unwrap().remove(key);
        }
        let parsed = rules_to_value(&parse_rules(&legacy).expect("omissions accepted"));
        assert_eq!(parsed["powerUps"], json!(false));
        assert_eq!(parsed["powerUpKinds"], json!(POWER_UP_KINDS));
        assert_eq!(parsed["powerUpAmount"], json!(2));

        for (key, value) in [
            ("powerUps", json!("yes")),
            ("powerUpKinds", json!([])),
            ("powerUpKinds", json!("shield")),
            ("powerUpKinds", json!(["shield", "shield"])),
            ("powerUpKinds", json!(["laser"])),
            ("powerUpAmount", json!(0)),
            ("powerUpAmount", json!(5)),
            ("mayhem", json!(4)),
            ("mayhem", json!("wild")),
        ] {
            let mut rules = valid_rules();
            rules[key] = value;
            assert!(
                parse_rules(&rules).is_none(),
                "accepted invalid {key}: {rules}"
            );
        }
    }

    #[test]
    fn the_operators_rules_are_read_whole_or_refused() {
        let rules = parse_extra_rules(
            "mine:drag=choice:none|light|heavy, mine:fog=flag,mine:tags=set:a|b|c,pro:level=choice:-1|2|30",
        )
        .expect("well formed");
        assert_eq!(rules.len(), 4);
        assert_eq!(rules[0].id, "mine:drag");
        assert_eq!(
            rules[0].shape,
            ExtraRuleShape::Choice(vec![json!("none"), json!("light"), json!("heavy")])
        );
        assert_eq!(rules[1].shape, ExtraRuleShape::Flag);
        assert_eq!(
            rules[2].shape,
            ExtraRuleShape::Set(vec!["a".into(), "b".into(), "c".into()])
        );
        assert_eq!(
            rules[3].shape,
            ExtraRuleShape::Choice(vec![json!(-1), json!(2), json!(30)])
        );
        assert!(parse_extra_rules("").expect("none").is_empty());
        for bad in [
            "mine:fog",
            "fog=flag",
            "Mine:fog=flag",
            "mine:fog=switch",
            "mine:fog=flag:on",
            "mine:drag=choice:",
            "mine:drag=choice:a|a",
            "mine:drag=choice:a|1",
            "mine:drag=choice:007|8",
            "mine:drag=choice:Light|heavy",
            "mine:tags=set:1|2",
            "mine:tags=set:a--b",
            "mine:fog=flag,mine:fog=flag",
        ] {
            assert!(parse_extra_rules(bad).is_err(), "should refuse: {bad}");
        }
    }

    #[test]
    fn a_rooms_rules_carry_only_the_rules_the_operator_named_at_legal_values() {
        allow_test_power_ups();
        let with = |extra: Value| parse_rules(&json!({ "extra": extra }));
        let kept = with(json!({ "mine:tags": ["c", "a"], "mine:fog": false, "pro:level": 2, "mine:drag": "light" }))
            .expect("legal");
        // In the operator's order, a set in the options' order.
        assert_eq!(
            kept.to_value()["extra"],
            json!({ "mine:drag": "light", "mine:fog": false, "mine:tags": ["a", "c"], "pro:level": 2 })
        );
        assert_eq!(kept.extra().map(|extra| extra.len()), Some(4));
        // No rules of extensions, and an empty list, are the same: none.
        assert!(parse_rules(&json!({})).unwrap().extra().is_none());
        assert!(with(json!({})).unwrap().extra().is_none());
        assert!(parse_rules(&json!({ "extra": null }))
            .unwrap()
            .extra()
            .is_none());
        for bad in [
            json!(true),
            json!([]),
            json!({ "made:up": true }),
            json!({ "mine:fog": 1 }),
            json!({ "mine:drag": "heavy ", "mine:fog": true }),
            json!({ "mine:drag": 1 }),
            json!({ "mine:tags": ["a", "a"] }),
            json!({ "mine:tags": ["a", 7] }),
            json!({ "mine:tags": "a" }),
            json!({ "pro:level": 1.5 }),
            json!({ "pro:level": "2" }),
        ] {
            assert!(with(bad.clone()).is_none(), "should refuse: {bad}");
        }
        // A whole number written with a fraction part of zero is the number.
        assert_eq!(
            with(json!({ "pro:level": 3.0 })).unwrap().to_value()["extra"],
            json!({ "pro:level": 3 })
        );
    }

    #[test]
    fn a_table_keeps_only_the_rules_every_client_has() {
        allow_test_power_ups();
        let rules =
            parse_rules(&json!({ "extra": { "mine:drag": "heavy", "mine:fog": true } })).unwrap();
        assert_eq!(
            rules_for_table_with_rules(&rules, &[], &[], &["mine:drag", "mine:fog"])["extra"],
            json!({ "mine:drag": "heavy", "mine:fog": true })
        );
        assert_eq!(
            rules_for_table_with_rules(&rules, &[], &[], &["mine:fog"])["extra"],
            json!({ "mine:fog": true })
        );
        assert!(rules_for_table_with_rules(&rules, &[], &[], &[])
            .get("extra")
            .is_none());
        // The rest of the rules are those of `rules_for_table`.
        assert_eq!(
            rules_for_table_with_rules(&rules, &[], &[], &[])["rounds"],
            rules_for_table(&rules, &[], &[])["rounds"]
        );
    }

    #[test]
    fn extra_bonuses_are_the_operators_names_and_none_of_the_games_own() {
        assert_eq!(
            parse_extra_bonuses("mine:far-hit, mine:far-hit,bounty,Bad:Name,:x,x:,a:b:c,pro:ace"),
            vec!["mine:far-hit".to_string(), "pro:ace".to_string()]
        );
        assert!(parse_extra_bonuses("").is_empty());
        allow_test_power_ups();
        assert_eq!(extra_bonuses(), vec!["mine:far-hit", "pro:ace"]);
    }

    #[test]
    fn extra_power_ups_are_the_operators_names_and_nothing_a_client_can_add() {
        assert_eq!(
            parse_extra_power_ups(
                "mine:ghost, mine:ghost,preview,Bad:Name,:x,x:,a:b:c,two--dashes:x,pro:armour"
            ),
            vec!["mine:ghost".to_string(), "pro:armour".to_string()]
        );
        assert!(parse_extra_power_ups("").is_empty());

        let mut rules = valid_rules();
        rules["powerUpKinds"] = json!(["teleport", "mine:ghost"]);
        allow_test_power_ups();
        assert_eq!(known_power_ups().last(), Some(&"pro:armour"));
        let kept = rules_to_value(&parse_rules(&rules).expect("a named power-up is accepted"));
        assert_eq!(kept["powerUpKinds"], json!(["teleport", "mine:ghost"]));
        // The order is the game's, then the operator's, whichever way the client wrote it.
        rules["powerUpKinds"] = json!(["mine:ghost", "shield"]);
        let kept = rules_to_value(&parse_rules(&rules).expect("accepted"));
        assert_eq!(kept["powerUpKinds"], json!(["shield", "mine:ghost"]));
        // A name nobody gave the relay is still refused, and a default room lays only the game's own.
        rules["powerUpKinds"] = json!(["other:thing"]);
        assert!(parse_rules(&rules).is_none());
        assert_eq!(
            rules_to_value(&parse_rules(&json!({})).unwrap())["powerUpKinds"],
            json!(POWER_UP_KINDS)
        );
    }

    #[test]
    fn rules_for_a_table_keep_the_games_own_and_what_everybody_has() {
        allow_test_power_ups();
        let mut rules = valid_rules();
        rules["powerUpKinds"] = json!(["teleport", "mine:ghost", "pro:armour"]);
        let rules = parse_rules(&rules).unwrap();
        assert_eq!(
            rules_for_table(&rules, &["mine:ghost", "pro:armour"], &[])["powerUpKinds"],
            json!(["teleport", "mine:ghost", "pro:armour"])
        );
        assert_eq!(
            rules_for_table(&rules, &["pro:armour"], &[])["powerUpKinds"],
            json!(["teleport", "pro:armour"])
        );
        let table = rules_for_table(&rules, &[], &[]);
        assert_eq!(table["powerUpKinds"], json!(["teleport"]));
        assert_eq!(table["powerUps"], json!(true));

        // Nothing left: the power-ups are off and the kinds stand as the standard rules have them.
        let mut only = valid_rules();
        only["powerUpKinds"] = json!(["mine:ghost"]);
        let table = rules_for_table(&parse_rules(&only).unwrap(), &[], &[]);
        assert_eq!(table["powerUps"], json!(false));
        assert_eq!(table["powerUpKinds"], json!(POWER_UP_KINDS));
    }

    #[test]
    fn whole_numbers_are_whole_however_they_were_written() {
        let mut rules = valid_rules();
        rules["rounds"] = json!(7.0);
        rules["shotTime"] = json!(30.0);
        let parsed = rules_to_value(&parse_rules(&rules).expect("7.0 is 7"));
        assert_eq!(parsed["rounds"], json!(7));
        assert_eq!(parsed["shotTime"], json!(30));
        rules["rounds"] = json!(7.5);
        assert!(parse_rules(&rules).is_none());
    }

    #[test]
    fn skip_round_inputs_are_accepted_and_a_vote_needs_an_answer() {
        assert!(is_input_message(&json!({"kind":"skipRound"})));
        assert!(is_input_message(&json!({"kind":"skipVote","yes":true})));
        assert!(is_input_message(&json!({"kind":"skipVote","yes":false})));
        for invalid in [
            json!({"kind":"skipVote"}),
            json!({"kind":"skipVote","yes":1}),
        ] {
            assert!(!is_input_message(&invalid), "accepted input: {invalid}");
        }
    }

    #[test]
    fn power_up_inputs_are_accepted_and_spots_stay_in_range() {
        assert!(is_input_message(&json!({"kind":"power"})));
        assert!(is_input_message(&json!({"kind":"cancel"})));
        assert!(is_input_message(&json!({"kind":"spot","index":0})));
        assert!(is_input_message(&json!({"kind":"spot","index":7})));
        for invalid in [
            json!({"kind":"spot"}),
            json!({"kind":"spot","index":-1}),
            json!({"kind":"spot","index":8}),
            json!({"kind":"spot","index":1.5}),
            json!({"kind":"spot","index":"1"}),
        ] {
            assert!(!is_input_message(&invalid), "accepted input: {invalid}");
        }
    }

    #[test]
    fn rules_reject_out_of_range_values_and_invalid_booleans() {
        for (key, value) in [
            ("rounds", json!(100)),
            ("rounds", json!(-1)),
            ("maxPlanets", json!(0)),
            ("maxPlanets", json!(9)),
            ("shotTime", json!(4)),
            ("shotTime", json!(121)),
            ("maxPower", json!(95)),
            ("fixedPowerLevel", json!(56)),
            ("neighborGrace", json!(3)),
            ("fadingTrails", json!(3)),
        ] {
            let mut rules = valid_rules();
            rules[key] = value;
            assert!(
                parse_rules(&rules).is_none(),
                "accepted invalid {key}: {rules}"
            );
        }
        // A range is for the rules that say so: the rest take what is listed.
        for (key, value) in [("rounds", json!(2)), ("shotTime", json!(15))] {
            let mut rules = valid_rules();
            rules[key] = value;
            assert!(parse_rules(&rules).is_some(), "refused {key}: {rules}");
        }
        for key in [
            "invisiblePlanets",
            "fixedPower",
            "styleBonuses",
            "simultaneousShots",
            "hiddenAim",
            "betting",
            "chatPlayersOnly",
        ] {
            let mut rules = valid_rules();
            rules[key] = json!("true");
            assert!(
                parse_rules(&rules).is_none(),
                "accepted invalid boolean {key}"
            );
        }
    }

    #[test]
    fn chat_is_cleaned_cut_and_censored() {
        assert_eq!(
            clean_chat(Some(&json!("  hello\u{7}\u{202e} there  "))),
            Some("hello there".into())
        );
        assert_eq!(clean_chat(Some(&json!("   "))), None);
        assert_eq!(clean_chat(Some(&json!(5))), None);
        assert_eq!(clean_chat(None), None);
        let long = "a".repeat(500);
        assert_eq!(
            clean_chat(Some(&json!(long))).unwrap().len(),
            MAX_CHAT_LENGTH
        );
        let rude = clean_chat(Some(&json!("you are a shit player, fuck off"))).unwrap();
        assert!(!rude.contains("shit") && !rude.contains("fuck"), "{rude}");
        assert!(rude.contains("player") && rude.contains('*'));
        // The simple evasions are caught like they are in names.
        assert!(!clean_chat(Some(&json!("sh1t"))).unwrap().contains("sh1t"));
        assert_eq!(
            clean_chat(Some(&json!("good game, well played"))).unwrap(),
            "good game, well played"
        );
    }

    #[test]
    fn room_look_takes_defaults_and_refuses_unknown_choices() {
        assert_eq!(
            parse_room_look(&json!({})),
            Some(RoomLook {
                visibility: Visibility::Public,
                symbol: RoomSymbol::Planet,
                color: RoomColor::Coral,
            })
        );
        let custom = parse_room_look(&json!({
            "visibility":"private","symbol":"blackhole","color":"#6fe3c8"
        }))
        .expect("a complete look is accepted");
        assert!(custom.is_private());
        assert_eq!(custom.symbol, RoomSymbol::Blackhole);
        assert_eq!(custom.color, RoomColor::Mint);
        for invalid in [
            json!({"visibility": "secret"}),
            json!({"symbol": "<svg onload=alert(1)>"}),
            json!({"symbol": 3}),
            json!({"color": "#000000"}),
        ] {
            assert!(parse_room_look(&invalid).is_none(), "accepted {invalid}");
        }
    }

    #[test]
    fn player_symbols_default_and_refuse_room_symbols_and_junk() {
        assert_eq!(parse_avatar(None), Some(Avatar::Rocket));
        assert_eq!(parse_avatar(Some(&json!("gem"))), Some(Avatar::Gem));
        assert!(parse_avatar(Some(&json!("planet"))).is_none());
        assert!(parse_avatar(Some(&json!(3))).is_none());
    }

    #[test]
    fn shared_contract_names_the_protocol_version_the_relay_speaks() {
        let contract: Value =
            serde_json::from_str(include_str!("../protocol-contract.json")).unwrap();
        assert_eq!(contract["protocolVersion"], PROTOCOL_VERSION);
    }

    #[test]
    fn shared_avatar_contract_matches_relay_choices() {
        let contract: Value =
            serde_json::from_str(include_str!("../protocol-contract.json")).unwrap();
        assert_eq!(contract["avatar"]["options"], json!(Avatar::NAMES));
        assert_eq!(contract["avatar"]["default"], Avatar::default().as_str());
        assert_eq!(contract["emblem"]["options"], json!(Emblem::NAMES));
        assert_eq!(contract["emblem"]["default"], Emblem::default().as_str());
    }

    #[test]
    fn cpu_levels_are_the_offline_ones_and_the_contract_shares_them() {
        let contract: Value =
            serde_json::from_str(include_str!("../protocol-contract.json")).unwrap();
        assert_eq!(contract["cpu"]["levels"], json!(CpuLevel::NAMES));
        assert_eq!(
            parse_cpu_level(Some(&json!("hawking"))),
            Some(CpuLevel::Hawking)
        );
        assert!(parse_cpu_level(None).is_none());
        assert!(parse_cpu_level(Some(&json!("einstein"))).is_none());
        assert!(parse_cpu_level(Some(&json!(2))).is_none());
    }

    #[test]
    fn extra_cpu_levels_are_the_operators_names_and_nothing_a_client_can_add() {
        assert_eq!(
            parse_extra_cpu_levels(
                "mine:careful, mine:careful,easy,Bad:Name,:x,x:,a:b:c,pro:daredevil"
            ),
            vec!["mine:careful".to_string(), "pro:daredevil".to_string()]
        );
        assert!(parse_extra_cpu_levels("").is_empty());
        allow_test_power_ups();
        assert_eq!(
            parse_cpu_level(Some(&json!("mine:careful"))),
            Some(CpuLevel::Extra("mine:careful"))
        );
        assert!(parse_cpu_level(Some(&json!("mine:unknown"))).is_none());
        assert_eq!(CpuLevel::Extra("mine:careful").name(), "Careful");
        assert_eq!(
            CpuLevel::Extra("mine:careful-pilot").name(),
            "Careful pilot"
        );
        assert_eq!(
            CpuLevel::Extra("mine:careful").nearest_builtin(),
            CpuLevel::Medium
        );
        // A report of a game played offline with a level this relay never named still counts, as the nearest built-in.
        assert_eq!(
            CpuLevel::parse_or_nearest("mine:unknown"),
            Some(CpuLevel::Medium)
        );
        assert_eq!(CpuLevel::parse_or_nearest("nonsense"), None);
    }

    #[test]
    fn shared_room_contract_matches_relay_choices() {
        let contract: Value =
            serde_json::from_str(include_str!("../protocol-contract.json")).unwrap();
        let room = &contract["room"];
        assert_eq!(room["options"]["visibility"], json!(Visibility::NAMES));
        assert_eq!(room["options"]["symbol"], json!(RoomSymbol::NAMES));
        assert_eq!(room["options"]["color"], json!(RoomColor::NAMES));
        assert_eq!(room["defaults"]["visibility"], "public");
        assert_eq!(room["defaults"]["symbol"], "planet");
        assert_eq!(room["defaults"]["color"], RoomColor::NAMES[0]);
    }

    #[test]
    fn a_day_key_is_a_shape_and_a_date_that_exists() {
        assert!(is_date_key(&json!("2026-10-19")));
        assert!(is_date_key(&json!("2024-02-29")));
        for invalid in [
            json!("2026-2-19"),
            json!("26-10-19"),
            json!("2026/10/19"),
            json!("2026-13-01"),
            json!("2026-00-10"),
            json!("2026-10-00"),
            json!("2026-10-32"),
            json!("2026-04-31"),
            json!("2023-02-29"),
            json!("0999-01-01"),
            json!(20261019),
            json!(null),
        ] {
            assert!(!is_date_key(&invalid), "accepted day: {invalid}");
        }
    }

    #[test]
    fn a_daily_run_needs_a_real_day_a_clean_name_and_a_sane_score() {
        let run = parse_daily_submit(&json!({"day":"2026-10-19","name":" Ada ","score":4200}))
            .expect("a complete run is accepted");
        assert_eq!(
            run,
            DailyScore {
                day: "2026-10-19".into(),
                name: "Ada".into(),
                score: 4200,
                shot: None,
            }
        );
        assert_eq!(
            parse_daily_submit(&json!({"day":"2026-10-19","name":"Ada","score":0}))
                .unwrap()
                .score,
            0
        );
        assert_eq!(
            parse_daily_submit(&json!({"day":"2026-10-19","name":"Ada","score":MAX_DAILY_SCORE}))
                .unwrap()
                .score,
            MAX_DAILY_SCORE
        );
        assert_eq!(
            parse_daily_day(&json!({"day":"2026-10-19","name":"Ada","score":1})).as_deref(),
            Some("2026-10-19")
        );

        for invalid in [
            // no day, an impossible day
            json!({"name":"Ada","score":10}),
            json!({"day":"today","name":"Ada","score":10}),
            // no name, a name that is only control characters
            json!({"day":"2026-10-19","score":10}),
            json!({"day":"2026-10-19","name":"  ","score":10}),
            json!({"day":"2026-10-19","name":"\u{200b}","score":10}),
            // no score, a fraction, a negative one, one past the cap, one that is not a number
            json!({"day":"2026-10-19","name":"Ada"}),
            json!({"day":"2026-10-19","name":"Ada","score":1.5}),
            json!({"day":"2026-10-19","name":"Ada","score":-1}),
            json!({"day":"2026-10-19","name":"Ada","score":MAX_DAILY_SCORE + 1}),
            json!({"day":"2026-10-19","name":"Ada","score":"4200"}),
        ] {
            assert!(
                parse_daily_submit(&invalid).is_none(),
                "accepted run: {invalid}"
            );
        }
        assert!(parse_daily_submit(&json!([])).is_none());
    }

    #[test]
    fn a_submitted_name_is_cut_to_the_player_name_length() {
        let long = "x".repeat(MAX_NAME_LENGTH + 20);
        let run = parse_daily_submit(&json!({"day":"2026-10-19","name":long,"score":1})).unwrap();
        assert_eq!(run.name.chars().count(), MAX_NAME_LENGTH);
    }

    #[test]
    fn german_words_with_bra_in_them_are_not_profanity() {
        for fine in [
            "brauchen",
            "braucht",
            "bräuchte",
            "Brause",
            "Braut",
            "Braunschweig",
            "Brav",
            "Bräu",
        ] {
            assert!(is_acceptable_name(fine), "refused {fine}");
        }
        assert_eq!(
            clean_chat(Some(&json!("Wir brauchen mehr Bräu, möchte ich"))),
            Some("Wir brauchen mehr Bräu, möchte ich".into())
        );
        // Only the stars come from the filter: the typed umlauts stay, and real profanity still goes.
        assert_eq!(
            clean_chat(Some(&json!("möchte shit"))),
            Some("möchte s***".into())
        );
    }

    #[test]
    fn german_profanity_is_refused_and_ordinary_german_is_not() {
        for rude in [
            "Arschloch",
            "Scheiße",
            "Scheisse",
            "Fotze",
            "Hurensohn",
            "Hure",
            "Nutte",
            "Wichser",
            "Schlampe",
            "Bimbo",
            "Schwuchtel",
            "Pimmel",
            "Titten",
            "ficken",
            "Spasti",
            "Kacke",
            "Arsch",
            "du Wichser",
            "Fotze99",
        ] {
            assert!(!is_acceptable_name(rude), "accepted {rude}");
            assert_ne!(
                clean_chat(Some(&json!(rude))).unwrap(),
                rude,
                "let {rude} through"
            );
        }
        for fine in [
            "Marsch",
            "Barsch",
            "Fick",
            "Mose",
            "Vögeln",
            "Möse",
            "Nackt",
            "Muschi",
            "Popel",
            "Churer",
            "Pickel",
            "Titan",
            "Wichtig",
            "Wicht",
            "Kachel",
            "Fotograf",
            "Fotos",
            "Hurrikan",
            "Hubert",
            "Scheibe",
            "Scheinwerfer",
            "Schlange",
            "Schwan",
            "Spaß",
            "Spaten",
            "Negev",
            "Kanal",
            "Analyse",
            "Analphabet",
            "Banane",
            "Kanzler",
            "Klassenarbeit",
            "Hans",
            "Kacheln",
            "Schwarzenegger",
            "Tschure",
            "Knutte",
            "Spastik",
        ] {
            assert!(is_acceptable_name(fine), "refused {fine}");
        }
    }

    #[test]
    fn a_board_name_is_refused_when_it_is_profane() {
        // The gate is the words themselves: a profane name is a well-formed run, and only the
        // board refuses it. Ordinary names — the game's own CPU names among them — pass.
        for profane in [
            "fuck", "shit", "bitch", "asshole", "cunt", "nigger", "faggot", "f4ck", "sh1t",
            "a55hole",
        ] {
            assert!(!is_acceptable_name(profane), "accepted {profane}");
        }
        // Three or more x's is the adult-content marker, not a name; a pair of them is fine.
        assert!(!is_acceptable_name("xxx"));
        assert!(!is_acceptable_name("Xxxxx"));
        assert!(is_acceptable_name("xx"));
        for fine in [
            "Ada",
            "Grace",
            "Alan",
            "Kepler",
            "Newton",
            "Einstein",
            "Hawking",
            "Scunthorpe",
            "Assassin",
            "Michelle",
            "Precision",
            "Admiral",
            "Navigator",
        ] {
            assert!(is_acceptable_name(fine), "refused {fine}");
        }

        let run = parse_daily_submit(&json!({"day":"2026-10-19","name":"fuck","score":1}))
            .expect("the shape is fine");
        assert_eq!(run.name, "fuck");
        assert!(!is_acceptable_name(&run.name));
    }

    #[test]
    fn a_daily_shot_is_bounded_and_a_bad_one_takes_the_run_with_it() {
        let run = |shot: Value| json!({"day":"2026-10-19","name":"Ada","score":10,"shot":shot});
        let good = json!({"points":800,"sector":4,"down":[1,2],"attempt":2,"left":1,"angle":12.5,"power":61.25,"trail":[1.5,2,3,4.5]});
        let parsed = parse_daily_submit(&run(good.clone()))
            .unwrap()
            .shot
            .unwrap();
        assert_eq!(parsed.sector, 4);
        assert_eq!(parsed.down, [1, 2]);
        assert_eq!(parsed.trail, [1.5, 2.0, 3.0, 4.5]);
        let mut damaged = good.clone();
        damaged["terrain"] = json!([0, 1, 5]);
        assert_eq!(
            parse_daily_submit(&run(damaged))
                .unwrap()
                .shot
                .unwrap()
                .terrain,
            [0, 1, 5]
        );
        // Whole numbers come through the wire as integers.
        let whole = json!({"points":800,"sector":0,"down":[],"attempt":1,"left":0,"angle":90,"power":100,"trail":[1,2,3,4]});
        assert_eq!(
            parse_daily_submit(&run(whole)).unwrap().shot.unwrap().angle,
            90.0
        );
        // A run without one is a run; so is a null.
        assert!(parse_daily_submit(&run(Value::Null))
            .unwrap()
            .shot
            .is_none());

        let long: Vec<f64> = vec![1.0; MAX_SHOT_TRAIL * 2 + 2];
        for (field, bad) in [
            ("points", json!(0)),
            ("points", json!(MAX_DAILY_SCORE + 1)),
            ("points", json!(1.5)),
            ("sector", json!(DAILY_SECTORS)),
            ("sector", json!(-1)),
            ("down", json!([0])),
            ("down", json!("1")),
            ("attempt", json!(0)),
            ("left", json!(-1)),
            ("angle", json!("up")),
            ("power", json!(101)),
            ("trail", json!([1, 2])),
            ("trail", json!([1, 2, 3])),
            ("trail", json!([1, 2, 3, 1e9])),
            ("trail", json!(long)),
            ("terrain", json!([-1])),
            ("terrain", json!([33])),
            ("terrain", json!([0.5])),
            ("terrain", json!([0, 0, 0, 0, 0, 0, 0, 0])),
            ("terrain", json!("broken")),
        ] {
            let mut shot = good.clone();
            shot[field] = bad;
            assert!(parse_daily_submit(&run(shot.clone())).is_none(), "{shot}");
        }
        assert!(parse_daily_submit(&run(json!("shot"))).is_none());
    }

    #[test]
    fn shared_daily_contract_matches_relay_limits() {
        let contract: Value =
            serde_json::from_str(include_str!("../protocol-contract.json")).unwrap();
        let daily = &contract["daily"];
        assert_eq!(daily["boardSize"], crate::leaderboard::BOARD_SIZE);
        assert_eq!(daily["maxScore"], MAX_DAILY_SCORE);
        assert_eq!(daily["nameLength"], MAX_NAME_LENGTH);
        assert_eq!(daily["keepDays"], crate::leaderboard::DEFAULT_KEEP_DAYS);
        assert_eq!(daily["sectors"], DAILY_SECTORS);
        assert_eq!(daily["shotTrail"], MAX_SHOT_TRAIL);
    }
}

/// Proofs for `cargo kani`: every string of ten bytes.
#[cfg(kani)]
mod proofs {
    use super::*;

    #[kani::proof]
    #[kani::unwind(11)]
    fn a_date_key_never_panics_and_names_a_day_that_exists() {
        let bytes: [u8; 10] = kani::any();
        let Ok(text) = std::str::from_utf8(&bytes) else {
            return;
        };
        if is_date_key(&Value::String(text.to_owned())) {
            let month: u32 = text[5..7].parse().unwrap();
            let day: u32 = text[8..10].parse().unwrap();
            assert!((1..=12).contains(&month) && (1..=31).contains(&day));
        }
    }

    #[kani::proof]
    fn a_month_has_28_to_31_days_and_february_29_only_in_a_leap_year() {
        let year: i32 = kani::any();
        let month: u32 = kani::any_where(|month| (1..=12).contains(month));
        let days = days_in_month(year, month);
        assert!((28..=31).contains(&days));
        let leap =
            year.rem_euclid(4) == 0 && (year.rem_euclid(100) != 0 || year.rem_euclid(400) == 0);
        assert_eq!(days == 29, month == 2 && leap);
    }
}
