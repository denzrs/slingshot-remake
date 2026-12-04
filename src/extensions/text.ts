import { getLangCode, pick } from '../platform/i18n';
import type { LocalText } from './types';

/** A text in the language the game is in (or the one asked for): its own where it has one, otherwise English, then German. */
export const localized = (text: LocalText | { readonly de: string; readonly en: string }, lang: string = getLangCode()): string => pick(text, lang);
