import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SECTION_HEADINGS, USER_LABELS } from '../src/search/notes';

/** The interface's languages, as scripts/locales.py writes them. */
const DIR = join(import.meta.dirname, '../public/_locales');
const LOCALES = readdirSync(DIR).sort();
type Messages = Record<string, { message: string; placeholders?: Record<string, unknown> }>;
const read = (locale: string) =>
  JSON.parse(readFileSync(join(DIR, locale, 'messages.json'), 'utf8')) as Messages;
const english = read('en');
const substitutions = (text: string) => [...new Set(text.match(/\$ARG\d\$/g) ?? [])].sort();

describe('locales', () => {
  it('has all eight languages of the store listing', () => {
    expect(LOCALES).toEqual(['de', 'en', 'es', 'fr', 'ja', 'pt_BR', 'ru', 'zh_CN']);
  });

  it.each(LOCALES)('%s has every string, with the same substitutions as English', (locale) => {
    const messages = read(locale);
    expect(Object.keys(messages).sort()).toEqual(Object.keys(english).sort());
    for (const [key, { message }] of Object.entries(english)) {
      const translated = messages[key]!;
      expect(translated.message.trim(), `${locale} ${key}`).not.toBe('');
      expect(substitutions(translated.message), `${locale} ${key}`).toEqual(substitutions(message));
      expect(Object.keys(translated.placeholders ?? {}).sort(), `${locale} ${key}`).toEqual(
        Object.keys(english[key]!.placeholders ?? {}).sort(),
      );
    }
  });

  it.each(LOCALES)('%s keeps the store summary within 132 characters', (locale) => {
    expect(read(locale)['extDescription']!.message.length).toBeLessThanOrEqual(132);
  });

  it('lets archive search read a note saved in any of them', () => {
    // A note's message headings and its other branches are written in the interface's language.
    for (const locale of LOCALES) {
      const messages = read(locale);
      expect(USER_LABELS.has(messages['mdUser']!.message), locale).toBe(true);
      expect(SECTION_HEADINGS.has(messages['mdOtherBranches']!.message), locale).toBe(true);
    }
  });
});
