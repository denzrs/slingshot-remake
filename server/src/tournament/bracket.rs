//! The knockout bracket: who meets whom, and where a match's winner goes next.

use rand::seq::SliceRandom;
use rand::Rng;

/// A team, by its place in the tournament's list of teams.
pub type TeamId = usize;

/// A match, by its level (0 is the first level played) and its place in that level.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct MatchId {
    pub level: usize,
    pub index: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MatchState {
    /// At least one of its teams is not known yet: an earlier match has still to be played.
    Waiting,
    /// Both teams are known and the match can be played.
    Ready,
    /// Its room is open and the game runs.
    Playing,
    /// It has a winner: played, skipped, or a bye.
    Done,
}

#[derive(Clone, Debug)]
pub struct Match {
    pub teams: [Option<TeamId>; 2],
    pub state: MatchState,
    pub winner: Option<TeamId>,
    /// One team had nobody to meet in the first level and went through without playing.
    pub bye: bool,
    /// The points each side ended the game on, in the order of `teams`; none for a match not played out.
    pub score: Option<[i64; 2]>,
}

impl Match {
    fn empty() -> Self {
        Self {
            teams: [None, None],
            state: MatchState::Waiting,
            winner: None,
            bye: false,
            score: None,
        }
    }
}

/// A single-elimination bracket. Its size is the smallest power of two that holds every team; the
/// places left over are byes, at most one per first-level match. They come in pairs side by side, so
/// two byes meet at once in the next level, and the pairs are spread over the halves of the bracket.
#[derive(Clone, Debug)]
pub struct Bracket {
    /// `levels[0]` is the first level played, the last one holds the final alone.
    levels: Vec<Vec<Match>>,
}

/// Where the byes go among `first` first-level matches. Two byes side by side feed one match of
/// the next level, which is ready at once, while a bye alone waits for the winner of a match still
/// to play. So the byes go in pairs, and the pairs take the next-level matches in bit-reversed
/// order (0, 2, 1, 3 for four), which spreads them over both halves and every quarter: no half of
/// the bracket is done long before the other. An odd bye takes the next such match on its own.
fn bye_places(first: usize, byes: usize) -> Vec<usize> {
    debug_assert!(byes < first.max(1));
    let next = (first / 2).max(1);
    let bits = next.trailing_zeros();
    let spread = |k: usize| {
        if bits == 0 {
            0
        } else {
            k.reverse_bits() >> (usize::BITS - bits)
        }
    };
    (0..byes).map(|k| 2 * spread(k / 2) + k % 2).collect()
}

impl Bracket {
    /// Draw `teams` (two at least) at random into a bracket and let the byes through.
    pub fn draw(teams: &[TeamId], rng: &mut impl Rng) -> Self {
        assert!(teams.len() >= 2, "a bracket needs two teams");
        let mut order = teams.to_vec();
        order.shuffle(rng);
        Self::seed(order)
    }

    /// A bracket with the teams in this order, the byes already through.
    fn seed(order: Vec<TeamId>) -> Self {
        let size = order.len().next_power_of_two();
        let first = size / 2;
        let byes = size - order.len();
        let bye_at = bye_places(first, byes);
        let mut levels = Vec::new();
        let mut count = first;
        while count >= 1 {
            levels.push((0..count).map(|_| Match::empty()).collect::<Vec<_>>());
            count /= 2;
        }
        let mut next = order.into_iter();
        for (index, slot) in levels[0].iter_mut().enumerate() {
            slot.teams[0] = next.next();
            if bye_at.contains(&index) {
                slot.bye = true;
            } else {
                slot.teams[1] = next.next();
            }
        }
        let mut bracket = Self { levels };
        for index in 0..first {
            let id = MatchId { level: 0, index };
            if bracket.get(id).bye {
                let team = bracket.get(id).teams[0].expect("a bye has its team");
                bracket.decide(id, team);
            } else {
                bracket.get_mut(id).state = MatchState::Ready;
            }
        }
        bracket
    }

    /// How many levels there are: 1 for a final alone, 4 for a round of 16 and on.
    pub fn depth(&self) -> usize {
        self.levels.len()
    }

    /// How far a level is from the final: 0 for the final, 1 for the semi-finals, and so on.
    pub fn stage(&self, level: usize) -> usize {
        self.depth() - 1 - level
    }

    pub fn get(&self, id: MatchId) -> &Match {
        &self.levels[id.level][id.index]
    }

    fn get_mut(&mut self, id: MatchId) -> &mut Match {
        &mut self.levels[id.level][id.index]
    }

    pub fn contains(&self, id: MatchId) -> bool {
        self.levels
            .get(id.level)
            .is_some_and(|level| id.index < level.len())
    }

    /// Every match, level by level.
    pub fn matches(&self) -> impl Iterator<Item = (MatchId, &Match)> {
        self.levels.iter().enumerate().flat_map(|(level, matches)| {
            matches
                .iter()
                .enumerate()
                .map(move |(index, m)| (MatchId { level, index }, m))
        })
    }

