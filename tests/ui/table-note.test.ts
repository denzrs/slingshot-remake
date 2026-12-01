import { afterEach, describe, expect, it } from 'vitest';
import { registerRule, unregisterRule } from '../../src/data/extraRules';
import { getLang, setLang } from '../../src/platform/i18n';
import { registerAnomalyLook, unregisterAnomalyLook } from '../../src/render/anomaly-art';
import { registerPowerUpLook, unregisterPowerUpLook } from '../../src/render/powerup-art';
import { tableNote, tableNotes } from '../../src/ui/lobby/table-note';
import { installFakeDom, removeFakeDom, type FakeElement } from '../fake-dom';

const look = { color: '#fff', symbol: () => {} };
const startLang = getLang();

afterEach(() => {
  setLang(startLang);
  unregisterPowerUpLook('mine:ghost');
  unregisterPowerUpLook('pro:armour');
  unregisterAnomalyLook('mine:wind');
  unregisterRule('mine:drag');
});

describe('what the lobby says when the table cannot play the host\'s choice', () => {
  it('says nothing when nothing is cut', () => {
    expect(tableNotes(undefined)).toEqual([]);
    expect(tableNotes({})).toEqual([]);
    expect(tableNotes({ powerUps: [{ kind: 'mine:ghost', lacking: [] }] })).toEqual([]);
  });

  it('names a kind by its registered name, in German and in English', () => {
    registerPowerUpLook('mine:ghost', { ...look, name: { de: 'Geisterschuss', en: 'Ghost shot' } });
    const table = { powerUps: [{ kind: 'mine:ghost', lacking: ['Anna'] }] };
    setLang('de');
    expect(tableNotes(table)).toEqual(['Geisterschuss entfällt: fehlt bei Anna.']);
    setLang('en');
    expect(tableNotes(table)).toEqual(['Ghost shot is left out: not available for Anna.']);
  });

  it('shows a kind this client does not know by its id', () => {
    setLang('en');
    expect(tableNotes({ powerUps: [{ kind: 'pro:armour', lacking: ['Ben'] }] })).toEqual(['pro:armour is left out: not available for Ben.']);
  });

  it('puts kinds that the same people lack into one line, anomalies with power-ups, and uses the plural', () => {
    registerPowerUpLook('mine:ghost', { ...look, name: { de: 'Geisterschuss', en: 'Ghost shot' } });
    registerAnomalyLook('mine:wind', { color: '#f00', symbol: () => {}, name: { de: 'Sturm', en: 'Gale' }, hint: { de: '', en: '' } });
    setLang('de');
    expect(
      tableNotes({
        powerUps: [
          { kind: 'mine:ghost', lacking: ['Anna', 'Ben'] },
          { kind: 'pro:armour', lacking: ['Ben'] },
        ],
        anomalies: [{ kind: 'mine:wind', lacking: ['Anna', 'Ben'] }],
      }),
    ).toEqual(['Geisterschuss und Sturm entfallen: fehlen bei Anna und Ben.', 'pro:armour entfällt: fehlt bei Ben.']);
  });

  it('names a rule of an extension by its label, or by its id when this client does not have it', () => {
    registerRule({ id: 'mine:drag', kind: 'flag', default: false, options: [], label: { de: 'Luftwiderstand', en: 'Air drag' }, hint: { de: 'x', en: 'x' }, group: 'shots' });
    const table = { rules: [{ kind: 'mine:drag', lacking: ['Anna'] }, { kind: 'pro:level', lacking: ['Anna'] }] };
    setLang('de');
    expect(tableNotes(table)).toEqual(['Luftwiderstand und pro:level entfallen: fehlen bei Anna.']);
  });

  it('cuts a long list of names to the first ones', () => {
    setLang('en');
    expect(tableNotes({ powerUps: [{ kind: 'pro:armour', lacking: ['A', 'B', 'C', 'D', 'E'] }] })).toEqual([
      'pro:armour is left out: not available for A, B, C and 2 more.',
    ]);
  });
});

describe('what nobody chose', () => {
  it('names the bonuses, planet styles and sun kinds that fall away, by the id where this build does not know them', () => {
    setLang('en');
    expect(tableNotes({ bonuses: [{ kind: 'mine:far-hit', lacking: ['Ann'] }], planetStyles: [{ kind: 'mine:prism', lacking: ['Ann'] }] }))
      .toEqual(['mine:far-hit and mine:prism are left out: not available for Ann.']);
  });
});

describe('the note in the briefing', () => {
  afterEach(removeFakeDom);

  it('is hidden and empty while nothing is cut, shows a line for each group that lacks something, and hides again', () => {
    installFakeDom();
    registerPowerUpLook('mine:ghost', { ...look, name: { de: 'Geisterschuss', en: 'Ghost shot' } });
    setLang('en');
    const note = tableNote();
    const el = note.el as unknown as FakeElement;
    expect(el.hidden).toBe(true);
    note.show({ powerUps: [{ kind: 'mine:ghost', lacking: ['Ann'] }] });
    expect(el.hidden).toBe(false);
    expect(el.all('briefing__table-line').map((line) => line.textContent)).toEqual(['Ghost shot is left out: not available for Ann.']);
    note.show(undefined);
    expect(el.hidden).toBe(true);
    expect(el.all('briefing__table-line')).toEqual([]);
  });

  it('leaves its lines alone when the table is the same again', () => {
    installFakeDom();
    registerPowerUpLook('mine:ghost', { ...look, name: { de: 'Geisterschuss', en: 'Ghost shot' } });
    const note = tableNote();
    const el = note.el as unknown as FakeElement;
    const table = { powerUps: [{ kind: 'mine:ghost', lacking: ['Ann'] }] };
    note.show(table);
    const line = el.all('briefing__table-line')[0];
    note.show({ powerUps: [...table.powerUps] });
    expect(el.all('briefing__table-line')[0]).toBe(line);
  });
});
