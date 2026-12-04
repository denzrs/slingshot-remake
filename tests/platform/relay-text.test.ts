import { afterEach, describe, expect, it } from 'vitest';
import { getLang, relayText, setLang } from '../../src/platform/i18n';

const startLang = getLang();
afterEach(() => setLang(startLang));

describe('what the relay says that a player can run into', () => {
  const said = [
    'This game uses power-ups, anomalies or rules your version does not have',
    'This game mode needs an extension your version does not have',
    'Somebody in this room does not have the extension of that game mode',
    'That symbol is not one your game has',
    'Too many requests – try again shortly',
    'You are already in a room',
    'Game has already started',
  ];

  it('is told in the player\'s language, not as the relay wrote it', () => {
    for (const lang of ['de', 'en'] as const) {
      setLang(lang);
      for (const message of said) expect(relayText(message), `${lang}: ${message}`).not.toBe(message);
    }
    setLang('de');
    expect(relayText('Game has already started')).toBe('Das Spiel läuft schon.');
  });

  it('leaves a message it does not know as it is', () => {
    expect(relayText('Something new')).toBe('Something new');
  });
});
