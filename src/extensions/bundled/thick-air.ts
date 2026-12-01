import { defineExtension } from '../registry';

/**
 * Example of a rule: thick air. A rule is a switch, a choice or a set that the rules page lists beside the game's own and that a room
 * is played by (`rules`). This one is a choice, "no / light / heavy", and what it does is a `drag` mechanic: every step slows a shot a
 * little, more where the air is heavy. The mechanic acts in every shot of a match whose rules give the rule a value other than its
 * default, which is `none`; it reads that value from `shot.rules.extraRules`. The CPUs plan their shots with the same physics, so they allow for it.
 *
 * Switch it on with `?ext=thick-air`. An online room has it only when the relay has been told about the rule
 * (`EXTRA_RULES=thick-air:drag=choice:none|light|heavy`) and every client at the table has the extension; otherwise the table plays
 * without it.
 */

/** How much of its speed a shot loses in a second, by the rule's value. */
const LOSS_PER_SECOND: Record<string, number> = { light: 0.15, heavy: 0.4 };

/** The simulation's step, in seconds. */
const STEP = 1 / 240;

export default defineExtension({
  id: 'thick-air',
  title: { de: 'Dicke Luft', en: 'Thick air' },
  description: {
    de: 'Eine Regel: Die Luft bremst jeden Schuss, schwach oder stark.',
    en: 'A rule: the air slows every shot, a little or a lot.',
  },
  optIn: true,
  rules: [
    {
      id: 'drag',
      kind: 'choice',
      default: 'none',
      options: ['none', 'light', 'heavy'],
      optionLabels: {
        none: { de: 'Aus', en: 'Off' },
        light: { de: 'Dünn', en: 'Thin' },
        heavy: { de: 'Dick', en: 'Thick' },
      },
      label: { de: 'Luftwiderstand', en: 'Air drag' },
      hint: { de: 'Die Luft bremst jeden Schuss auf seinem Flug.', en: 'The air slows every shot on its flight.' },
      group: 'shots',
      mechanic: {
        drag: (shot) => {
          const loss = LOSS_PER_SECOND[String(shot.rules.extraRules?.['thick-air:drag'])];
          if (!loss) return;
          const keep = 1 - loss * STEP;
          shot.vx *= keep;
          shot.vy *= keep;
        },
      },
    },
  ],
});
