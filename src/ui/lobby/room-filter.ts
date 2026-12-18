import { t } from '../../platform/i18n';
import type { LobbyRoom } from '../../net/net';
import { h } from '../menu/menu';
import { modeName } from '../menu/mode-name';
import { filterChips, type RoomFilter } from './lock';

/** What the chips of a filtered lobby need: the chip that is chosen, and what choosing another does. */
export interface RoomFilterSource {
  chosen(): RoomFilter;
  choose(value: RoomFilter): void;
}

/** The row of chips above the room list of a filtered lobby: "All" and one per game mode, each with the number of rooms it shows. */
export interface RoomFilterRow {
  el: HTMLElement;
  /** Draws the chips again for these rooms (all the relay listed), the chosen one pressed. */
  paint(rooms: LobbyRoom[]): void;
}

export function createRoomFilter(source: RoomFilterSource | null, onChoose: () => void = () => {}): RoomFilterRow {
  const el = h('div.online-rooms__filter', { role: 'group', 'aria-label': t('multiplayer.filter') });
  el.hidden = !source;
  return {
    el,
    paint: (rooms) => {
      if (!source) return;
      const chosen = source.chosen();
      el.replaceChildren(...filterChips(rooms).map(({ value, count }) => {
        const chip = h('button.lobby__chip', { type: 'button', 'aria-pressed': String(value === chosen) },
          value === 'all' ? t('multiplayer.filterAll') : modeName(value), h('span.lobby__chip-count', null, String(count)));
        chip.addEventListener('click', () => {
          if (value === source.chosen()) return;
          onChoose();
          source.choose(value);
        });
        return chip;
      }));
    },
  };
}
