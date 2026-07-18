import { describe, expect, it } from 'vitest';
import { adfToText, emptyAdfDoc, textToAdf } from './adf';

const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string) => ({ type: 'text', text });

describe('adfToText', () => {
  it('returns "" for missing comments', () => {
    expect(adfToText(undefined)).toBe('');
    expect(adfToText(null)).toBe('');
    expect(adfToText(42)).toBe('');
  });

  it('trims plain strings (REST v2 style)', () => {
    expect(adfToText('  hello  ')).toBe('hello');
  });

  it('concatenates inline text inside a paragraph', () => {
    expect(adfToText(doc(p(t('Fix '), { type: 'text', text: 'bug', marks: [{ type: 'strong' }] }, t(' #42'))))).toBe(
      'Fix bug #42',
    );
  });

  it('puts paragraphs and headings on separate lines', () => {
    const d = doc({ type: 'heading', attrs: { level: 2 }, content: [t('Title')] }, p(t('one')), p(t('two')));
    expect(adfToText(d)).toBe('Title\none\ntwo');
  });

  it('keeps empty paragraphs as blank lines but trims the ends', () => {
    expect(adfToText(doc(p(), p(t('a')), p(), p(t('b')), p()))).toBe('a\n\nb');
  });

  it('renders list items on separate lines', () => {
    const list = {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [p(t('first'))] },
        { type: 'listItem', content: [p(t('second'))] },
      ],
    };
    expect(adfToText(doc(p(t('Items:')), list))).toBe('Items:\nfirst\nsecond');
  });

  it('turns hardBreak into a newline', () => {
    expect(adfToText(doc(p(t('line 1'), { type: 'hardBreak' }, t('line 2'))))).toBe('line 1\nline 2');
  });

  it('renders mentions, emoji and inline cards', () => {
    const d = doc(
      p(
        { type: 'mention', attrs: { id: 'abc', text: '@Ann Lee' } },
        t(' '),
        { type: 'emoji', attrs: { shortName: ':smile:', text: '😄' } },
        t(' '),
        { type: 'emoji', attrs: { text: '👍' } },
        t(' see '),
        { type: 'inlineCard', attrs: { url: 'https://example.com/x' } },
      ),
    );
    expect(adfToText(d)).toBe('@Ann Lee :smile: 👍 see https://example.com/x');
  });

  it('ignores unknown nodes and malformed content', () => {
    expect(adfToText(doc(p(t('ok'), { type: 'media', attrs: {} }, null, 'junk')))).toBe('ok');
  });
});

describe('textToAdf', () => {
  it('returns undefined for empty or whitespace-only input', () => {
    expect(textToAdf('')).toBeUndefined();
    expect(textToAdf('   \n  ')).toBeUndefined();
    expect(textToAdf(undefined)).toBeUndefined();
    expect(textToAdf(null)).toBeUndefined();
  });

  it('makes one paragraph per line', () => {
    expect(textToAdf('a\r\nb')).toEqual(doc(p(t('a')), p(t('b'))));
  });

  it('uses empty paragraphs (no empty text nodes) for blank lines', () => {
    expect(textToAdf('a\n\nb')).toEqual(doc(p(t('a')), { type: 'paragraph', content: [] }, p(t('b'))));
  });

  it('round-trips through adfToText', () => {
    const text = 'Worked on #release\n\nFollow-up: tests';
    expect(adfToText(textToAdf(text))).toBe(text);
  });

  it('emptyAdfDoc is a valid doc that reads back as ""', () => {
    expect(emptyAdfDoc().type).toBe('doc');
    expect(adfToText(emptyAdfDoc())).toBe('');
  });
});
