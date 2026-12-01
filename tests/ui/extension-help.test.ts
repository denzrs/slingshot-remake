import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExtensionHost } from '../../src/extensions/host';
import { enabledExtensions, problemsWith } from '../../src/extensions/registry';
import type { Extension } from '../../src/extensions/types';
import { registerAnomalyLook, unregisterAnomalyLook } from '../../src/render/anomaly-art';
import { registerPowerUpLook, unregisterPowerUpLook } from '../../src/render/powerup-art';
import { registerAnomaly, unregisterAnomaly } from '../../src/sim/anomalies';
import { registerPowerUp, unregisterPowerUp, type ExtraPowerUp } from '../../src/sim/powerups';
import { imageAllowed, hasExtensionHelp, helpSection, helpSections, HELP_LIMITS, kindHelp, resetExtensionHelp, type PreviewHook } from '../../src/ui/screens/extension-help';
import { rulesOf } from '../../src/data/roomRules';
import { DEFAULT_SETTINGS } from '../../src/data/settings';
import { ruleItems } from '../../src/ui/menu/rules';
import { buildDemo } from '../../src/ui/screens/tutorial-preview';
import type { App } from '../../src/ui/screens';

const both = (text: string) => ({ de: text, en: text });
const symbol = () => {};

/** A power-up that lets a shot through planets, as the ghost shot does. */
const ghost = (extra: Partial<NonNullable<Extension['powerUps']>[number]> = {}): NonNullable<Extension['powerUps']>[number] => ({
  id: 'ghost', weight: 1, name: both('Ghost'), color: '#c9b8ff', symbol, mechanic: { hit: (_shot, contact) => contact.kind === 'planet' }, ...extra,
});
const extension = (extra: Partial<Extension> = {}): Extension => ({ id: 'demo', title: both('Demo'), description: both('Demo'), powerUps: [ghost()], ...extra });

afterEach(() => {
  resetExtensionHelp();
  unregisterPowerUp('demo:ghost');
  unregisterPowerUpLook('demo:ghost');
  unregisterAnomaly('demo:wind');
  unregisterAnomalyLook('demo:wind');
  vi.restoreAllMocks();
});

describe('what the help of an extension may be', () => {
  it('is optional: an extension without any is fine, and the game has none by itself', () => {
    expect(problemsWith(extension())).toEqual([]);
    expect(hasExtensionHelp()).toBe(false);
    expect(helpSections()).toEqual([]);
  });

  it('takes a text in both languages, plain, no longer than the limit', () => {
    const power = (help: unknown) => problemsWith(extension({ powerUps: [ghost({ help: help as never })] }));
    expect(power(both('Flies through planets.'))).toEqual([]);
    expect(power({ de: 'nur deutsch', en: '' })).toHaveLength(1);
    expect(power(both('x'.repeat(HELP_LIMITS.kindText + 1)))[0]).toMatch(/longer than/);
    expect(power(both('**bold** text'))[0]).toMatch(/no markup/);
    expect(power(both('a [link](http://x.y)'))[0]).toMatch(/no markup/);
    expect(power(both('a <b>tag</b>'))[0]).toMatch(/no markup/);
    expect(power(both('x < y and y > z'))).toEqual([]);
  });

  it('needs a preview that is a function', () => {
    expect(problemsWith(extension({ powerUps: [ghost({ preview: 3 as never })] }))[0]).toMatch(/preview is not a function/);
  });

  it('checks the pages: ids, limits, one preview, images of the bundle only, previews of its own kinds', () => {
    const page = (body: unknown[], id = 'one') => ({ id, title: both('Title'), body }) as never;
    const para = { kind: 'paragraph', text: both('Text.') };
    expect(problemsWith(extension({ helpPages: [page([para, { kind: 'list', items: [both('a'), both('b')] }, { kind: 'image', url: '/assets/x.png', alt: both('x') }, { kind: 'preview', powerUp: 'ghost' }])] }))).toEqual([]);
    const bad = (body: unknown[], id?: string) => problemsWith(extension({ helpPages: [page(body, id)] })).join(' | ');
    expect(bad([para], 'Bad Id')).toMatch(/id is not lower case/);
    expect(bad([])).toMatch(/needs a body/);
    expect(bad([{ kind: 'image', url: 'https://example.com/x.png', alt: both('x') }])).toMatch(/not an address on the web/);
    expect(bad([{ kind: 'image', url: '//example.com/x.png', alt: both('x') }])).toMatch(/not an address on the web/);
    expect(bad([{ kind: 'image', url: 'javascript:alert(1)', alt: both('x') }])).toMatch(/not an address on the web/);
    expect(bad([{ kind: 'image', url: '/assets/x.png', alt: { de: 'x', en: '' } }])).toMatch(/needs both languages/);
    expect(bad([{ kind: 'preview' }, { kind: 'preview' }])).toMatch(/more than one preview/);
    expect(bad([{ kind: 'preview', powerUp: 'nope' }])).toMatch(/does not have/);
    expect(bad([{ kind: 'preview', anomaly: 'nope' }])).toMatch(/does not have/);
    expect(bad([{ kind: 'list', items: [] }])).toMatch(/one to 8 items/);
    expect(bad([{ kind: 'video' }])).toMatch(/a block is a paragraph/);
    expect(bad(Array.from({ length: HELP_LIMITS.blocks + 1 }, () => para))).toMatch(/more than 12 blocks/);
    expect(problemsWith(extension({ helpPages: Array.from({ length: HELP_LIMITS.pages + 1 }, (_, i) => ({ id: `p${i}`, title: both('T'), body: [para] })) as never }))[0]).toMatch(/more than 6 pages/);
    const twice = problemsWith(extension({ helpPages: [page([para], 'same'), page([para], 'same')] })).join(' | ');
    expect(twice).toMatch(/taken by another page/);
  });

  it('leaves an extension with broken help out, like any other broken one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(enabledExtensions([extension({ powerUps: [ghost({ help: both('<b>x</b>') })] })])).toEqual([]);
  });

  it('knows which images an extension may bring', () => {
    expect(imageAllowed('/assets/kind.png')).toBe(true);
    expect(imageAllowed('./kind.png')).toBe(true);
    expect(imageAllowed('data:image/png;base64,AAAA')).toBe(true);
    expect(imageAllowed('data:text/html;base64,AAAA')).toBe(false);
    expect(imageAllowed('http://x.y/a.png')).toBe(false);
    expect(imageAllowed('')).toBe(false);
    expect(imageAllowed(5)).toBe(false);
  });
});

