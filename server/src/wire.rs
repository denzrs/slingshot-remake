//! The closed sets of names that cross the wire: a room's mode, symbol and colour, a player's
//! symbol, a CPU's level. Each is an enum with its wire spelling in one place; the client offers
//! exactly these (see `protocol-contract.json`).

/// A name from a closed set, as it is spelled on the wire.
pub trait Wire: Sized + Copy {
    fn parse(name: &str) -> Option<Self>;
}

macro_rules! wire_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $wire:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub enum $name {
            $($variant),+
        }

        impl $name {
            /// Every choice's wire spelling, in the order the client lists them.
            #[allow(dead_code)]
            pub const NAMES: &'static [&'static str] = &[$($wire),+];

            /// Every choice, in the same order as `NAMES`.
            #[allow(dead_code)]
            pub const ALL: &'static [$name] = &[$($name::$variant),+];

            pub fn as_str(self) -> &'static str {
                match self {
                    $($name::$variant => $wire),+
                }
            }
        }

        impl Wire for $name {
            fn parse(name: &str) -> Option<Self> {
                match name {
                    $($wire => Some($name::$variant),)+
                    _ => None,
                }
            }
        }
    };
}

/// A name from a set the game closes, and an extension may add to: `wire_enum!` with one more choice, `Extra`, for a name the relay's
/// operator listed (`crate::cosmetics`). `NAMES` and `ALL` stay the game's own, which is what `protocol-contract.json` records.
macro_rules! extensible_wire_enum {
    ($(#[$meta:meta])* $name:ident [$kind:ident] { $($variant:ident = $wire:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub enum $name {
            $($variant),+,
            /// A name of an extension (`extension:name`).
            Extra(&'static str),
        }

        impl $name {
            /// The game's own choices' wire spelling, in the order the client lists them.
            #[allow(dead_code)]
            pub const NAMES: &'static [&'static str] = &[$($wire),+];

            /// The game's own choices, in the same order as `NAMES`.
            #[allow(dead_code)]
            pub const ALL: &'static [$name] = &[$($name::$variant),+];

            pub fn as_str(self) -> &'static str {
                match self {
                    $($name::$variant => $wire,)+
                    $name::Extra(name) => name,
                }
            }

            /// The kind of cosmetic this is, and the name when it is an extension's.
            pub fn extra(self) -> Option<(crate::cosmetics::Kind, &'static str)> {
                match self {
                    $name::Extra(name) => Some((crate::cosmetics::Kind::$kind, name)),
                    _ => None,
                }
            }
        }

        impl Wire for $name {
            fn parse(name: &str) -> Option<Self> {
                match name {
                    $($wire => Some($name::$variant),)+
                    _ => crate::cosmetics::lookup(crate::cosmetics::Kind::$kind, name).map($name::Extra),
                }
            }
        }
    };
}

wire_enum! {
    /// Free-for-all, or two teams.
    RoomMode { Ffa = "ffa", Team = "team" }
}

/// The game a room plays: one of the game's own, or a mode an extension adds, named `extension:name`. An extension's mode is known
/// only when the relay's operator listed it (`EXTRA_GAME_MODES`, see `protocol::extra_game_modes`); nothing else parses.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GameMode {
    Classic,
    Solar,
    Horizon,
    Extension(&'static str),
}

impl GameMode {
    /// The game's own modes' wire spellings, in the order the client lists them.
    #[allow(dead_code)]
    pub const NAMES: &'static [&'static str] = &["classic", "solar", "horizon"];

    pub fn as_str(self) -> &'static str {
        match self {
            GameMode::Classic => "classic",
            GameMode::Solar => "solar",
            GameMode::Horizon => "horizon",
            GameMode::Extension(name) => name,
        }
    }

    /// Whether this is a mode of an extension, which only a client that has it can play.
    pub fn is_extension(self) -> bool {
        matches!(self, GameMode::Extension(_))
    }
}

impl Wire for GameMode {
    fn parse(name: &str) -> Option<Self> {
        match name {
            "classic" => Some(GameMode::Classic),
            "solar" => Some(GameMode::Solar),
            "horizon" => Some(GameMode::Horizon),
            _ => crate::protocol::extra_game_modes()
                .into_iter()
                .find(|known| *known == name)
                .map(GameMode::Extension),
        }
    }
}

wire_enum! {
    /// Public rooms are listed in the lobby; a private room is joined with its code only.
    Visibility { Public = "public", Private = "private" }
}

extensible_wire_enum! {
    /// The symbols a room can wear in the lobby.
    RoomSymbol [RoomSymbol] {
        Planet = "planet", Moon = "moon", Star = "star", Sun = "sun",
        Comet = "comet", Blackhole = "blackhole", Ufo = "ufo", Asteroid = "asteroid",
    }
}

extensible_wire_enum! {
    /// The colours a room can take.
    RoomColor [RoomColor] {
        Coral = "#ff8660", Sand = "#ffd27a", Lime = "#c6e86a", Mint = "#6fe3c8",
        Sky = "#62b6ff", Violet = "#b99cff", Pink = "#ff6f9f", Bone = "#e8e4d8",
        Red = "#ff5a5a", Amber = "#ffa94d", Green = "#4fd98a", Teal = "#36c2d6",
        Royal = "#5b7cff", Magenta = "#e46cff", Copper = "#d4915c", Slate = "#9aa8bd",
    }
}

