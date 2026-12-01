//! Kinds of world an extension adds: planet styles and sun kinds, by name (`extension:name`).
//!
//! The relay never draws a world: every client builds it from the game's seed. What the relay decides is which of these names a table may
//! use. The operator names them (`EXTRA_PLANET_STYLES`, `EXTRA_SUN_KINDS`), each client says which it has (`?p=`, `?k=` on its address),
//! and `game_start` carries those every client at the table has (`planetStyles`, `sunKinds`), so all of them lay out the same worlds.
//! Nothing here is a rule of a room: the host chooses none of it.

use std::sync::OnceLock;

/// The two kinds of name, in the order their lists are kept in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    PlanetStyle,
    SunKind,
}

impl Kind {
    pub const ALL: [Kind; 2] = [Kind::PlanetStyle, Kind::SunKind];

    /// The key of a client's list on its address.
    pub fn param(self) -> &'static str {
        match self {
            Kind::PlanetStyle => "p",
            Kind::SunKind => "k",
        }
    }

    /// The key of the list in `game_start`.
    pub fn field(self) -> &'static str {
        match self {
            Kind::PlanetStyle => "planetStyles",
            Kind::SunKind => "sunKinds",
        }
    }

    fn known_cell(self) -> &'static OnceLock<Vec<&'static str>> {
        static PLANET_STYLES: OnceLock<Vec<&'static str>> = OnceLock::new();
        static SUN_KINDS: OnceLock<Vec<&'static str>> = OnceLock::new();
        match self {
            Kind::PlanetStyle => &PLANET_STYLES,
            Kind::SunKind => &SUN_KINDS,
        }
    }
}

/// One list of names for each kind.
pub type Lists = [Vec<&'static str>; 2];

/// The names in a comma separated list that are well formed (`extension:name`), each once. The game's own have no colon, so none of them
/// can be named here.
pub fn parse(list: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in list.split(',').map(str::trim) {
        if crate::protocol::power_up_name_is_well_formed(name)
            && !names.iter().any(|known| known == name)
        {
            names.push(name.to_string());
        }
    }
    names
}

/// Lets tables use these names. Called once when the relay starts, from what the operator named: nothing else can add to the list, so no
/// client can invent one.
pub fn allow(kind: Kind, names: Vec<String>) {
    let leaked: Vec<&'static str> = names
        .into_iter()
        .map(|name| &*Box::leak(name.into_boxed_str()))
        .collect();
    let _ = kind.known_cell().set(leaked);
}

/// The names of a kind this relay knows, in the order the operator named them.
pub fn known(kind: Kind) -> Vec<&'static str> {
    kind.known_cell()
        .get()
        .into_iter()
        .flatten()
        .copied()
        .collect()
}

/// What a client says it has, kept to the names the relay knows.
pub fn claimed(kind: Kind, names: &[String]) -> Vec<&'static str> {
    known(kind)
        .into_iter()
        .filter(|name| names.iter().any(|claim| claim == name))
        .collect()
}

#[cfg(test)]
pub fn allow_for_tests() {
    allow(
        Kind::PlanetStyle,
        vec!["mine:glass".to_string(), "pro:moss".to_string()],
    );
    allow(Kind::SunKind, vec!["mine:violet".to_string()]);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_the_operators_and_nothing_a_client_can_add() {
        assert_eq!(
            parse("mine:glass, mine:glass,rocky,Bad:Name,:x,x:,a:b:c,two--dashes:x,pro:moss"),
            vec!["mine:glass", "pro:moss"]
        );
        assert!(parse("").is_empty());
        allow_for_tests();
        assert_eq!(known(Kind::PlanetStyle), vec!["mine:glass", "pro:moss"]);
        assert_eq!(known(Kind::SunKind), vec!["mine:violet"]);
        let claims = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        assert_eq!(
            claimed(
                Kind::PlanetStyle,
                &claims(&["pro:moss", "made:up", "mine:glass"])
            ),
            vec!["mine:glass", "pro:moss"]
        );
        // A claim for the other kind's name is nothing.
        assert!(claimed(Kind::SunKind, &claims(&["mine:glass"])).is_empty());
    }
}
