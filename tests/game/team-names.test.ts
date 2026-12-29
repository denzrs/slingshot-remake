import { afterEach, describe, expect, it } from 'vitest';
import { gameTeamName, roomTeamName, setLocalTeamNames, setTeamNames, teamName, teamTitle } from '../../src/game/match-types';
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/data/settings';
import { defaultRoomRules } from '../../src/data/roomRules';
import { netMatch } from '../../src/net/netMatch';

describe('team names', () => {
  afterEach(() => {
    setTeamNames(null);
    setLocalTeamNames([]);
  });

  it('are the game\'s own outside a tournament, as a heading with "Team"', () => {
    expect(teamTitle(0)).toContain(teamName(0));
    expect(teamTitle(0)).not.toBe(teamName(0));
  });

  it('are the tournament teams\' own names in a tournament match, as they are', () => {
    setTeamNames(['Rote Raketen', 'Blau']);
    expect(teamName(0)).toBe('Rote Raketen');
    expect(teamTitle(1)).toBe('Blau');
  });

  it('go back to the game\'s once the match is left', () => {
    const plain = teamName(1);
    setTeamNames(['A', 'B']);
    setTeamNames(null);
    expect(teamName(1)).toBe(plain);
  });

  it('are the players\' own in a local game, as they are, and the game\'s where none was given', () => {
    setLocalTeamNames(['Rote Raketen', '']);
    expect(teamName(0)).toBe('Rote Raketen');
    expect(teamTitle(0)).toBe('Rote Raketen');
    expect(teamName(1)).toBe(gameTeamName(1));
    expect(teamTitle(1)).toContain('Team');
    expect(teamName(2)).toBe(gameTeamName(2));
  });

  it('given for local games stay out of rooms, and a tournament team\'s goes before them', () => {
    setLocalTeamNames(['Rote Raketen']);
    expect(roomTeamName(0)).toBe(gameTeamName(0));
    setTeamNames(['Turnier', 'Blau']);
    expect(teamName(0)).toBe('Turnier');
  });

  it('do not reach an online match, whose settings start from this device\'s', () => {
    const mine = { ...cloneSettings(DEFAULT_SETTINGS), teamNames: ['Rote Raketen'] };
    const match = netMatch({ gameMode: 'classic', mode: 'team', rules: defaultRoomRules(), seed: 1, players: [0, 1, 0, 1].map((team) => ({ team: team as 0 | 1, cpu: null })) }, mine)!;
    expect(match.settings.teamNames).toEqual([]);
  });
});