    /// The match a team plays now or next, if it is still in the tournament.
    pub fn current_match(&self, team: TeamId) -> Option<MatchId> {
        self.matches()
            .find(|(_, m)| m.state != MatchState::Done && m.teams.contains(&Some(team)))
            .map(|(id, _)| id)
    }

    /// The winner of the final, once it is played.
    pub fn champion(&self) -> Option<TeamId> {
        self.levels.last().and_then(|final_| final_[0].winner)
    }

    /// What a played match ended on.
    pub fn set_score(&mut self, id: MatchId, score: [i64; 2]) {
        self.get_mut(id).score = Some(score);
    }

    pub fn start(&mut self, id: MatchId) {
        self.get_mut(id).state = MatchState::Playing;
    }

    /// Send a running match back to ready, as when its room went away before it had a winner.
    pub fn restart(&mut self, id: MatchId) {
        self.get_mut(id).state = MatchState::Ready;
    }

    /// Give a match its winner and move the winner on: into the next level's match, which is ready
    /// once both of its teams are known.
    pub fn decide(&mut self, id: MatchId, winner: TeamId) {
        let m = self.get_mut(id);
        debug_assert!(m.teams.contains(&Some(winner)));
        m.winner = Some(winner);
        m.state = MatchState::Done;
        if id.level + 1 == self.depth() {
            return;
        }
        let next = MatchId {
            level: id.level + 1,
            index: id.index / 2,
        };
        let m = self.get_mut(next);
        m.teams[id.index % 2] = Some(winner);
        if m.teams.iter().all(Option::is_some) {
            m.state = MatchState::Ready;
        }
    }
}

/// Not samples but every case there is: a bracket's inputs are few enough to try them all, which
/// proves as much as `cargo kani` would, in a fraction of a second where its proofs took hours.
#[cfg(test)]
mod tests {
    use super::super::MAX_TEAMS;
    use super::*;

    /// Every first level up to 16 matches (a bracket of 32, twice `MAX_TEAMS`) with every number of byes.
    #[test]
    fn the_byes_take_distinct_places_in_pairs_side_by_side() {
        for first in [1, 2, 4, 8, 16] {
            for byes in 0..first {
                let places = bye_places(first, byes);
                assert_eq!(places.len(), byes);
                let mut taken = vec![false; first];
                for (k, &place) in places.iter().enumerate() {
                    assert!(place < first, "{byes} byes among {first}");
                    // At most one bye per first-level match.
                    assert!(!taken[place], "{byes} byes among {first}");
                    taken[place] = true;
                    // An odd bye sits next to the one before it, so the two feed one next-level match.
                    if k % 2 == 1 {
                        assert_eq!(place, places[k - 1] + 1, "{byes} byes among {first}");
                    }
                }
            }
        }
    }

    /// Every number of teams a tournament takes, and every way its matches can end: each bit of
    /// `outcome` names the winner of one played match, so the outcomes are all 2^(teams - 1) of them.
    #[test]
    fn every_way_a_bracket_is_played_crowns_one_of_its_teams_after_one_match_less() {
        for teams in 2..=MAX_TEAMS {
            for outcome in 0..1u32 << (teams - 1) {
                play(teams, outcome);
            }
        }
    }

    fn play(teams: usize, outcome: u32) {
        let mut bracket = Bracket::seed((0..teams).collect());

        // Every team is drawn into exactly one first-level match, and every such match starts ready or decided.
        for team in 0..teams {
            let seats = bracket.levels[0]
                .iter()
                .flat_map(|m| m.teams)
                .filter(|&t| t == Some(team))
                .count();
            assert_eq!(seats, 1, "team {team} of {teams}");
        }
        for m in &bracket.levels[0] {
            assert!(m.teams[0].is_some());
            if m.bye {
                assert!(m.teams[1].is_none() && m.state == MatchState::Done);
                assert_eq!(m.winner, m.teams[0]);
            } else {
                assert!(m.teams[1].is_some() && m.state == MatchState::Ready);
            }
        }

        // Play it level by level, each match won by the side its bit of `outcome` names.
        let mut played = 0;
        for level in 0..bracket.depth() {
            for index in 0..bracket.levels[level].len() {
                let id = MatchId { level, index };
                let m = bracket.get(id);
                if m.bye {
                    continue;
                }
                // The level before has finished, so both sides are known.
                assert_eq!(
                    m.state,
                    MatchState::Ready,
                    "{id:?} of {teams}, outcome {outcome:b}"
                );
                let winner = m.teams[(outcome >> played & 1) as usize].unwrap();
                bracket.start(id);
                assert_eq!(bracket.current_match(winner), Some(id));
                bracket.decide(id, winner);
                played += 1;
            }
        }
        assert_eq!(played, teams - 1);
        assert!(bracket.matches().all(|(_, m)| m.state == MatchState::Done));
        let champion = bracket.champion().unwrap();
        assert!(champion < teams);
        // Nothing is left for the champion to play.
        assert_eq!(bracket.current_match(champion), None);
    }
}
