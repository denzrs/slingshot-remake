import { describe, expect, it } from 'vitest';
import { ANOMALIES } from '../../src/sim/config';
import { getLang, setLang, t } from '../../src/platform/i18n';
import { pickHint, pickName } from '../../src/ui/presets/pick-of-day';
import { DEFAULT_SETTINGS, cloneSettings } from '../../src/data/settings';
import { rulesOf } from '../../src/data/roomRules';
import { presetsForMode, matchingPreset, presetRules, handpickedPresets, matchingHandpicked, pickOfTheDay, samePick, MAYHEM_PRESET_LEVEL } from '../../src/ui/presets/match-presets';
import { rulesFor } from '../../src/ui/menu/rules';
import { registerRule, unregisterRule } from '../../src/data/extraRules';
import { changedExtraRules } from '../../src/ui/presets/match-presets';

describe('match presets', () => {
  it('recognises the original defaults without applying a preset', () => {
    for (const mode of ['classic', 'horizon'] as const) {
      expect(matchingPreset(rulesOf(DEFAULT_SETTINGS), mode)).toBe('standard');
    }
  });

  it('offers complete rule sets that both modes can play with', () => {
    for (const mode of ['classic', 'horizon'] as const) {
      for (const preset of presetsForMode(mode)) {
        const rules = presetRules(preset, mode);
        expect(matchingPreset(rules, mode)).toBe(preset);
        for (const row of rulesFor(mode)) {
          if (!row.options.length || row.control === 'tiles' || row.key === 'fixedPower' || row.key === 'maxPower') continue;
          if (row.when && !row.when(rules)) continue;
          expect(row.options.map(({ value }) => value), `${preset}: ${row.key}`).toContain(rules[row.key]);
        }
      }
    }
  });

  it('marks manually edited rules as custom, and recognises them again when restored', () => {
    const rules = presetRules('simultaneous', 'classic');
    rules.rounds = 7;
    expect(matchingPreset(rules, 'classic')).toBeUndefined();
    rules.rounds = 5;
    expect(matchingPreset(rules, 'classic')).toBe('simultaneous');
    rules.simultaneousShots = false;
    rules.hiddenAim = true;
    expect(matchingPreset(rules, 'classic')).toBeUndefined();
  });

  it('does not label a Horizon match custom for Classic-only or online rules', () => {
    const rules = { ...presetRules('standard', 'classic'), invisiblePlanets: true, simultaneousShots: true, styleBonuses: true, betting: true, chatPlayersOnly: true };
    expect(matchingPreset(rules, 'horizon')).toBe('standard');
    expect(matchingPreset(rules, 'classic')).toBeUndefined();
  });

  it('ignores power-up choices while they are off, but checks them while they are on', () => {
    const rules = presetRules('standard', 'classic');
    rules.powerUpAmount = 1;
    rules.powerUpKinds = ['shield'];
    expect(matchingPreset(rules, 'classic')).toBe('standard');
    const changedPick = { ...handpickedPresets('classic')[2].rules, powerUpKinds: rules.powerUpKinds };
    expect(matchingHandpicked(changedPick, 'classic')).toBeUndefined();
  });

  it('replaces previous custom rules without changing seats or device preferences', () => {
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.seats = ['human', 'hard', 'easy', 'off', 'off', 'off'];
    settings.teamMode = 2;
    settings.language = 'en';
    settings.wheelSide = 'left';
    settings.touchControls = 'stick';
    settings.menuSounds = false;
    settings.gameSounds = false;
    settings.fixedPower = true;
    settings.invisiblePlanets = true;
    const before = cloneSettings(settings);
    Object.assign(settings, presetRules('mayhem', 'classic'));
    expect(matchingPreset(rulesOf(settings), 'classic')).toBe('mayhem');
    for (const key of ['seats', 'seatTeams', 'teamMode', 'language', 'wheelSide', 'touchControls', 'menuSounds', 'gameSounds'] as const) {
      expect(settings[key]).toEqual(before[key]);
    }
    expect(settings.fixedPower).toBe(false);
    expect(settings.invisiblePlanets).toBe(false);
  });

  it('gives every application its own power-up list', () => {
    const first = presetRules('mayhem', 'classic');
    first.powerUpKinds.pop();
    expect(presetRules('mayhem', 'classic').powerUpKinds).toEqual(DEFAULT_SETTINGS.powerUpKinds);
  });
});