describe('the host puts the help where the help screen reads it', () => {
  it('registers a power-up\'s and an anomaly\'s text and scene, the pages with their ids qualified, and the mode with a button', () => {
    const preview: PreviewHook = () => {};
    const play = vi.fn();
    const ext = extension({
      powerUps: [ghost({ help: both('Through planets.'), preview })],
      anomalies: [{ id: 'wind', name: both('Wind'), hint: both('Blows.'), color: '#7fd6c2', symbol, help: both('Pushes.') }],
      helpPages: [{ id: 'how', title: both('How'), body: [{ kind: 'paragraph', text: both('Text.') }, { kind: 'preview', powerUp: 'ghost' }] }],
      mode: { hint: both('A match.'), create: () => { play(); throw new Error('stop'); } },
    });
    const startMatch = vi.fn();
    const host = new ExtensionHost({ app: { startMatch } as unknown as App, extensions: [ext] });
    host.start();
    expect(kindHelp('powerUp', 'demo:ghost')?.help.en).toBe('Through planets.');
    expect(kindHelp('powerUp', 'demo:ghost')?.preview).toBe(preview);
    expect(kindHelp('anomaly', 'demo:wind')?.help.en).toBe('Pushes.');
    expect(kindHelp('powerUp', 'preview')).toBeUndefined();
    const section = helpSection('demo')!;
    expect(section.pages.map((p) => p.id)).toEqual(['how']);
    expect(section.pages[0].body[1]).toMatchObject({ kind: 'preview', powerUp: 'demo:ghost' });
    expect(section.mode?.hint.en).toBe('A match.');
    section.mode!.play();
    expect(startMatch).toHaveBeenCalledTimes(1);
  });

  it('adds nothing for an extension that has no help of any kind and no mode', () => {
    new ExtensionHost({ app: {} as App, extensions: [extension()] }).start();
    expect(helpSections()).toEqual([]);
    expect(kindHelp('powerUp', 'demo:ghost')).toBeUndefined();
  });
});

