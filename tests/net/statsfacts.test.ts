import { beforeAll, describe, expect, it } from 'vitest';
import { setLang } from '../../src/platform/i18n';
import { factLinesInOrder, factParts, factsByGroup, factText, factTexts } from '../../src/net/statsFacts';

describe('facts for the menu', () => {
  beforeAll(() => setLang('en'));

  it('words a fact with its numbers', () => {
    expect(factText({ id: 'firstTurn', values: [15.6, 18] })).toBe('Shots in the first turn hit 16% of the time, later ones 18%.');
    expect(factText({ id: 'rounds', values: [70.75, 161.1] })).toBe('An average round takes 1:11, the longest 2:41.');
    expect(factText({ id: 'betWin', values: [250] })).toBe('Biggest bet win so far: +250 points.');
    expect(factText({ id: 'holeShots', values: [0.4] })).toContain('0.4%');
    expect(factText({ id: 'plasmaShots', values: [4.2, 50] })).toBe('4.2% of all shots are plasma, and 50% of those hit.');
    expect(factText({ id: 'shotsPerKill', values: [10.26] })).toBe('It takes 10.3 shots on average to destroy a ship.');
    expect(factText({ id: 'topPlacement', values: [4, 12] })).toBe('The most-placed power-up is the teleport, placed 12 times so far.');
    expect(factText({ id: 'weekTrend', values: [140, 112.5] })).toBe('Last 7 days: 140 rounds, 113% of the week before.');
    expect(factText({ id: 'intercepts', values: [37.5] })).toBe('Planetary defenses bring down 38% of the shots they fire at.');
    expect(factText({ id: 'strayKills', values: [3] })).toBe('Defense missiles that lost their target have destroyed 3 ships.');
    expect(factText({ id: 'firstBlood', values: [61.2] })).toBe('Whoever draws first blood goes on to win the round 61% of the time.');
    expect(factText({ id: 'bounties', values: [42, 875] })).toBe('42 leaders have been shot down for their bounty. The biggest paid 875 points.');
    expect(factText({ id: 'revenges', values: [8.4] })).toBe('8.4% of kills are revenge on the ship that shot the shooter down the round before.');
    expect(factText({ id: 'topBonus', values: [7, 12] })).toBe('Besides first blood, the extra paid most often is Domination: 12 times.');
    expect(factText({ id: 'topBonus', values: [99, 12] })).toBeNull();
    expect(factText({ id: 'blastShots', values: [62.5, 18] })).toBe('With Time Fuse, 63% of shots burn down their fuse, and 18% of those blasts take out a ship.');
    expect(factText({ id: 'fusedShots', values: [7.25] })).toBe('With Fusion, 7.3% of shots melt into another one in flight.');
    expect(factText({ id: 'anomalyShare', values: [21] })).toBe('21% of all rounds are played with anomalies.');
    expect(factText({ id: 'topAnomaly', values: [1, 40] })).toBe('The most-played anomaly is Pinball: 40 rounds so far.');
    expect(factText({ id: 'topAnomaly', values: [99, 40] })).toBeNull();
    expect(factText({ id: 'trickShotHits', values: [12, 30.4] })).toBe('With Trick Shots Only, 12% of shots hit. Without anomalies, 30%.');
    expect(factText({ id: 'anomalyShotsPerKill', values: [6.25, 9] })).toBe('With anomalies it takes 6.3 shots to destroy a ship, without them 9.0.');
    expect(factText({ id: 'anomalyRoundLength', values: [95, 70] })).toBe('A round with anomalies takes 1:35 on average, one without 1:10.');
    expect(factText({ id: 'planetsShattered', values: [42, 1.5] })).toBe('42 planets have broken apart under Unstable, 1.5 a round.');
    expect(factText({ id: 'whiteHoleReturns', values: [17] })).toBe('White holes have sent shots back into the field 17 times.');
  });

  it('has nothing to say about a fact it does not know, one with numbers missing, or a harmless 0% self hit', () => {
    expect(factText({ id: 'fromTheFuture', values: [1] })).toBeNull();
    expect(factText({ id: 'firstTurn', values: [15] })).toBeNull();
    expect(factText({ id: 'selfHighHorizon', values: [0, 0] })).toBeNull();
    // A power-up this client does not know yet.
    expect(factText({ id: 'topPlacement', values: [99, 12] })).toBeNull();
    expect(factText({ id: 'selfHighHorizon', values: [20, 4] })).toBe('In Event Horizon, 20% of shots at power 80 or more hit their own shooter. Below that, only 4%.');
  });

  it('shuffles all the sentences and drops the unusable ones', () => {
    const facts = [
      { id: 'holeShots', values: [17] },
      { id: 'leftField', values: [52] },
      { id: 'nope', values: [] },
    ];
    const texts = factTexts(facts, () => 0);
    expect(texts).toHaveLength(2);
    expect(new Set(texts)).toEqual(new Set(facts.slice(0, 2).map((f) => factText(f))));
  });

  it('lists every fact it can word in the order the relay sent them, for the page of all facts', () => {
    const facts = [
      { id: 'leftField', values: [52] },
      { id: 'nope', values: [] },
      { id: 'holeShots', values: [17] },
    ];
    expect(factLinesInOrder(facts).map((parts) => parts.map((part) => part.text).join(''))).toEqual([factText(facts[0]), factText(facts[2])]);
  });
});

