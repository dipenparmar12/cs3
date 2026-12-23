/** What the heading a channel is listed under says about it: `INDIA | Hindi News` is all three. */
import type { LiveChannel } from '../../src/types/live.ts';
import { plain } from './liveChannels.ts';

/** The open list's categories, and how extensions write them. */
const CATEGORIES: Array<[string, RegExp]> = [
  ['news', /\b(?:news|noticias|notizie|haber\w*|nachrichten|infos?)\b/],
  ['sports', /\b(?:sports?|cricket|football|soccer|deportes?|spor)\b/],
  ['movies', /\b(?:movies?|films?|cinema|cine|filme)\b/],
  ['series', /\b(?:series|serials?|drama)\b/],
  ['kids', /\b(?:kids?|children|cartoons?|infantil|cocuk|kinder)\b/],
  ['music', /\b(?:music|musica|musik|muzik|songs?)\b/],
  ['entertainment', /\b(?:entertainment|gec|variety|entretenimiento)\b/],
  ['documentary', /\b(?:documentar\w*|infotainment|knowledge|documentales|belgesel)\b/],
  ['religious', /\b(?:religio\w*|devotional|bhakti|spiritual|islamic|christian)\b/],
  ['business', /\b(?:business|finance)\b/],
  ['education', /\b(?:education\w*|learning)\b/],
  ['lifestyle', /\b(?:lifestyle|fashion|food|travel)\b/],
];

/** Written another way than the standard names them. */
const ALSO = {
  region: [['Turkey', 'TR'], ['USA', 'US'], ['UK', 'GB'], ['England', 'GB'], ['UAE', 'AE'], ['Korea', 'KR'], ['Holland', 'NL']],
  language: [['Bengali', 'bn'], ['Bangla', 'bn'], ['Oriya', 'or'], ['Odia', 'or'], ['Farsi', 'fa'], ['Mandarin', 'zh']],
} as const;

/** Every name of a kind, longest first, so that "South Korea" is not read as "Korea". */
function dictionary(type: 'region' | 'language', codes: Iterable<string>): Array<[RegExp, string]> {
  const names = new Intl.DisplayNames('en', { type, fallback: 'none' });
  // The standard's name is what a language is called everywhere in the app; a country is its code.
  const value = (code: string) => (type === 'region' ? code : (names.of(code) ?? code));
  return [...codes]
    .flatMap((code): Array<readonly [string, string]> => {
      const name = names.of(code);
      return name ? [[name, value(code)]] : [];
    })
    .concat(ALSO[type].map(([name, code]) => [name, value(code)] as const))
    .sort((a, b) => b[0].length - a[0].length)
    .map(([name, value]) => [new RegExp(`(?:^|[^\\p{L}])${plain(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\p{L}])`, 'u'), value]);
}

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
/** Codes the standard keeps for unions, tests and countries that are gone. */
const NOT_COUNTRIES = new Set(['AN', 'BU', 'CS', 'DD', 'DY', 'EU', 'EZ', 'FX', 'HV', 'NH', 'QO', 'RH', 'SU', 'TP', 'UK', 'UN', 'VD', 'XA', 'XB', 'YD', 'YU', 'ZR', 'ZZ']);
/** Heard on television somewhere, and unmistakable in a heading. */
const LANGUAGES = 'hi ta te ml kn bn gu mr pa ur or as ne si en es pt fr de it nl pl ru uk ar tr fa he ku az id ms th vi tl my km zh ja ko el ro hu cs sk sv no da fi bg sr hr sq sw am so ha bho kok mni sd ks ps'.split(' ');

let countries: Array<[RegExp, string]> | null = null;
let languages: Array<[RegExp, string]> | null = null;
const kept = new Map<string, Pick<LiveChannel, 'country' | 'language' | 'categories'>>();

export function readHeading(heading: string): Pick<LiveChannel, 'country' | 'language' | 'categories'> {
  const known = kept.get(heading);
  if (known) return known;
  countries ??= dictionary('region', LETTERS.flatMap((a) => LETTERS.map((b) => a + b)).filter((code) => !NOT_COUNTRIES.has(code)));
  languages ??= dictionary('language', LANGUAGES);

  const text = plain(heading);
  const flag = [...heading.matchAll(/([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu)][0];
  const says = {
    country: flag
      ? String.fromCharCode(...[flag[1]!, flag[2]!].map((letter) => letter.codePointAt(0)! - 0x1f1e6 + 65))
      : (countries.find(([name]) => name.test(text))?.[1] ?? ''),
    language: languages.find(([name]) => name.test(text))?.[1] ?? '',
    categories: CATEGORIES.filter(([, words]) => words.test(text)).map(([id]) => id),
  };
  if (kept.size > 2_000) kept.clear();
  kept.set(heading, says);
  return says;
}
