import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatReadableMathText,
  normalizeMathTex,
  parseMathAst,
  splitMathLines,
} from './mathTypeset.ts';

test('parseMathAst parses nested fractions, square roots, superscripts, and subscripts', () => {
  const ast = parseMathAst('x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}');
  assert.equal(ast[0]?.type, 'text');
  const frac = ast.find((n) => n.type === 'frac');
  assert.ok(frac && frac.type === 'frac');
  assert.ok(frac.num.some((n) => n.type === 'sqrt'));
});

test('splitMathLines splits aligned multiline LaTeX blocks into clean equations', () => {
  const lines = splitMathLines(
    '$$\\begin{aligned} 2x + 5 &= 15 \\\\ 2x &= 10 \\\\ x &= 5 \\end{aligned}$$'
  );
  assert.deepEqual(lines, ['2x + 5 = 15', '2x = 10', 'x = 5']);
});

test('formatReadableMathText converts LaTeX math to clean textbook notation without raw commands', () => {
  assert.equal(formatReadableMathText('f(x) = 3x^2 + \\frac{4}{5}x - 7'), 'f(x) = 3x² + 4/5x - 7');
  assert.equal(formatReadableMathText('\\sqrt{x^2 + 1} \\implies y_1 \\geq 0'), '√(x² + 1) ⟹ y₁ ≥ 0');
  assert.equal(
    normalizeMathTex('\\[ a \\times b \\div c \\neq 0 \\]'),
    'a × b ÷ c ≠ 0'
  );
});