describe('factParts', () => {
  it('sets the numbers apart from the words', () => {
    expect(factParts({ id: 'firstTurn', values: [15.6, 18] })).toEqual([
      { text: 'Shots in the first turn hit ', number: false },
      { text: '16%', number: true },
      { text: ' of the time, later ones ', number: false },
      { text: '18%', number: true },
      { text: '.', number: false },
    ]);
  });

  it('keeps the space before a percent sign with the number', () => {
    setLang('de');
    expect(factParts({ id: 'holeShots', values: [12] })?.map((p) => p.text)).toEqual(['12 %', ' aller Schüsse landen in einem Schwarzen Loch.']);
    setLang('en');
  });
});

describe('facts about the power-ups and anomalies of extensions', () => {
  beforeAll(() => setLang('en'));
  const names = { powerUp: (id: string) => (id === 'mine:ghost' ? 'Ghost shot' : id), anomaly: (id: string) => (id === 'mine:wind' ? 'Crosswind' : id) };

  it('words each with the name the page has for it, and the id of one it has not', () => {
    expect(factText({ id: 'extRiderShots', name: 'mine:ghost', values: [4.2, 50] }, names)).toBe('4.2% of all shots fly with Ghost shot, and 50% of those hit.');
    expect(factText({ id: 'extRiderShots', name: 'pro:armour', values: [4.2, 50] }, names)).toBe('4.2% of all shots fly with pro:armour, and 50% of those hit.');
    expect(factText({ id: 'extPowerUpRounds', name: 'mine:ghost', values: [12.5] }, names)).toBe('Ghost shot lies on the field in 13% of the rounds with power-ups.');
    expect(factText({ id: 'extAnomalyRounds', name: 'mine:wind', values: [40, 25] }, names)).toBe('Crosswind has been played in 40 rounds, 25% of all rounds with an anomaly.');
    expect(factText({ id: 'extAnomalyHits', name: 'mine:wind', values: [12, 30.4] }, names)).toBe('With Crosswind, 12% of shots hit. Without anomalies, 30%.');
    // Without names from the page: by id.
    expect(factText({ id: 'extAnomalyHits', name: 'mine:wind', values: [12, 30.4] })).toBe('With mine:wind, 12% of shots hit. Without anomalies, 30%.');
  });

  it('sets the name apart from the words and the numbers, like the name of a game power-up', () => {
    const parts = factParts({ id: 'extRiderShots', name: 'mine:ghost', values: [4.2, 50] }, names)!;
    expect(parts.filter((p) => p.name).map((p) => p.text)).toEqual(['Ghost shot']);
    expect(parts.filter((p) => p.number && !p.name).map((p) => p.text)).toEqual(['4.2%', '50%']);
  });

  it('says nothing when the name is missing or is not one a relay lets in', () => {
    expect(factText({ id: 'extRiderShots', values: [4.2, 50] }, names)).toBeNull();
    expect(factText({ id: 'extRiderShots', name: 'plasma', values: [4.2, 50] }, names)).toBeNull();
    expect(factText({ id: 'extRiderShots', name: '__proto__', values: [4.2, 50] }, names)).toBeNull();
    expect(factText({ id: 'extRiderShots', name: 'a:b\u0001', values: [4.2, 50] }, names)).toBeNull();
    expect(factText({ id: 'extRiderShots', name: 5 as unknown as string, values: [4.2, 50] }, names)).toBeNull();
  });

  it('puts them under the shots and the field, after the game\'s own, one line per name in the order the relay sent', () => {
    const groups = factsByGroup(
      [
        { id: 'extRiderShots', name: 'pro:armour', values: [1, 40] },
        { id: 'extAnomalyHits', name: 'mine:wind', values: [12, 30] },
        { id: 'extRiderShots', name: 'mine:ghost', values: [4, 50] },
        { id: 'plasmaShots', values: [4.2, 50] },
        { id: 'topAnomaly', values: [1, 40] },
      ],
      names,
    );
    expect(groups.map((g) => g.group)).toEqual(['shots', 'field']);
    const text = (lines: { text: string }[][]): string[] => lines.map((parts) => parts.map((p) => p.text).join(''));
    expect(text(groups[0].lines)).toEqual(['4.2% of all shots are plasma, and 50% of those hit.', '1% of all shots fly with pro:armour, and 40% of those hit.', '4% of all shots fly with Ghost shot, and 50% of those hit.']);
    expect(text(groups[1].lines)).toEqual(['The most-played anomaly is Pinball: 40 rounds so far.', 'With Crosswind, 12% of shots hit. Without anomalies, 30%.']);
  });

  it('has a sentence in German too', () => {
    setLang('de');
    expect(factText({ id: 'extAnomalyHits', name: 'mine:wind', values: [12, 30.4] }, names)).toBe('Mit Crosswind treffen 12 % der Schüsse, ohne Anomalien 30 %.');
    setLang('en');
  });
});

describe('facts by group', () => {
  beforeAll(() => setLang('en'));

  it('puts each fact under its heading, the headings in a fixed order and none empty', () => {
    const groups = factsByGroup([
      { id: 'betWin', values: [250] },
      { id: 'noWinner', values: [3] },
      { id: 'shotsPerKill', values: [4] },
      { id: 'holeShots', values: [2] },
      { id: 'notYetKnown', values: [1] },
    ]);
    expect(groups.map((g) => g.group)).toEqual(['aim', 'rounds', 'bets']);
    // Within a heading the page's own order, not the relay's.
    expect(groups[0].lines.map((parts) => parts.map((p) => p.text).join(''))).toEqual([
      'It takes 4.0 shots on average to destroy a ship.',
      '2% of all shots end up in a black hole.',
    ]);
  });
});
