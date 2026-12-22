/**
 * The work limit of the generative-UI evaluator cannot be passed by claiming a
 * `length`. Every length here is just above the budget of 2,000,000, not
 * enormous, so if the limit is ever lost a test fails instead of hanging.
 */
import { describe, expect, it } from 'vitest';
import { ExprError, evalExpr } from '../../../src/adapters/chatgpt/genui/expr';
import { genuiSvgToSvg } from '../../../src/adapters/chatgpt/genui/svg';

/** More than a drawing's whole budget, so walking this many items must be refused. */
const OVER_BUDGET = 3_000_000;

describe('a claimed length cannot pass the work limit', () => {
  it.each([
    ['called as its own method', `({ i: [].indexOf, length: ${OVER_BUDGET} }).i(1)`],
    ['run by a number conversion', `+{ valueOf: [].indexOf, length: ${OVER_BUDGET} }`],
    ['run by a text conversion', `\`\${{ toString: [].indexOf, length: ${OVER_BUDGET} }}\``],
    ['run by JSON.stringify', `JSON.stringify({ toJSON: [].indexOf, length: ${OVER_BUDGET} })`],
    ['taken from a string', `({ s: "abc".slice }).s(1)`],
    ['taken from a number', `[(5).toFixed][0]`],
  ])('refuses a built-in method stored in a value: %s', (_, source) => {
    // Act and assert: the method is refused where it is read.
    expect(() => evalExpr(source)).toThrow(ExprError);
    expect(() => evalExpr(source)).toThrow('can only be called');
  });

  it.each([
    `String.raw({ raw: { length: ${OVER_BUDGET} } })`,
    `[{ raw: { length: ${OVER_BUDGET} } }].map(String.raw)`,
  ])('refuses String.raw: %s', (source) => {
    expect(() => evalExpr(source)).toThrow('Blocked property raw');
  });

  it('makes the array Array.from was charged for when the length changes between reads', () => {
    // Arrange: a length that is 2 when it is first read and over the budget afterwards.
    let reads = 0;
    const length = { valueOf: () => (reads++ === 0 ? 2 : OVER_BUDGET) };

    // Act
    const items = evalExpr('Array.from({ length: n })', { n: length });

    // Assert: the first reading is the only one used.
    expect(items).toEqual([undefined, undefined]);
    expect(reads).toBe(1);
  });

  it('refuses a whole drawing that tries it', () => {
    // Arrange: a drawing whose label would have walked the claimed length.
    const drawing = `<svg viewBox="0 0 9 9"><text>{({ i: [].indexOf, length: ${OVER_BUDGET} }).i(1)}</text></svg>`;

    // Act and assert
    expect(() => genuiSvgToSvg(drawing)).toThrow(ExprError);
  });
});

describe('what drawings really write still works', () => {
  it.each<[string, unknown]>([
    ['[3, 1].map((v) => v + 1).join("-")', '4-2'],
    ['[1, 2]["indexOf"](2)', 1],
    ['([1, 2].slice)(1)', [2]],
    ['[1, 2]?.at?.(-1)', 2],
    ['"ab".toUpperCase() + (1.5).toFixed(2)', 'AB1.50'],
    ['[1, 4, 9].map(Math.sqrt)', [1, 2, 3]],
    ['({ f: Math.max }).f(1, 2)', 2],
    ['({ twice: (v) => v * 2 }).twice(4)', 8],
    ['Array.from({ length: 3 }, (_, i) => i * 2)', [0, 2, 4]],
    ['Array.from({ length: 2, 0: "a", 1: "b" })', ['a', 'b']],
    ['Array.from("ab")', ['a', 'b']],
    ['String(5) + String.fromCharCode(65)', '5A'],
  ])('%s', (source, expected) => {
    expect(evalExpr(source)).toEqual(expected);
  });
});
