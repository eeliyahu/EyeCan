import assert from 'node:assert/strict';
import test from 'node:test';
import { finalizeHebrew } from './hebrew.js';

test('final letters are applied at the end of a word only', () => {
  assert.equal(finalizeHebrew('שלומ '), 'שלום ');
  assert.equal(finalizeHebrew('מים'), 'מים');
  assert.equal(finalizeHebrew('כנפ.'), 'כנף.');
  assert.equal(finalizeHebrew('מ '), 'מ ');
});
