/**
 * That work is charged before or while it is done, not after: the drawing is
 * refused either way, but by then the time or memory has been spent.
 *
 * Every input is small, so a test whose limit is lost fails in at most a few
 * seconds instead of hanging or filling memory.
 */
import { describe, expect, it } from 'vitest';
import { evalExpr, ExprError } from '../../../src/adapters/chatgpt/genui/expr';
import { expandTemplate, toValidSvg } from '../../../src/adapters/chatgpt/genui/svg';
import { extractGenuiVisuals } from '../../../src/adapters/chatgpt/genui/visuals';

/** More steps than any input here takes, so only `size` can run out. */
const ENOUGH_STEPS = 1_000_000;

/**
 * How far past its limit an expression went before it was refused. Text or
 * items charged only once they are all built overshoot by all of them; charged
 * piece by piece, by one piece at most.
 */
function overshoot(source: string, scope: Record<string, unknown>, size: number): number {
  const budget = { steps: ENOUGH_STEPS, size, depth: 0 };
  expect(() => evalExpr(source, scope, budget)).toThrow(ExprError);
  return -budget.size;
}

/** How long `run` takes, in milliseconds. */
function milliseconds(run: () => unknown): number {
  const startedAt = performance.now();
  run();
  return performance.now() - startedAt;
}

describe('evalExpr', () => {
  /**
   * `flatMap` copies every array its function returns, so a short expression
   * returning one shared array thousands of times filled gigabytes before the
   * result was charged. Counting the calls shows when it stopped.
   */
  it('evalExpr with flatMap returning a large array stops at the item past the limit', () => {
    // Arrange: 50 items that each become the same 1,000, five times the limit,
    // through a function of the caller's, which can count its calls.
    let calls = 0;
    const thousand = Array.from({ length: 1000 }, () => 0);
    const scope = {
      items: Array.from({ length: 50 }, () => 0),
      expand: () => {
        calls += 1;
        return thousand;
      },
    };
    const budget = { steps: ENOUGH_STEPS, size: 10_000, depth: 0 };

    // Act and Assert: refused, whichever way it is charged.
    expect(() => evalExpr('items.flatMap(expand).length', scope, budget)).toThrow(ExprError);

    // Assert: the tenth array no longer fits beside the list itself; charging
    // the finished result would have made all 50 calls.
    expect(calls).toBe(10);
  });

  /**
   * `JSON.stringify` can write far more than its value holds. Each row is one
   * way, and each wrote its whole text before any of it was charged.
   */
  it.each([
    {
      name: 'a replacer returning a long text for every item',
      source: "JSON.stringify(items, (key, v) => key === '' ? v : long)",
      largestPiece: 1000,
    },
    {
      name: 'a long key on an object shown many times',
      source: 'JSON.stringify(items.map(() => keyed))',
      largestPiece: 1001,
    },
    {
      name: 'indentation of deeply nested arrays',
      source: 'JSON.stringify(items.map(() => nested), null, 10)',
      largestPiece: 2 * 10 * 51,
    },
  ])(
    'evalExpr with JSON.stringify and $name stops at the piece past the limit',
    ({ source, largestPiece }) => {
      // Arrange: 100 items, and per item about 1,000 characters or, for the
      // nested arrays, 50 levels indented by up to 10 more each.
      const long = 'x'.repeat(1000);
      let nested: unknown = 1;
      for (let level = 0; level < 50; level += 1) nested = [nested];
      const scope = {
        items: Array.from({ length: 100 }, () => 0),
        long,
        keyed: { [long]: 1 },
        nested,
      };

      // Act: run it with room for about a quarter of the text.
      const past = overshoot(source, scope, 25_000);

      // Assert: past the limit by one piece at most, not by the other 75,000.
      expect(past).toBeLessThanOrEqual(largestPiece);
    },
  );

  /**
   * With a list of keys, `JSON.stringify` looks up every key in every object,
   * so 80,000 empty objects and 80,000 keys never finished.
   */
  it('evalExpr with JSON.stringify and a list of keys charges them for every object', () => {
    // Arrange: 100 empty objects and 800 keys, 80,000 lookups in all.
    const scope = {
      objects: Array.from({ length: 100 }, () => ({})),
      keys: Array.from({ length: 800 }, (_, i) => i),
    };
    const source = 'JSON.stringify(objects, keys)';

    // Act and Assert: room for the values alone is not enough, room for the lookups is.
    expect(() => evalExpr(source, scope, { steps: ENOUGH_STEPS, size: 5_000, depth: 0 })).toThrow(
      ExprError,
    );
    expect(evalExpr(source, scope, { steps: ENOUGH_STEPS, size: 20_000, depth: 0 })).toBe(
      `[${Array.from({ length: 100 }, () => '{}').join(',')}]`,
    );
  });

  /**
   * An object with no items but many other properties can stand in for a list,
   * inside a loop. Copying it to fix its length, as the first fix for the
   * changing length did, costs all of those properties each time.
   */
  it('evalExpr with Array.from of an object reads only its length and items', () => {
    // Arrange: a list-like object that records reading its other property.
    let otherReads = 0;
    const list = {
      length: 1,
      0: 'a',
      get other() {
        otherReads += 1;
        return 0;
      },
    };

    // Act: make an array through the evaluator's own `Array.from`. The budget's
    // charge for the argument reads every property once, before the copy.
    const items = evalExpr('Array.from(list)', { list });

    // Assert: the right item, and no read beyond that charge.
    expect(items).toEqual(['a']);
    expect(otherReads).toBe(1);
  });
});

/** A long word that must be read once: the old patterns took over a second for it. */
const LONG = 50_000;

/** Far above what reading `LONG` characters once takes, far below the old time. */
const QUICK_MILLISECONDS = 250;

describe('long names in a template', () => {
  /**
   * These patterns were tried from every letter or parenthesis in turn, taking
   * the square of the length: 1,000,000 characters did not end in 15 seconds,
   * and a drawing may have 2,000,000.
   */
  it.each([
    {
      name: 'an attribute name',
      run: () => expandTemplate(`<a ${'a'.repeat(LONG)}{1}/>`),
    },
    {
      name: 'an #each key that never closes',
      run: () => expandTemplate(`{#each [1] as ${'('.repeat(LONG)}}{/each}`),
    },
    {
      name: 'a tag name that never closes',
      run: () => toValidSvg(`<${'a'.repeat(LONG)}`),
    },
  ])('a template with $name reads it once', ({ run }) => {
    // Act: time the whole call, since each pattern is private to its module.
    const elapsed = milliseconds(run);

    // Assert: quick enough that the length was not squared.
    expect(elapsed).toBeLessThan(QUICK_MILLISECONDS);
  });
});

describe('extractGenuiVisuals', () => {
  /** A tag was looked for from every `<` to the end, which took 9 seconds for 200,000 of them. */
  it('extractGenuiVisuals with a caption of unclosed tags reads it once', () => {
    // Arrange: a drawing whose caption has one real tag and then 100,000 `<`.
    const signs = '<'.repeat(100_000);
    const reply = `<svg></svg><caption>A <b>bold</b> ${signs}</caption>`;

    // Act: take the drawing out, timing it.
    let visuals: ReturnType<typeof extractGenuiVisuals>['visuals'] = [];
    const elapsed = milliseconds(() => {
      visuals = extractGenuiVisuals(reply, null, (n) => `m:${n}`).visuals;
    });

    // Assert: the tag is gone, the rest is kept, and it was quick.
    expect(visuals[0]?.visual).toMatchObject({ alt: `A bold ${signs}` });
    expect(elapsed).toBeLessThan(1000);
  });
});
