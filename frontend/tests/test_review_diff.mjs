import assert from 'node:assert/strict';
import test from 'node:test';
import {alignLines} from '../src/services/reviewDiff.js';

test('diff keeps both original line numbers through insertion and replacement', () => {
  const rows = alignLines('first\nold\nlast', 'first\nnew\nlast\nextra');
  assert.deepEqual(rows.map(r => [r.oldNumber, r.newNumber, r.changed]),
    [[1,1,false], [2,2,true], [3,3,false], ['',4,true]]);
  assert.equal(rows[1].oldLine, 'old');
  assert.equal(rows[1].newLine, 'new');
});

test('long changes preserve all lines even without a nearby anchor', () => {
  const before = Array.from({length:100}, (_, i) => 'old ' + i).join('\n');
  const after = Array.from({length:140}, (_, i) => 'new ' + i).join('\n');
  const rows = alignLines(before, after);
  assert.equal(rows.filter(r => r.oldNumber).map(r => r.oldLine).join('\n'), before);
  assert.equal(rows.filter(r => r.newNumber).map(r => r.newLine).join('\n'), after);
});
