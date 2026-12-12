import { pick, type LocalizedText } from '../../platform/i18n';

/** What a build that embeds the game may change in the title screen's footer. Both fields are optional; a missing one leaves the game's own. */
export interface FooterBranding {
  /** Replaces the whole credit line, the heart and the links to the authors included. Read with `pick` each time the page is built. */
  credit?: LocalizedText;
  /** `false` leaves the "Buy me a coffee" link out even where `VITE_COFFEE_URL` is set. `true` and a missing value keep the game's rule; the link is never shown without a URL. */
  coffee?: boolean;
}

const none: FooterBranding = {};
let branding: FooterBranding = none;

/**
 * Lets a build that embeds the game, or an extension provider shipping its own edition, put its own credit line in the title screen's
 * footer and leave out the donation link. It changes the footer and the privacy text that describes it, nothing else: no behaviour,
 * no rule, no other page. Call it once at start, before the title screen is first built.
 */
export function setFooterBranding(next: FooterBranding): void {
  branding = next;
}

export function resetFooterBranding(): void {
  branding = none;
}

/** The credit line the build set, in the language in force, or `null` where the game's own line stands. */
export function footerCredit(): string | null {
  return branding.credit ? pick(branding.credit) : null;
}

/** Whether the "Buy me a coffee" link is shown: the build has a URL for it and did not ask to leave it out. */
export function coffeeShown(): boolean {
  return Boolean(import.meta.env.VITE_COFFEE_URL) && branding.coffee !== false;
}
