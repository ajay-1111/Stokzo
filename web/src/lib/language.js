// The words on screen, in the language somebody chose. English is written in the screens; the others are in shared/languages, one file each.
import { translator } from '../../../shared/translate.js';

const FILES = import.meta.glob(['../../../shared/languages/*.json', '!**/names.json'], { import: 'default' });
let say = null;
/** Show a language. Its words are fetched once, and kept for when there is no connection. */
export async function showIn(lang) { const file = FILES[`../../../shared/languages/${lang}.json`]; say = file ? translator(await file().catch(() => ({}))) : null; document.documentElement.lang = say ? lang : 'en-GB'; }
/** The words to put on screen for these words. */
export const words = v => (say ? say(v) : v);
/** Whether anything needs translating at all. */
export const translating = () => !!say;