describe('the Mayhem preset', () => {
  it('stands in for Party in both modes, at Wild', () => {
    for (const mode of ['classic', 'horizon'] as const) {
      expect(presetsForMode(mode).at(-1)).toBe('mayhem');
      expect(presetsForMode(mode)).not.toContain('party');
    }
    expect(MAYHEM_PRESET_LEVEL).toBe(2);
    expect(presetRules('mayhem', 'classic')).toEqual({ ...rulesOf(DEFAULT_SETTINGS), mayhem: 2, styleBonuses: true, simultaneousShots: true });
  });

  it('stays selected at any strength, and no other preset has twists', () => {
    for (const mode of ['classic', 'horizon'] as const) {
      for (const mayhem of [1, 2, 3]) expect(matchingPreset({ ...presetRules('mayhem', mode), mayhem }, mode)).toBe('mayhem');
      expect(matchingPreset({ ...presetRules('standard', mode), mayhem: 2 }, mode)).not.toBe('standard');
      for (const preset of presetsForMode(mode)) expect(presetRules(preset, mode).mayhem > 0).toBe(preset === 'mayhem');
    }
  });
});


describe('simultaneous shots in presets', () => {
  it('fires one ship at a time only in Classic Standard', () => {
    for (const mode of ['classic', 'solar', 'horizon'] as const) {
      for (const preset of presetsForMode(mode)) {
        const sequential = mode === 'classic' && preset === 'standard';
        // Event Horizon always fires simultaneously; its rule row doesn't exist.
        if (mode === 'horizon') continue;
        expect(presetRules(preset, mode).simultaneousShots, `${mode}/${preset}`).toBe(!sequential);
      }
    }
  });

  it('gives the Solar System no separate All-at-once card, since all of its presets are simultaneous', () => {
    expect(presetsForMode('solar')).toEqual(['standard', 'powerups', 'mayhem']);
  });

  it('turns every kind of power-up on in the Solar System\'s Power-ups preset', () => {
    const rules = presetRules('powerups', 'solar');
    expect(rules.powerUps).toBe(true);
    expect(rules.powerUpKinds).toEqual(DEFAULT_SETTINGS.powerUpKinds);
    expect(matchingPreset(rules, 'solar')).toBe('powerups');
    expect(matchingPreset({ ...rules, powerUps: false }, 'solar')).toBe('standard');
    expect(() => presetRules('powerups', 'classic')).toThrow();
  });
});

