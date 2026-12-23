// @vitest-environment happy-dom
/**
 * Counting what a drawing makes the browser draw (raster.ts, `drawnElements`).
 * A drawing with too many copies must be refused before it reaches the browser,
 * which cannot be stopped once it starts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { drawnElements, svgToPngDataUrl } from '../../../src/adapters/chatgpt/genui/raster';
import { genuiSvgToSvg } from '../../../src/adapters/chatgpt/genui/svg';

const XMLNS = 'xmlns="http://www.w3.org/2000/svg"';
const DIR = join(import.meta.dirname, '..', '..', 'fixtures', 'chatgpt', 'genui-corpus');
const corpus = JSON.parse(readFileSync(join(DIR, 'corpus.json'), 'utf8')) as {
  drawings: { file: string; expect: 'png' | 'source' }[];
};

/** The number of elements drawn for `markup`, a whole `<svg>`. */
const drawnIn = (markup: string) =>
  drawnElements(new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement);

/** `levels` definitions, each holding ten shapes that `use` the one before, and one shape using the last. */
function nested(open: string, close: string, use: (id: string) => string, levels: number): string {
  let defs = `<${open} id="a0"><path d="M0 0h1"/></${close}>`;
  for (let level = 1; level <= levels; level += 1)
    defs += `<${open} id="a${level}">${use(`a${level - 1}`).repeat(10)}</${close}>`;
  return `<svg ${XMLNS} viewBox="0 0 9 9"><defs>${defs}</defs>${use(`a${levels}`)}</svg>`;
}

describe('drawnElements', () => {
  it.each([
    ['use', 'g', (id: string) => `<use href="#${id}"/>`],
    ['old-style use', 'g', (id: string) => `<use xlink:href="#${id}"/>`],
    ['pattern', 'pattern', (id: string) => `<path d="M0 0h1" fill="url(#${id})"/>`],
    ['mask', 'mask', (id: string) => `<path d="M0 0h1" mask="url('#${id}')"/>`],
    ['clip', 'clipPath', (id: string) => `<path d="M0 0h1" clip-path="url(#${id})"/>`],
    ['marker', 'marker', (id: string) => `<path d="M0 0h1" style="marker-end:url(#${id})"/>`],
  ])('drawnElements with nested %s counts every copy', async (_kind, tag, use) => {
    // Arrange: eight levels of ten, at least 100 million copies from about 90 elements.
    const markup = nested(tag, tag, use, 8).replace(
      '<svg ',
      '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ',
    );

    // Act and Assert: counted at once, and refused before an image is made.
    expect(drawnIn(markup)).toBeGreaterThan(1e8);
    await expect(svgToPngDataUrl(markup)).rejects.toThrow('too many copies');
  });

  it('drawnElements with references in a style element counts them', () => {
    // Arrange: the nesting is in CSS rules, not in attributes.
    const markup = `<svg ${XMLNS}><style>path{fill:url(#p)}</style><defs><pattern id="p">${'<path/>'.repeat(9)}</pattern></defs><path/><path/></svg>`;

    // Act and Assert: the svg and style, and two shapes painted with ten elements each.
    expect(drawnIn(markup)).toBeGreaterThan(20);
  });

  it('drawnElements with a circle of references ends', () => {
    expect(
      drawnIn(`<svg ${XMLNS}><g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g></svg>`),
    ).toBeLessThan(20);
  });

  it.each(corpus.drawings.filter((d) => d.expect === 'png'))(
    'drawnElements with the real drawing $file stays far below the limit',
    ({ file }) => {
      const svg = genuiSvgToSvg(readFileSync(join(DIR, file), 'utf8').trim());
      expect(drawnIn(svg)).toBeLessThan(50_000);
    },
  );
});
