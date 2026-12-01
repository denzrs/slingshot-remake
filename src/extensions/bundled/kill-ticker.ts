import type { KillRecord } from '../../game';
import { getLang, type Lang } from '../../platform/i18n';
import { defineExtension } from '../registry';
import { localized } from '../text';
import type { LocalText, PlayerInfo } from '../types';
import './kill-ticker.css';

/**
 * Example of an observer: a ticker of who took whom, in the corner of the field, like an overlay on a stream. It listens
 * to the match's `kill` events and shows a line for a few seconds. It reads the match and never changes it, so it can
 * run in any game, online too. Switch it on with `?ext=kill-ticker`.
 */

const LINES = 5;
const SHOWN_MS = 6000;

const SELF: LocalText = { de: 'hat sich selbst getroffen', en: 'hit themselves' };
const LOST: LocalText = { de: 'ist verloren gegangen', en: 'was lost' };
const TOOK: LocalText = { de: 'trifft', en: 'takes' };

interface Segment {
  text: string;
  color?: string;
}

/** The words of one ticker line: who did it, what happened, and who it happened to. */
export function tickerSegments(record: Pick<KillRecord, 'killer' | 'victim' | 'self'>, players: readonly PlayerInfo[], lang: Lang): Segment[] {
  const victim = players[record.victim];
  if (!victim) return [];
  const killer = record.killer === null ? undefined : players[record.killer];
  if (record.self || record.killer === record.victim) {
    return [{ text: victim.name, color: victim.color }, { text: localized(SELF, lang) }];
  }
  if (!killer) return [{ text: victim.name, color: victim.color }, { text: localized(LOST, lang) }];
  return [{ text: killer.name, color: killer.color }, { text: localized(TOOK, lang) }, { text: victim.name, color: victim.color }];
}

export default defineExtension({
  id: 'kill-ticker',
  title: { de: 'Abschuss-Ticker', en: 'Kill ticker' },
  description: {
    de: 'Zeigt in der Ecke des Spielfelds, wer wen getroffen hat.',
    en: 'Shows in a corner of the field who took whom.',
  },
  optIn: true,
  observe({ match, overlay }) {
    overlay.classList.add('kill-ticker');
    const timers = new Set<number>();
    match.on((event) => {
      if (event.type !== 'kill') return;
      const line = document.createElement('div');
      line.className = 'kill-ticker__line';
      for (const segment of tickerSegments(event.record, match.players(), getLang())) {
        const part = document.createElement('span');
        part.textContent = segment.text;
        if (segment.color) part.style.color = segment.color;
        line.append(part, ' ');
      }
      overlay.append(line);
      while (overlay.children.length > LINES) overlay.firstElementChild?.remove();
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        line.remove();
      }, SHOWN_MS);
      timers.add(timer);
    });
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  },
});