describe('handpicked combinations', () => {
  it('fires simultaneously in every pick', () => {
    for (const mode of ['classic', 'solar'] as const) {
      for (const pick of handpickedPresets(mode)) expect(pick.rules.simultaneousShots, `${mode}/${pick.mode}.${pick.id}`).toBe(true);
    }
  });

  it('offers the mode’s own presets and Mayhem as the regular choices, Classic starting on all at once', () => {
    expect(presetsForMode('classic')).toEqual(['simultaneous', 'standard', 'mayhem']);
    expect(presetsForMode('horizon')).toEqual(['standard', 'trickshot', 'mayhem']);
  });

  it('provides distinct, selectable, mode-specific daily combinations with valid settings', () => {
    const counts = { classic: 18, solar: 16, horizon: 16 };
    for (const mode of ['classic', 'solar', 'horizon'] as const) {
      const picks = handpickedPresets(mode);
      expect(picks).toHaveLength(counts[mode]);
      expect(picks.every((pick) => pick.mode === mode)).toBe(true);
      expect(picks.filter((pick) => pick.rules.mayhem > 0)).toHaveLength(2);
      // Each mode has a pick that plays on a loop.
      expect(picks.filter((pick) => pick.rules.edges === 'loop')).toHaveLength(1);
      expect(new Set(picks.map(({ id, mode }) => `${mode}.${id}`)).size).toBe(picks.length);
      for (const pick of picks) {
        expect(samePick(matchingHandpicked(pick.rules, mode), pick)).toBe(true);
        for (const row of rulesFor(mode)) {
          if (!row.options.length || row.control === 'tiles' || row.key === 'fixedPower' || row.key === 'maxPower') continue;
          if (row.when && !row.when(pick.rules)) continue;
          expect(row.options.map(({ value }) => value), `${mode}/${pick.id}: ${row.key}`).toContain(pick.rules[row.key]);
        }
      }
    }
  });

  it('keeps each mode’s daily choice stable, distinct across modes and different from yesterday', () => {
    const modes = ['classic', 'solar', 'horizon'] as const;
    const days = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2026, 9, i + 1)).toISOString().slice(0, 10));
    const key = (pick: { id: string; mode: string }) => `${pick.mode}.${pick.id}`;
    for (const mode of modes) {
      const keys = days.map((day) => key(pickOfTheDay(mode, day)));
      expect(new Set(keys).size).toBe(handpickedPresets(mode).length);
      expect(keys.some((k, i) => i > 0 && k === keys[i - 1])).toBe(false);
    }
    for (const day of days) {
      const picks = modes.map((mode) => pickOfTheDay(mode, day));
      expect(new Set(picks.map((pick) => key(pick))).size).toBe(modes.length);
      for (const [i, pick] of picks.entries()) {
        // Revisit after another day to exercise the cache as well.
        pickOfTheDay(modes[i], '2027-01-01');
        expect(pickOfTheDay(modes[i], day)).toEqual(pick);
      }
    }
  });

  it('clears a Mayhem recommendation when choosing the Mayhem preset, even at the same chaos strength', () => {
    for (const mode of ['classic', 'solar', 'horizon'] as const) {
      for (const pick of handpickedPresets(mode).filter((pick) => pick.rules.mayhem > 0)) {
        const settings = cloneSettings(DEFAULT_SETTINGS);
        Object.assign(settings, pick.rules);
        expect(samePick(matchingHandpicked(rulesOf(settings), mode), pick)).toBe(true);
        Object.assign(settings, presetRules('mayhem', mode), { mayhem: pick.rules.mayhem });
        expect(matchingHandpicked(rulesOf(settings), mode)).toBeUndefined();
      }
    }
  });

  it('keeps Mayhem as part of each authored daily combination and matches its full rules', () => {
    for (const mode of ['classic', 'solar', 'horizon'] as const) {
      for (const pick of handpickedPresets(mode).filter((pick) => pick.rules.mayhem > 0)) {
        expect(pick.rules.mayhem).toBeGreaterThan(0);
        expect(samePick(matchingHandpicked(pick.rules, mode), pick)).toBe(true);
        expect(matchingHandpicked({ ...pick.rules, rounds: 15 }, mode)).toBeUndefined();
        expect(matchingHandpicked({ ...pick.rules, mayhem: pick.rules.mayhem === 3 ? 2 : 3 }, mode)).toBeUndefined();
      }
    }
  });

  it('clears the selection when edited while ignoring inactive rules and room preferences', () => {
    // Horizon Shadow fires at a fixed power, so a cap is inactive; Escape Velocity is capped, so its cap counts.
    const pick = handpickedPresets('horizon').find(({ id }) => id === 'horizonShadow')!;
    expect(matchingHandpicked({ ...pick.rules, maxPower: 30, simultaneousShots: true, betting: true }, 'horizon')?.id).toBe(pick.id);
    expect(matchingHandpicked({ ...pick.rules, shotTime: 60 }, 'horizon')).toBeUndefined();
    const capped = handpickedPresets('horizon').find(({ id }) => id === 'escapeVelocity')!;
    expect(matchingHandpicked({ ...capped.rules, maxPower: 30 }, 'horizon')).toBeUndefined();
    const first = handpickedPresets('classic')[2];
    first.rules.powerUpKinds.pop();
    expect(handpickedPresets('classic')[2].rules.powerUpKinds).toHaveLength(4);
  });
});

