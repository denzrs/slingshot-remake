//! The cosmetics an extension adds: avatars, tournament emblems, a room's symbol and colour, and a seat's badge (`extension:name`).
//!
//! The relay knows exactly the names its operator listed (`EXTRA_AVATARS`, `EXTRA_EMBLEMS`, `EXTRA_ROOM_SYMBOLS`,
//! `EXTRA_ROOM_COLORS`, `EXTRA_BADGES`) and refuses any other, so a client cannot invent one. A client says which of them it has in the address of its
//! connection (`?av=`, `?em=`, `?sy=`, `?co=`, `?bd=`) and may use only those. A cosmetic is passed on to everybody at the table as it is: a
//! client that does not have the extension draws a built-in one in its place (a badge it does not draw at all; see `docs/multiplayer.md`), so the relay keeps no
//! "smallest set" for them and nobody is turned away for what somebody else picked.

use std::sync::OnceLock;

/// The things an extension can add to how a player or a room shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Avatar,
    Emblem,
    RoomSymbol,
    RoomColor,
    Badge,
}

impl Kind {
    pub const ALL: [Kind; COUNT] = [
        Kind::Avatar,
        Kind::Emblem,
        Kind::RoomSymbol,
        Kind::RoomColor,
        Kind::Badge,
    ];

    fn index(self) -> usize {
        self as usize
    }

    /// The name a client announces its own under in the address.
    pub fn param(self) -> &'static str {
        match self {
            Kind::Avatar => "av",
            Kind::Emblem => "em",
            Kind::RoomSymbol => "sy",
            Kind::RoomColor => "co",
            Kind::Badge => "bd",
        }
    }

    /// What the operator names them in.
    pub fn env(self) -> &'static str {
        match self {
            Kind::Avatar => "EXTRA_AVATARS",
            Kind::Emblem => "EXTRA_EMBLEMS",
            Kind::RoomSymbol => "EXTRA_ROOM_SYMBOLS",
            Kind::RoomColor => "EXTRA_ROOM_COLORS",
            Kind::Badge => "EXTRA_BADGES",
        }
    }

    /// Said to a client that used one it did not announce.
    pub fn refusal(self) -> &'static str {
        match self {
            Kind::Avatar => "That symbol is not one your game has",
            Kind::Emblem => "That emblem is not one your game has",
            Kind::RoomSymbol => "That room symbol is not one your game has",
            Kind::RoomColor => "That colour is not one your game has",
            Kind::Badge => "That badge is not one your game has",
        }
    }
}

/// How many kinds there are.
pub const COUNT: usize = 5;

/// The most names of one kind: a client announces them in its address.
const MOST: usize = 64;

#[allow(clippy::declare_interior_mutable_const)]
const UNSET: OnceLock<Vec<&'static str>> = OnceLock::new();

/// What the operator listed, by kind: set once when the relay starts, empty otherwise.
static EXTRA: [OnceLock<Vec<&'static str>>; COUNT] = [UNSET; COUNT];

/// Whether a name is one an extension can give a cosmetic: `extension:name`, lower case, digits and hyphens on both sides of the colon.
pub fn well_formed(name: &str) -> bool {
    let part = |part: &str| {
        !part.is_empty()
            && !part.starts_with('-')
            && !part.ends_with('-')
            && !part.contains("--")
            && part
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    name.len() <= 64 && matches!(name.split_once(':'), Some((a, b)) if part(a) && part(b))
}

/// The names in a comma separated list that are well formed, each once (at most `MOST`).
pub fn parse_list(list: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in list.split(',').map(str::trim) {
        if well_formed(name) && !names.iter().any(|known| known == name) && names.len() < MOST {
            names.push(name.to_string());
        }
    }
    names
}

/// Lets rooms and players use these names of a kind, besides the game's own. Called once when the relay starts, from what the
/// operator named: nothing else can add to the list. A second call changes nothing.
pub fn allow(kind: Kind, names: Vec<String>) {
    let leaked: Vec<&'static str> = names
        .into_iter()
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let _ = EXTRA[kind.index()].set(leaked);
}

/// The names of a kind this relay knows, in the order the operator named them.
pub fn extras(kind: Kind) -> &'static [&'static str] {
    EXTRA[kind.index()].get().map_or(&[], Vec::as_slice)
}

/// The listed name equal to `name`, if there is one.
pub fn lookup(kind: Kind, name: &str) -> Option<&'static str> {
    extras(kind).iter().copied().find(|known| *known == name)
}

/// What one client says it has: of each kind, the names of the relay's list it named. A claim is only a claim; it is what a
/// client may use.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Claims([Vec<&'static str>; COUNT]);

impl Claims {
    /// The names a client announced for one kind, held to the relay's list.
    pub fn from_lists(lists: &[Vec<String>; COUNT]) -> Claims {
        let mut claims = Claims::default();
        for kind in Kind::ALL {
            claims.0[kind.index()] = extras(kind)
                .iter()
                .copied()
                .filter(|known| lists[kind.index()].iter().any(|name| name == known))
                .collect();
        }
        claims
    }

    pub fn has(&self, kind: Kind, name: &'static str) -> bool {
        self.0[kind.index()].contains(&name)
    }
}

/// Names the cosmetics of extensions the tests use: whichever test runs first sets them, and they are the same in all.
#[cfg(test)]
pub fn allow_test_cosmetics() {
    allow(Kind::Avatar, vec!["mine:fox".into(), "pro:wolf".into()]);
    allow(Kind::Emblem, vec!["mine:eagle".into(), "pro:lion".into()]);
    allow(Kind::RoomSymbol, vec!["mine:nebula".into()]);
    allow(Kind::RoomColor, vec!["mine:sunset".into()]);
    allow(Kind::Badge, vec!["mine:gold".into(), "pro:silver".into()]);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_list_keeps_the_well_formed_names_each_once() {
        assert_eq!(
            parse_list("mine:fox, mine:fox,rocket,Bad:Name,:x,x:,a:b:c,two--dashes:x,pro:wolf"),
            vec!["mine:fox".to_string(), "pro:wolf".to_string()]
        );
        assert!(parse_list("").is_empty());
        let many: Vec<String> = (0..100).map(|i| format!("mine:n{i}")).collect();
        assert_eq!(parse_list(&many.join(",")).len(), MOST);
    }

    #[test]
    fn a_client_claims_only_what_the_relay_listed() {
        allow_test_cosmetics();
        let named = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        let claims = Claims::from_lists(&[
            named(&["pro:wolf", "made:up", "rocket"]),
            named(&[]),
            named(&["mine:fox"]),
            named(&["mine:sunset"]),
            named(&["pro:silver"]),
        ]);
        assert!(claims.has(Kind::Avatar, "pro:wolf"));
        assert!(!claims.has(Kind::Avatar, "mine:fox"));
        assert!(!claims.has(Kind::RoomSymbol, "mine:fox"));
        assert!(claims.has(Kind::RoomColor, "mine:sunset"));
        assert!(!claims.has(Kind::Emblem, "mine:eagle"));
    }
}