extensible_wire_enum! {
    /// The symbols a player shows in an online game. Players pick their own; they are not the room's.
    Avatar [Avatar] {
        Rocket = "rocket", Satellite = "satellite", Alien = "alien", Robot = "robot",
        Astronaut = "astronaut", Crosshair = "crosshair", Bolt = "bolt", Gem = "gem",
        Heart = "heart", Ghost = "ghost", Skull = "skull", Cat = "cat",
        Paw = "paw", Leaf = "leaf", Drop = "drop", Clover = "clover",
        Dice = "dice", Note = "note", Eye = "eye", Mushroom = "mushroom",
        Fish = "fish", Gamepad = "gamepad", Pawn = "pawn", Smile = "smile",
    }
}

extensible_wire_enum! {
    /// The emblems a tournament team shows: a set of its own, so a team never looks like one of its players.
    Emblem [Emblem] {
        Shield = "shield", Crown = "crown", Flame = "flame", Chevron = "chevron",
        Trident = "trident", Tower = "tower", Flag = "flag", Mountain = "mountain",
        Wave = "wave", Anchor = "anchor", Sword = "sword", Wing = "wing",
        Hexagon = "hexagon", Claw = "claw", Spade = "spade", Arrow = "arrow",
    }
}

/// The levels a CPU seat in an online room can take: the ones the offline game offers, and the levels of extensions the relay's
/// operator named (`EXTRA_CPU_LEVELS`, `protocol::extra_cpu_level`). The CPUs of a game are played by the host's page, so the relay
/// only keeps the name: a client that does not know it shows the seat's name and plays it as a built-in level.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CpuLevel {
    Easy,
    Medium,
    Hard,
    Hawking,
    Extra(&'static str),
}

impl CpuLevel {
    /// The game's own levels' wire spellings, in the order the client lists them (the operator's extras are not among them).
    #[allow(dead_code)]
    pub const NAMES: &'static [&'static str] = &["easy", "medium", "hard", "hawking"];

    /// The game's own levels, in the same order as `NAMES`.
    #[allow(dead_code)]
    pub const ALL: &'static [CpuLevel] = &[
        CpuLevel::Easy,
        CpuLevel::Medium,
        CpuLevel::Hard,
        CpuLevel::Hawking,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            CpuLevel::Easy => "easy",
            CpuLevel::Medium => "medium",
            CpuLevel::Hard => "hard",
            CpuLevel::Hawking => "hawking",
            CpuLevel::Extra(name) => name,
        }
    }

    /// The name a CPU seat starts with: the offline game's names, and for a level of an extension its own part of the name, capitalised
    /// (`mine:careful-pilot` is "Careful pilot"). The client may show a seat by a better name; this is what a client without the
    /// extension sees.
    pub fn name(self) -> String {
        match self {
            CpuLevel::Easy => "Kepler".to_owned(),
            CpuLevel::Medium => "Newton".to_owned(),
            CpuLevel::Hard => "Einstein".to_owned(),
            CpuLevel::Hawking => "Hawking".to_owned(),
            CpuLevel::Extra(name) => {
                let own = name.split_once(':').map_or(name, |(_, own)| own);
                let spaced = own.replace('-', " ");
                let mut letters = spaced.chars();
                letters
                    .next()
                    .map(|first| first.to_uppercase().chain(letters).collect())
                    .unwrap_or_default()
            }
        }
    }

    /// A level from a report of a finished game: one this relay knows, or one spelled like an extension's that it does not (a game
    /// played offline with a level the operator never named), which counts as the game's nearest level instead of losing the report.
    pub fn parse_or_nearest(name: &str) -> Option<CpuLevel> {
        CpuLevel::parse(name).or_else(|| {
            crate::protocol::power_up_name_is_well_formed(name).then_some(CpuLevel::Medium)
        })
    }

    /// What a seat with this level is played as where a client lacks the level: the game's level it is nearest to. A level of an
    /// extension is Newton's, the middle of the game's own, as the client plays it.
    #[allow(dead_code)]
    pub fn nearest_builtin(self) -> CpuLevel {
        match self {
            CpuLevel::Extra(_) => CpuLevel::Medium,
            built_in => built_in,
        }
    }
}

impl Wire for CpuLevel {
    fn parse(name: &str) -> Option<Self> {
        match name {
            "easy" => Some(CpuLevel::Easy),
            "medium" => Some(CpuLevel::Medium),
            "hard" => Some(CpuLevel::Hard),
            "hawking" => Some(CpuLevel::Hawking),
            other => crate::protocol::extra_cpu_level(other).map(CpuLevel::Extra),
        }
    }
}

#[allow(clippy::derivable_impls)]
impl Default for Visibility {
    fn default() -> Self {
        Visibility::Public
    }
}

#[allow(clippy::derivable_impls)]
impl Default for RoomSymbol {
    fn default() -> Self {
        RoomSymbol::Planet
    }
}

#[allow(clippy::derivable_impls)]
impl Default for RoomColor {
    fn default() -> Self {
        RoomColor::Coral
    }
}

#[allow(clippy::derivable_impls)]
impl Default for Emblem {
    fn default() -> Self {
        Emblem::Shield
    }
}

#[allow(clippy::derivable_impls)]
impl Default for Avatar {
    fn default() -> Self {
        Avatar::Rocket
    }
}
