import assert from 'node:assert/strict';
import test from 'node:test';
import { DraftAutosave } from '../src/services/draftAutosave.js';

test('switching files keeps each pending draft and uses its latest buffer', async () => {
  const writes = [];
  const autosave = new DraftAutosave(async (...args) => writes.push(args), assert.fail);
  autosave.schedule('first', {content: 'initial'});
  autosave.schedule('second', {content: 'second file'});
  autosave.schedule('first', {content: 'latest'});
  await Promise.all([autosave.flush('first'), autosave.flush('second')]);
  assert.deepEqual(writes, [['first', {content: 'latest'}], ['second', {content: 'second file'}]]);
});

test('a subsequent write waits for the same file and failed drafts can be retried', async () => {
  let completeFirst;
  const writes = [];
  const autosave = new DraftAutosave(async (file, draft) => {
    writes.push(draft.content);
    if (draft.content === 'first') await new Promise(resolve => { completeFirst = resolve; });
    if (draft.content === 'retry' && writes.length === 3) throw new Error('Offline');
  }, assert.fail);
  autosave.schedule('main', {content: 'first'});
  const first = autosave.flush('main');
  autosave.schedule('main', {content: 'second'});
  const second = autosave.flush('main');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ['first']);
  completeFirst();
  await Promise.all([first, second]);
  autosave.schedule('main', {content: 'retry'});
  await assert.rejects(autosave.flush('main'), /Offline/);
  await autosave.flush('main');
  assert.deepEqual(writes, ['first', 'second', 'retry', 'retry']);
});
