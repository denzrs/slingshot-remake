import { badgeDefinition } from '../../data/badges';
import { pick } from '../../platform/i18n';
import { h } from '../menu/menu';
import { pathSvg } from './avatars';

/** A seat's badge for a page, named for those who cannot see it; null for none, and for one this client does not have. */
export function badgeIcon(badge: string | null | undefined, playerColor: string): HTMLElement | null {
  const definition = badgeDefinition(badge);
  if (!definition) return null;
  const name = pick(definition.name);
  const icon = h('span.player-badge', { role: 'img', 'aria-label': name, title: name }, pathSvg(definition.paths));
  icon.style.color = definition.color ?? playerColor;
  return icon;
}
