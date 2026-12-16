import { afterEach, describe, expect, it } from 'vitest';
import { createMatch } from '../../src/game';
import { activeSeats, addSeat, balanceTeams, cloneSettings, DEFAULT_SETTINGS, fitSeats, freeSeat, seatTeamsFor, type Seat, type Settings } from '../../src/data/settings';
import { loadSettings, SETTINGS_KEY } from '../../src/data/settings-store';
import { DEFAULT_SEATS, SEAT_CEILING, seatLimit, setSeatLimit } from '../../src/sim/config';
import { memoryStorage, resetPlatform, setPlatform } from '../../src/platform/ports';

afterEach(() => {
  setSeatLimit(DEFAULT_SEATS);
  resetPlatform();
});

/** A copy of the settings with every seat given. */
const crew = (seats: Seat[], patch: Partial<Settings> = {}): Settings => fitSeats({ ...cloneSettings(DEFAULT_SETTINGS), seats, ...patch });

describe('the seat limit', () => {
  it('is six until a build raises it, and stays between two and ten', () => {
    expect(seatLimit()).toBe(6);
    setSeatLimit(10);
    expect(seatLimit()).toBe(10);
    setSeatLimit(99);
    expect(seatLimit()).toBe(SEAT_CEILING);
    setSeatLimit(1);
    expect(seatLimit()).toBe(2);
    setSeatLimit(7.9);
    expect(seatLimit()).toBe(7);
    setSeatLimit(Number.NaN);
    expect(seatLimit()).toBe(DEFAULT_SEATS);
  });

  it('keeps the setup at six seats by default: a seventh is refused', () => {
    const s = crew(['human', 'easy', 'easy', 'easy', 'easy', 'easy']);
    expect(s.seats).toHaveLength(6);
    expect(s.seatTeams).toHaveLength(6);
    expect(freeSeat(s)).toBeNull();
    expect(addSeat(s, 'easy')).toBeNull();
    expect(addSeat(s, 'easy', 6)).toBeNull();
    expect(s.seats).toHaveLength(6);
  });

  it('seats up to the raised limit in the setup and refuses the next one', () => {
    setSeatLimit(10);
    const s = crew(['human', 'easy']);
    expect(s.seats).toHaveLength(10);
    expect(s.seatTeams).toHaveLength(10);
    while (freeSeat(s) !== null) expect(addSeat(s, 'easy')).not.toBeNull();
    expect(activeSeats(s)).toHaveLength(10);
    expect(addSeat(s, 'easy')).toBeNull();
    expect(addSeat(s, 'easy', 10)).toBeNull();
  });

  it('lets a list of six seats from before a build raised the limit read as it did, with the new seats off', () => {
    setSeatLimit(10);
    const six: Settings = { ...cloneSettings(DEFAULT_SETTINGS) };
    expect(six.seats).toHaveLength(6);
    // A short list is usable as it is: the next free seat is the first one past its end.
    expect(freeSeat({ ...six, seats: ['human', 'easy', 'easy', 'easy', 'easy', 'easy'] })).toBe(6);
    expect(addSeat(six, 'easy', 8)).toBe(8);
    expect(six.seats).toHaveLength(10);
    expect(six.seats.slice(0, 6)).toEqual(DEFAULT_SETTINGS.seats);
    expect(activeSeats(six)).toEqual([0, 1, 2, 3, 8]);
  });

  it('loads saved settings of six as before, and fits them to the limit', () => {
    const saved = { seats: ['human', 'hard', 'off', 'off', 'off', 'easy'], seatTeams: [1, 0, 1, 0, 1, 0], teamMode: 2 };
    setPlatform({ storage: memoryStorage({ [SETTINGS_KEY]: JSON.stringify(saved) }) });
    const six = loadSettings();
    expect(six.seats).toEqual(saved.seats);
    expect(six.seatTeams).toEqual(saved.seatTeams);
    setSeatLimit(10);
    const ten = loadSettings();
    expect(ten.seats).toEqual([...saved.seats, 'off', 'off', 'off', 'off']);
    expect(ten.seatTeams.slice(0, 6)).toEqual(saved.seatTeams);
    expect(ten.seatTeams).toHaveLength(10);
  });

  it('cuts a saved list to the limit when a build lowers it again', () => {
    setSeatLimit(10);
    const ten = crew(['human', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy']);
    setSeatLimit(6);
    expect(fitSeats(ten).seats).toHaveLength(6);
  });

  it('keeps a saved count of four or five teams only while the seats hold two ships a team', () => {
    const saved = (teamMode: number) => setPlatform({ storage: memoryStorage({ [SETTINGS_KEY]: JSON.stringify({ seats: ['human', 'easy', 'easy', 'easy'], teamMode }) }) });
    saved(4);
    expect(loadSettings().teamMode).toBe(0);
    setSeatLimit(8);
    expect(loadSettings().teamMode).toBe(4);
    saved(5);
    expect(loadSettings().teamMode).toBe(0);
    setSeatLimit(10);
    expect(loadSettings().teamMode).toBe(5);
    saved(3);
    setSeatLimit(DEFAULT_SEATS);
    expect(loadSettings().teamMode).toBe(3);
  });

  it('deals ten ships into two teams of five', () => {
    setSeatLimit(10);
    const s = crew(['human', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy'], { teamMode: 2 });
    balanceTeams(s);
    const teams = seatTeamsFor(s, activeSeats(s));
    expect(teams).toHaveLength(10);
    expect(teams!.filter((team) => team === 0)).toHaveLength(5);
    expect(teams!.filter((team) => team === 1)).toHaveLength(5);
  });
});

describe('a team match of five teams of two', () => {
  it('deals the ships out evenly and gives the turn to every team in turn', () => {
    setSeatLimit(10);
    const seats: Seat[] = Array.from({ length: 10 }, () => 'easy');
    const s = crew(seats, { teamMode: 5, rounds: 1, maxPlanets: 4, powerUps: false });
    balanceTeams(s);
    expect(s.seatTeams).toEqual([0, 1, 2, 3, 4, 0, 1, 2, 3, 4]);
    const match = createMatch('classic', s, { seats, seed: 11, deterministicCpu: true, teams: seatTeamsFor(s, activeSeats(s)) ?? undefined });
    expect(match.teamMode).toBe(5);
    expect(new Set(match.players.map((p) => p.team))).toEqual(new Set([0, 1, 2, 3, 4]));
    // The first turn was given when the match was made; the rest arrive as events.
    const turns: number[] = [match.players[match.current].team!];
    match.on((event) => {
      if (event.type === 'turn') turns.push(match.players[event.player].team!);
    });
    const DT = 1 / 60;
    for (let updates = 0; turns.length < 11 && match.phase !== 'gameOver' && updates < 200_000; updates++) {
      match.update(DT);
      if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
    }
    // A round opens with the first team, and the turn goes round all five before it comes back.
    expect(turns.slice(0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(turns.length).toBeGreaterThanOrEqual(10);
    expect(turns.slice(5, 10)).toEqual([0, 1, 2, 3, 4]);
  }, 60_000);
});

describe('a 5v5 team match of CPUs', () => {
  it('plays to its end', () => {
    setSeatLimit(10);
    const seats: Seat[] = Array.from({ length: 10 }, () => 'easy');
    const s = crew(seats, { teamMode: 2, rounds: 1, maxPlanets: 4, powerUps: false });
    balanceTeams(s);
    const match = createMatch('classic', s, { seats, seed: 5, deterministicCpu: true, teams: seatTeamsFor(s, activeSeats(s)) ?? undefined });
    expect(match.players).toHaveLength(10);
    expect(new Set(match.players.map((p) => p.color)).size).toBe(10);
    const DT = 1 / 60;
    let updates = 0;
    while (match.phase !== 'gameOver' && updates < 600_000) {
      match.update(DT);
      updates++;
      if (match.phase === 'roundOver' && match.phaseTime > 1) match.advance();
    }
    expect(match.phase).toBe('gameOver');
    expect(match.teamRanking().length).toBe(2);
  }, 120_000);
});