describe('the scene of an extension\'s power-up or anomaly', () => {
  const lastEnd = (demo: ReturnType<typeof buildDemo>, index: number) => demo.flights[index].end?.kind;

  function lay(): void {
    registerPowerUp({ id: 'demo:ghost' as ExtraPowerUp, weight: 1, mechanic: { hit: (_shot, contact) => contact.kind === 'planet' } });
    registerPowerUpLook('demo:ghost' as ExtraPowerUp, { color: '#c9b8ff', symbol, name: both('Ghost') });
  }

  it('flies a plain shot and one that carries the power-up, in the game\'s physics, by default', () => {
    lay();
    const demo = buildDemo('powerups', 'demo:ghost');
    expect(demo.kind).toBe('extension');
    expect(demo.flights).toHaveLength(2);
    expect(demo.flights[0].dashed).toBe(true);
    expect(demo.labels?.map((l) => l.label)).toHaveLength(2);
  });

  it('lets the script place the ships and planets and say which shots to fly, and the rider acts in its shots only', () => {
    lay();
    const script: PreviewHook = (scene) => {
      scene.ships({ x: 130, y: 400 }, { x: 1150, y: 400 });
      scene.planet(640, 400, 70);
      scene.shot({ angle: 0, power: 50, plain: true });
      scene.shot({ angle: 0, power: 50 });
    };
    const demo = buildDemo('extension', 'demo:ghost', undefined, undefined, script);
    expect(lastEnd(demo, 0)).toBe('planet');
    expect(lastEnd(demo, 1)).toBe('ship');
    expect(demo.flights[1].startTime).toBeGreaterThan(demo.flights[0].startTime);
  });

  it('flies a shot of an anomaly under it', () => {
    registerAnomaly({ id: 'demo:wind', mechanic: { force: (_shot, pull) => { pull.ay += 400; } } });
    registerAnomalyLook('demo:wind', { color: '#7fd6c2', symbol, name: both('Wind'), hint: both('Blows.') });
    const script: PreviewHook = (scene) => {
      scene.ships({ x: 130, y: 400 }, { x: 1150, y: 400 });
      scene.shot({ angle: 0, power: 50, plain: true });
      scene.shot({ angle: 0, power: 50 });
    };
    const demo = buildDemo('extension', undefined, undefined, 'demo:wind', script);
    const plainY = demo.flights[0].points.at(-1)!.y;
    const windY = demo.flights[1].points.at(-1)!.y;
    expect(Math.abs(windY - plainY)).toBeGreaterThan(20);
  });

  it('keeps a scene a miniature: limits on ships, planets and shots, and the inside of the field', () => {
    lay();
    const script: PreviewHook = (scene) => {
      scene.ships(...Array.from({ length: 9 }, (_, i) => ({ x: -500 + i * 400, y: 9999 })));
      for (let i = 0; i < 20; i++) scene.planet(i * 100, 400, 9999);
      for (let i = 0; i < 20; i++) scene.shot({ angle: NaN, power: 9999, from: 77 });
    };
    const demo = buildDemo('extension', 'demo:ghost', undefined, undefined, script);
    expect(demo.world.ships).toHaveLength(4);
    expect(demo.world.planets.length).toBeLessThanOrEqual(6);
    expect(demo.flights).toHaveLength(6);
    for (const ship of demo.world.ships) {
      expect(ship.x).toBeGreaterThanOrEqual(20);
      expect(ship.y).toBeLessThanOrEqual(780);
    }
  });

  it('falls back to the generic scene when the script throws or shoots nothing', () => {
    lay();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const thrown = buildDemo('powerups', 'demo:ghost', undefined, undefined, () => { throw new Error('boom'); });
    expect(thrown.flights).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
    const throwing = buildDemo('extension', 'demo:ghost', undefined, undefined, () => { throw new Error('boom'); });
    expect(throwing.flights).toHaveLength(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(buildDemo('extension', 'demo:ghost', undefined, undefined, () => {}).flights).toHaveLength(2);
  });

  it('is the same for the game\'s own kinds as before: no extension scene', () => {
    expect(buildDemo('powerups', 'teleport').kind).toBe('powerups');
    expect(buildDemo('anomalies', undefined, undefined, 'fuse').kind).toBe('anomalies');
  });
});

describe('the rules page lists what extensions add', () => {
  it('has a tile for each power-up and anomaly of an extension, with its name, colour and (anomalies) hint', () => {
    registerPowerUp({ id: 'demo:ghost' as ExtraPowerUp, weight: 1 });
    registerPowerUpLook('demo:ghost' as ExtraPowerUp, { color: '#c9b8ff', symbol, name: both('Ghost') });
    registerAnomaly({ id: 'demo:wind' });
    registerAnomalyLook('demo:wind', { color: '#7fd6c2', symbol, name: both('Wind'), hint: both('Blows.') });
    const source = { get: () => rulesOf({ ...DEFAULT_SETTINGS }), patch: () => {} };
    const tiles = (key: string) => (ruleItems('classic', source).find((row) => row.key === key)!.item as unknown as { tiles: { value: string; label: string; color: string; hint?: string }[] }).tiles;
    expect(tiles('powerUpKinds').find((tile) => tile.value === 'demo:ghost')).toMatchObject({ label: expect.stringMatching(/ghost/i), color: '#c9b8ff' });
    expect(tiles('anomalies').find((tile) => tile.value === 'demo:wind')).toMatchObject({ label: 'Wind', color: '#7fd6c2', hint: 'Blows.' });
  });
});