describe('anomaly combinations', () => {
  it('rotate through today\'s pick of every mode, all ships at once, and are found again from their rules', () => {
    const expected = {
      pinballKing: ['trickShots', 'pinball'], supernova: ['fuse', 'fusion'], bigBang: ['fuse', 'fusion', 'unstable'],
      theCollapse: ANOMALIES.filter((anomaly) => anomaly !== 'darkMatter'), chainReaction: ['pinball', 'unstable'], secondChance: ['trickShots', 'whiteHole'],
      blackout: ['darkMatter'], echolocation: ['pinball', 'darkMatter'], blindFuse: ['fuse', 'darkMatter'],
    };
    // Classic has all three Dark Matter picks; Solar and Horizon two each, or their anomaly days would meet.
    const without = { classic: [], solar: ['echolocation'], horizon: ['blindFuse'] } as Record<string, string[]>;
    for (const mode of ['classic', 'solar', 'horizon'] as const) {
      const picks = handpickedPresets(mode);
      const ids = Object.keys(expected).filter((id) => !without[mode].includes(id));
      for (const [id, anomalies] of Object.entries(expected).filter(([id]) => ids.includes(id))) {
        const pick = picks.find((candidate) => candidate.id === id)!;
        expect(pick.rules.anomalies, `${mode}/${id}`).toEqual(anomalies);
        expect(pick.rules.simultaneousShots).toBe(true);
        expect(samePick(matchingHandpicked(pick.rules, mode), pick)).toBe(true);
      }
      // Only those play by anomalies; switching one off makes them no pick at all.
      expect(picks.filter((pick) => pick.rules.anomalies.length).map((pick) => pick.id).sort()).toEqual(ids.sort());
      const bigBang = picks.find((pick) => pick.id === 'bigBang')!;
      expect(matchingHandpicked({ ...bigBang.rules, anomalies: ['fuse', 'fusion'] }, mode)).toBeUndefined();
    }
  });

  it('gives White Hole combinations black-hole pickups in every mode and keeps Big Bang explosive', () => {
    for (const mode of ['classic', 'solar', 'horizon'] as const) {
      const picks = handpickedPresets(mode);
      for (const id of ['theCollapse', 'secondChance']) {
        const pick = picks.find((p) => p.id === id)!;
        expect(pick.rules.powerUps).toBe(true);
        expect(pick.rules.powerUpKinds).toContain('blackhole');
      }
      const bang = picks.find((p) => p.id === 'bigBang')!;
      expect(bang.rules.powerUpKinds).toEqual(['splitter']);
      expect(bang.rules.anomalies).not.toContain('whiteHole');
      const collapse = picks.find((p) => p.id === 'theCollapse')!;
      collapse.rules.anomalies.pop();
      expect(handpickedPresets(mode).find((p) => p.id === 'theCollapse')!.rules.anomalies).toEqual(ANOMALIES.filter((anomaly) => anomaly !== 'darkMatter'));
      // All of them at once, and in the dark too, would be too much.
      expect(collapse.rules.anomalies).not.toContain('darkMatter');
    }
  });

  it('names every anomaly recommendation and describes its mode in both languages', () => {
    const before = getLang();
    try {
      for (const language of ['de', 'en'] as const) {
        setLang(language);
        for (const mode of ['classic', 'solar', 'horizon'] as const) {
          for (const pick of handpickedPresets(mode).filter((p) => p.rules.anomalies.length)) {
            expect(pickName(pick)).not.toContain('preset.pick.');
            expect(pickHint(pick)).not.toContain('preset.pick.');
            expect(pickHint(pick).length).toBeGreaterThan(10);
          }
        }
      }
      setLang('de'); expect(t('preset.pick.theCollapse')).toBe('Der Kollaps');
      setLang('en'); expect(t('preset.pick.theCollapse')).toBe('The Collapse');
    } finally { setLang(before); }
  });

  it('never take over today\'s pick of every mode at once', () => {
    const modes = ['classic', 'solar', 'horizon'] as const;
    for (let i = 0; i < 180; i++) {
      const day = new Date(Date.UTC(2026, 10, 7 + i)).toISOString().slice(0, 10);
      const anomalous = modes.filter((mode) => pickOfTheDay(mode, day).rules.anomalies.length > 0);
      expect(anomalous.length, day).toBeLessThan(modes.length);
    }
  });

  it('are no regular presets: those play without anomalies', () => {
    for (const mode of ['classic', 'solar', 'horizon'] as const) {
      for (const preset of presetsForMode(mode)) expect(presetRules(preset, mode).anomalies, `${mode}/${preset}`).toEqual([]);
    }
  });
});

describe('the rules of extensions in the presets', () => {
  const rule = { id: 'my-ext:drag', kind: 'choice' as const, default: 'none', options: ['none', 'light', 'heavy'], label: { de: 'Luft', en: 'Air' }, hint: { de: 'x', en: 'x' }, group: 'shots' as const };

  it('count: a game with a rule of an extension changed is no longer a preset, and is again once put back', () => {
    expect(registerRule(rule)).toBe(true);
    try {
      const rules = presetRules('simultaneous', 'classic');
      expect(matchingPreset(rules, 'classic')).toBe('simultaneous');
      const heavy = { ...rules, extra: { 'my-ext:drag': 'heavy' } };
      expect(matchingPreset(heavy, 'classic')).toBeUndefined();
      expect(changedExtraRules(heavy, rules, 'classic').map((r) => r.id)).toEqual(['my-ext:drag']);
      expect(changedExtraRules(rules, rules, 'classic')).toEqual([]);
      // A value that is the default is the same as none at all.
      expect(changedExtraRules({ ...rules, extra: { 'my-ext:drag': 'none' } }, rules, 'classic')).toEqual([]);
    } finally {
      unregisterRule(rule.id);
    }
  });

  it('are not counted in a mode the rule does not exist in', () => {
    expect(registerRule({ ...rule, modes: ['horizon'] })).toBe(true);
    try {
      const rules = presetRules('standard', 'classic');
      expect(changedExtraRules({ ...rules, extra: { 'my-ext:drag': 'heavy' } }, rules, 'classic')).toEqual([]);
    } finally {
      unregisterRule(rule.id);
    }
  });
});
