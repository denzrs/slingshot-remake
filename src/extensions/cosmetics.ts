import { registerAvatar, type AvatarDefinition } from '../data/avatars';
import { isExtensionName, pathProblems } from '../data/cosmetics';
import { registerBadge, type BadgeDefinition } from '../data/badges';
import { registerEmblem, type EmblemDefinition } from '../data/emblems';
import { registerRoomColor, registerRoomSymbol } from '../data/roomLook';
import type { Extension } from './types';

const LOCAL = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type Kind = 'avatars' | 'emblems' | 'roomSymbols' | 'roomColors' | 'badges';
const WHAT: Record<Kind, string> = { avatars: 'avatar', emblems: 'emblem', roomSymbols: 'room symbol', roomColors: 'room colour', badges: 'badge' };

/** What is wrong with the avatars, emblems, room symbols, room colours and badges an extension brings, as a sentence each; empty when they are fine. */
export function cosmeticProblems(extension: Extension): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const kind of Object.keys(WHAT) as Kind[]) {
    for (const item of extension[kind] ?? []) {
      const label = `${WHAT[kind]} ${item.id}`;
      if (!LOCAL.test(item.id ?? '') || !isExtensionName(`${extension.id}:${item.id}`)) problems.push(`${label} is not lower case letters, digits and hyphens`);
      if (seen.has(`${kind}:${item.id}`)) problems.push(`${label} is listed twice`);
      seen.add(`${kind}:${item.id}`);
      if (!item.name?.de?.trim() || !item.name?.en?.trim()) problems.push(`${label} needs a name in both languages`);
      if (item.available !== undefined && typeof item.available !== 'function') problems.push(`${label}: available must be a function`);
      if ('paths' in item) for (const problem of pathProblems(item.paths)) problems.push(`${label}: ${problem}`);
      // A badge may leave its colour out (it takes the player's); a room colour is nothing without one.
      const color = 'color' in item ? item.color : undefined;
      if ((kind === 'roomColors' || color !== undefined) && !/^#[0-9a-f]{6}$/i.test(String(color ?? ''))) problems.push(`${label} needs a colour as #rrggbb`);
    }
  }
  return problems;
}

/** Adds the avatars, emblems, room symbols, room colours and badges of an extension, named `<extension id>:<id>`. One that cannot be added is named on the console and left out. */
export function registerExtensionCosmetics(extension: Extension): void {
  const left = (kind: Kind, id: string, problems: string[]) => {
    if (problems.length) console.error(`Extension ${extension.id}: the ${WHAT[kind]} ${id} was left out. ${problems.join(' ')}`);
  };
  for (const { id, ...rest } of extension.avatars ?? []) left('avatars', id, registerAvatar({ ...rest, id: `${extension.id}:${id}` } as AvatarDefinition));
  for (const { id, ...rest } of extension.badges ?? []) left('badges', id, registerBadge({ ...rest, id: `${extension.id}:${id}` } as BadgeDefinition));
  for (const { id, ...rest } of extension.emblems ?? []) left('emblems', id, registerEmblem({ ...rest, id: `${extension.id}:${id}` } as EmblemDefinition));
  for (const { id, ...rest } of extension.roomSymbols ?? []) left('roomSymbols', id, registerRoomSymbol({ ...rest, id: `${extension.id}:${id}` }));
  for (const { id, ...rest } of extension.roomColors ?? []) left('roomColors', id, registerRoomColor({ ...rest, id: `${extension.id}:${id}` }));
}
