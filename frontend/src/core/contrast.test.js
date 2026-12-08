import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function variables(selector) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const pairs = [
  ['ink', 'bg'], ['ink', 'surface'], ['primary-ink', 'primary-bg'], ['selected-ink', 'selected-bg'],
  ['done-ink', 'done-bg'], ['food-ink', 'food-bg'], ['water-ink', 'water-bg'], ['bed-ink', 'bed-bg'],
  ['bath-ink', 'bath-bg'], ['chat-ink', 'chat-bg'], ['bell-ink', 'bell-bg'],
];

for (const [theme, selector] of [['light', ':root'], ['dark', "html[data-theme='dark']"]]) {
  test(`${theme} theme text pairs reach WCAG AAA 7:1`, () => {
    const colors = variables(selector);
    for (const [ink, background] of pairs) {
      const value = ratio(colors[ink], colors[background]);
      assert.ok(value >= 7, `${ink} on ${background}: ${value.toFixed(2)}`);
    }
  });
}
