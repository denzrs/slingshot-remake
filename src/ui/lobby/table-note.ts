import { pick, t } from '../../platform/i18n';
import type { TableCuts } from '../../net/net';
import { anomalyName } from '../../render/anomaly-art';
import { ruleDefinition } from '../../data/extraRules';
import { bonusName } from '../../game/bonuses';
import type { AnyBonus } from '../../sim/config';
import { powerUpName } from '../../render/powerup-art';
import type { AnyAnomaly } from '../../sim/anomalies';
import type { AnyPowerUp } from '../../sim/powerups';
import { h } from '../dom';

/** More names than this are cut to the first ones and a count: a full room must not turn the note into a list. */
const NAMES_SHOWN = 3;

function listOf(names: readonly string[], and: string): string {
  const shown = names.slice(0, NAMES_SHOWN);
  if (names.length > NAMES_SHOWN) return `${shown.join(', ')} ${and} ${t('table.cut.more', { n: names.length - NAMES_SHOWN })}`;
  if (shown.length < 2) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} ${and} ${shown[shown.length - 1]}`;
}

/**
 * What the lobby tells the room when the table cannot play all of the host's choice: one calm line for each set of people who lack
 * something, naming what falls away. Kinds this client does not know are shown by their id. Empty when nothing is cut.
 */
export function tableNotes(table: TableCuts | undefined): string[] {
  if (!table) return [];
  const and = t('table.cut.and');
  const cuts = [
    ...(table.powerUps ?? []).map((cut) => ({ name: powerUpName(cut.kind as AnyPowerUp), lacking: cut.lacking })),
    ...(table.anomalies ?? []).map((cut) => ({ name: anomalyName(cut.kind as AnyAnomaly), lacking: cut.lacking })),
    // A rule of an extension this client does not have is shown by its id.
    ...(table.rules ?? []).map((cut) => ({ name: (ruleDefinition(cut.kind) ? pick(ruleDefinition(cut.kind)!.label) : cut.kind), lacking: cut.lacking })),
    // Extras nobody chose: they play when everybody has them. A planet style or sun kind is shown by its id.
    ...(table.bonuses ?? []).map((cut) => ({ name: bonusName(cut.kind as AnyBonus), lacking: cut.lacking })),
    ...(table.planetStyles ?? []).map((cut) => ({ name: cut.kind, lacking: cut.lacking })),
    ...(table.sunKinds ?? []).map((cut) => ({ name: cut.kind, lacking: cut.lacking })),
  ].filter((cut) => cut.lacking.length > 0);
  const groups = new Map<string, { names: string[]; lacking: string[] }>();
  for (const cut of cuts) {
    const key = cut.lacking.join('\n');
    const group = groups.get(key) ?? { names: [], lacking: cut.lacking };
    group.names.push(cut.name);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) =>
    t(group.names.length === 1 ? 'table.cut.one' : 'table.cut.many', { kinds: listOf(group.names, and), who: listOf(group.lacking, and) }),
  );
}

/** The note under the power-ups and anomalies of the briefing: hidden, and taking no room, while nothing is cut. */
export function tableNote(): { el: HTMLElement; show: (table: TableCuts | undefined) => void } {
  const el = h('p.briefing__table-note', { role: 'status', hidden: '' });
  let shown = '';
  const show = (table: TableCuts | undefined): void => {
    const lines = tableNotes(table);
    const key = lines.join('\n');
    el.hidden = !lines.length;
    if (key === shown) return;
    shown = key;
    el.replaceChildren(...lines.map((line) => h('span.briefing__table-line', null, line)));
  };
  return { el, show };
}
