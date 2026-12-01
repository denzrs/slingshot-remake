import './dev-toggles.css';
import type { Match } from '../game';
import { t } from '../platform/i18n';

/**
 * `?preview=bets-live|fans-live`: a bar of buttons that shows the match through somebody else's eyes, a ship's or a
 * spectator's. The match goes on as it is; only who this screen is changes, so you see what they see (a player still
 * in sees no pods), and bet, root and cheer as them. The pretend players leave whoever you are to you.
 */
export function mountViewSwitch(match: Match): void {
  const bar = document.createElement('div');
  bar.className = 'dev-views';
  const title = document.createElement('span');
  title.className = 'dev-views__title';
  title.textContent = t('dev.preview.viewAs');
  bar.append(title);

  const views: { button: HTMLButtonElement; player: number | null; seat: number | null }[] = [];
  const add = (label: string, player: number | null, seat: number | null) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      match.viewer = player;
      match.spectatorId = seat;
      refresh();
    });
    bar.append(button);
    views.push({ button, player, seat });
  };
  for (const p of match.players) add(p.name, p.id, null);
  const watcher = match.crowd.seats[0];
  if (watcher) add(t('dev.preview.stands', { name: watcher.name }), null, watcher.id);

  /** Who this screen is, and who of them is still in the round. */
  const refresh = () => {
    for (const { button, player, seat } of views) {
      button.classList.toggle('is-active', seat !== null ? match.spectatorId === seat : !match.spectating && match.viewer === player);
      button.classList.toggle('is-out', player !== null && !match.players[player].alive);
    }
  };
  refresh();
  setInterval(refresh, 300);
  document.body.append(bar);
}
