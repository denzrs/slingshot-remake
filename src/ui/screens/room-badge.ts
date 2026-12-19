import { t } from '../../platform/i18n';
import type { MenuItem } from '../menu/menu';
import { modeName } from '../menu/mode-name';
import { keepRoomBadge, keepRoomInMenu, onlineRoom } from '../lobby/keep-room';
import { roomIcon } from '../room/roomLook';
import type { App } from './app';

/**
 * What the badge in the title screen's header stands for: the room the player waits in, when the build keeps it while they browse the menu
 * (`setKeepRoomInMenu`) and it is not a tournament's. Null otherwise.
 */
export function badgeRoom() {
  const room = keepRoomInMenu() ? onlineRoom() : null;
  return room && room.waiting && !room.tournament ? room : null;
}

/** A key that changes when the badge looks different: the title screen is built again for it. */
export const badgeKey = (): string => {
  const room = badgeRoom();
  return room ? `${room.id}|${room.name}|${room.symbol}|${room.color}|${room.gameMode}` : '';
};

/**
 * The small badge in the header of the title screen, "Im Raum · <room name>" with the room's symbol and colour, which opens the lobby on the
 * room view. It stands in the focus order of the header, with the level and settings buttons. Null when there is no room to come back to.
 */
export function roomBadge(app: App, onRoomPage: () => boolean = () => false): MenuItem | null {
  const room = badgeRoom();
  if (!room) return null;
  const header = keepRoomBadge() === 'header';
  return {
    kind: 'action',
    section: 'room',
    className: 'launcher__room-badge',
    label: t('launcher.inRoom', { name: room.name }),
    // A badge in the header names the game as well as the room.
    ...(header ? { hint: modeName(room.gameMode) } : {}),
    icon: () => roomIcon(room.symbol, room.color),
    // The page that shows the room has no way back to it.
    hidden: () => !badgeRoom() || (header && onRoomPage()),
    run: () => app.openLobby(),
  };
}

/**
 * The same way back as an entry of the rail on the left, for a window wide enough to have one (a phone has the badge in the header). It
 * stands first among the small entries under the halves, and is hidden when there is no room to come back to.
 */
export function roomRailItem(app: App): MenuItem {
  const room = badgeRoom();
  return {
    kind: 'action',
    section: 'navigation',
    className: 'launcher__room-nav',
    label: room ? t('launcher.inRoomShort') : '',
    hint: room?.name ?? '',
    hidden: () => !badgeRoom(),
    run: () => app.openLobby(),
  };
}
