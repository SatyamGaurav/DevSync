import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import { CodeRunner, detectLanguage } from '../runner/codeRunner';
import { niceDate, nodeRef, onSnapshot } from '../services/firebase';
import { decideReview, enableReviews, watchMyReviews, watchProjectReviews, storeComparison, watchComparisonHistory } from '../services/reviews';
import { alignLines } from '../services/reviewDiff';

function Diff({ before, after, beforeLabel, afterLabel, changesOnly }) {
  const [visible, setVisible] = useState(400);
  const rows = useMemo(() => alignLines(before, after).filter(row => !changesOnly || row.changed),
    [before, after, changesOnly]);
  return <>
    <div className="review-diff-labels"><strong>{beforeLabel}</strong><strong>{afterLabel}</strong></div>
    <div className="review-diff" tabIndex={0}>
      <table><tbody>{rows.slice(0, visible).map((row, index) => <tr key={index}>
        <td className={row.changed && row.oldNumber ? 'review-deletion' : ''}>
          <span>{row.oldNumber}</span><code>{row.oldLine}</code>
        </td>
        <td className={row.changed && row.newNumber ? 'review-addition' : ''}>
          <span>{row.newNumber}</span><code>{row.newLine}</code>
        </td>
      </tr>)}</tbody></table>
    </div>
    {rows.length > visible && <button type="button" className="soft-btn" onClick={() => setVisible(current => current + 400)}>Show more lines</button>}
    {rows.length === 0 && <p>No differences.</p>}
  </>;
}

function ReviewDetails({review, projectId, owner, onClose}) {
  const [changesOnly, setChangesOnly] = useState(true);
  const [cases, setCases] = useState([{input: review.stdin || '', expected: ''}]);
  const [caseIndex, setCaseIndex] = useState(0);
  const {input, expected} = cases[caseIndex];
  const editCase = patch => setCases(previous => previous.map((testCase, index) =>
    index === caseIndex ? {...testCase, ...patch} : testCase));

  const [comparisons, setComparisons] = useState({});
  const [history, setHistory] = useState([]);
  const comparison = comparisons[caseIndex];
  const comparisonRun = useRef(0);
  const [busy, setBusy] = useState(false);
  const [currentFile, setCurrentFile] = useState(undefined);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const runs = useRef([]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; runs.current.forEach(runner => runner.stop(true)); };
  }, []);
  useEffect(() => {
    if (!owner || review.status !== 'pending') return;
    return onSnapshot(nodeRef(projectId, review.fileId), snapshot => setCurrentFile(snapshot.data() ?? null),
      failure => setError(failure.message));
  }, [owner, projectId, review.fileId, review.status]);

  useEffect(() => {
    if (!owner) return;
    return watchComparisonHistory(projectId, review.id, setHistory, failure => setError(failure.message));
  }, [owner, projectId, review.id]);

  const hasConflict = currentFile !== undefined && (
    !currentFile || currentFile.trashed || currentFile.name !== review.filename ||
    currentFile.revision !== review.baseRevision || currentFile.content !== review.before
  );
  const executable = ['javascript','python','c','cpp','java','go','rust'].includes(detectLanguage(review.filename));

  function execute(code) {
    return new Promise(resolve => {
      const started = performance.now();
      const output = {stdout: '', stderr: '', compileOutput: '', exitCode: null};
      const runner = new CodeRunner({
        onOutput(text, kind, phase) {
          if (kind === 'stdout') output.stdout += text;
          if (kind === 'error' || (kind === 'stderr' && phase !== 'compilation')) output.stderr += text;
        },
        onDiagnostics(diagnostics) {
          Object.assign(output, diagnostics);
        },
        onStatusChange(status, running) {
          if (!running) resolve({...output, status, elapsedMs: Math.round(performance.now() - started)});
        }
      });
      runs.current.push(runner);
      runner.run({name: review.filename, code, stdin: input, projectId, isolatedOnly: true}).catch(error => {
        resolve({...output, stderr: error.message, status: 'ERROR', elapsedMs: Math.round(performance.now() - started)});
      });
    });
  }

  async function compare(which) {
    const run = ++comparisonRun.current;
    setBusy(true);
    setError('');
    const previous = which === 'modified' ? null : await execute(review.before);
    if (!mounted.current || run !== comparisonRun.current) return;
    const proposed = which === 'original' ? null : await execute(review.after);
    if (!mounted.current || run !== comparisonRun.current) return;
    const result = {
      previous: previous ?? (comparison?.input === input ? comparison.previous : null),
      proposed: proposed ?? (comparison?.input === input ? comparison.proposed : null),
      input, expected
    };
    setComparisons(current => ({...current, [caseIndex]: result}));
    runs.current = [];
    setBusy(false);
    storeComparison(projectId, review.id, result).catch(failure => {
      if (mounted.current) setError(failure.message);
    });
  }

  function stop() {
    ++comparisonRun.current;
    runs.current.forEach(runner => runner.stop());
    runs.current = [];
    setBusy(false);
  }

  const outputLabel = (label, result) => {
    if (!result) return label + ' · awaiting run';
    const expected = comparison.expected;
    const passed = result.status === 'FINISHED' && result.stdout.replaceAll('\r\n', '\n').trimEnd() === expected.replaceAll('\r\n', '\n').trimEnd();
    const exit = result.exitCode == null ? '' : ` · exit ${result.exitCode}`;
    return `${label} · ${result.status}${exit} · ${result.elapsedMs} ms total${expected ? (passed ? ' · test passed' : ' · test failed') : ''}`;
  };

  async function decide(action) {
    setBusy(true);
    setError('');
    try {
      await decideReview(projectId, review.id, action, comment);
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return <div className="modal-backdrop">
    <section className="app-dialog review-dialog" role="dialog" aria-modal="true" aria-label="Review contribution">
      <button type="button" className="dialog-x" aria-label="Close review" onClick={onClose}>×</button>
      <h2>{review.title || review.filename}</h2>
      {review.description && <p>{review.description}</p>}
      <p>{review.contributorId} · {niceDate(review.createdAt)} · {review.status.replaceAll('_', ' ')}</p>
      <label><input type="checkbox" checked={changesOnly} onChange={e => setChangesOnly(e.target.checked)} /> Changed lines only</label>
      <Diff before={review.before} after={review.after} changesOnly={changesOnly} beforeLabel={`Submission base · revision ${review.baseRevision}`} afterLabel="Proposed code" />
      {hasConflict && <>
        <p role="alert">The approved file has changed since submission. Request changes before merging.</p>
        {currentFile && !currentFile.trashed && <Diff before={currentFile.content} after={review.after}
          beforeLabel={`Current approved code · revision ${currentFile.revision}`} afterLabel="Proposed code"
          changesOnly={changesOnly} />}
      </>}
      {owner && executable && <>
        <div className="review-actions">
          <label htmlFor="review-test-case">Test case</label>
          <select id="review-test-case" value={caseIndex} disabled={busy} onChange={event => setCaseIndex(Number(event.target.value))}>
            {cases.map((_, index) => <option key={index} value={index}>{index + 1}</option>)}
          </select>
          <button className="soft-btn" type="button" disabled={busy || cases.length >= 10} onClick={() => {
            setCaseIndex(cases.length);
            setCases([...cases, {input: '', expected: ''}]);
          }}>Add Test Case</button>
        </div>
        {history.length > 0 && <label>
          Saved runs
          <select value="" disabled={busy} onChange={event => {
            const saved = history.find(item => item.id === event.target.value);
            if (!saved) return;
            editCase({input: saved.input, expected: saved.expected});
            setComparisons(current => ({...current, [caseIndex]: saved}));
          }}>
            <option value="">Select a run</option>
            {history.map((item, index) => <option key={item.id} value={item.id}>
              {index === 0 ? 'Most recent' : `Run ${history.length - index}`} · {item.createdAt?.toDate().toLocaleTimeString() || 'Saving'}
            </option>)}
          </select>
        </label>}
        <label htmlFor="review-stdin">Standard input for both versions</label>
        <textarea id="review-stdin" className="form-input" value={input} disabled={busy} onChange={e => editCase({input: e.target.value})} maxLength={16000} />
        <label htmlFor="review-expected">Expected output (optional)</label>
        <textarea id="review-expected" className="form-input" value={expected} disabled={busy} onChange={e => editCase({expected: e.target.value})} maxLength={16000} />
        <div className="review-actions">
          <button className="soft-btn" type="button" disabled={busy} onClick={() => compare('original')}>Run Original</button>
          <button className="soft-btn" type="button" disabled={busy} onClick={() => compare('modified')}>Run Modified</button>
          <button className="soft-btn" type="button" disabled={busy} onClick={() => compare('both')}>Run Both</button>
          {busy && runs.current.length > 0 && <button className="soft-btn" type="button" onClick={stop}>Stop Execution</button>}
          <button className="soft-btn" type="button" disabled={busy || !comparison} onClick={() => setComparisons(current => ({...current, [caseIndex]: null}))}>Clear Output</button>
        </div>
      </>}
      {comparison && <>
        <h3>Test input for these results</h3><pre>{comparison.input || '(empty)'}</pre>
        {comparison.expected && <><h3>Expected output for these results</h3><pre>{comparison.expected}</pre></>}
        <Diff before={comparison.previous?.stdout || ''} after={comparison.proposed?.stdout || ''}
          beforeLabel={outputLabel('Original stdout', comparison.previous)} afterLabel={outputLabel('Modified stdout', comparison.proposed)} />
        <Diff before={comparison.previous?.stderr || ''} after={comparison.proposed?.stderr || ''}
          beforeLabel="Original stderr" afterLabel="Modified stderr" />
        {(comparison.previous?.compileOutput || comparison.proposed?.compileOutput) && <Diff
          before={comparison.previous?.compileOutput || ''} after={comparison.proposed?.compileOutput || ''}
          beforeLabel="Original compilation" afterLabel="Modified compilation" />}

      </>}
      {review.comment && <p>{review.comment}</p>}
      {error && <p role="alert">{error}</p>}
      {owner && review.status === 'pending' && <>
        <label htmlFor="review-comment">Review comment</label>
        <textarea id="review-comment" className="form-input" disabled={busy} value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} />
        <div className="review-actions">
          <button type="button" className="dark-btn" disabled={busy || currentFile === undefined || hasConflict} onClick={() => decide('approved')}>Approve &amp; Merge</button>
          <button type="button" className="soft-btn" disabled={busy || !comment.trim()} onClick={() => decide('changes_requested')}>Request Changes</button>
          <button type="button" className="soft-btn danger-btn" disabled={busy || !comment.trim()} onClick={() => decide('rejected')}>Reject</button>
        </div>
      </>}
    </section>
  </div>;
}

export function ContributionReview({projectId, uid, owner, enabled}) {
  const [reviews, setReviews] = useState([]);
  const [selected, select] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [enabling, setEnabling] = useState(false);
  useEffect(() => {
    if (!enabled || !uid) return;
    const failed = failure => setError(failure.message);
    return owner ? watchProjectReviews(projectId, setReviews, failed)
      : watchMyReviews(projectId, uid, setReviews, failed);
  }, [enabled, owner, projectId, uid]);
  const pendingCount = reviews.filter(review => review.status === 'pending').length;
  const ordered = [...reviews].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

  return <>
    <button type="button" className="compact-btn" onClick={() => {select(null); setOpen(true);}}>
      Reviews{owner && pendingCount > 0 ? ` (${pendingCount})` : ''}
    </button>
    {open && createPortal(selected ?
      <ReviewDetails key={selected.id} review={reviews.find(item => item.id === selected.id) || selected} projectId={projectId} owner={owner} onClose={() => select(null)} /> :
      <div className="modal-backdrop">
        <section className="app-dialog review-dialog" role="dialog" aria-modal="true" aria-label="Contributions">
          <button type="button" className="dialog-x" aria-label="Close reviews" onClick={() => setOpen(false)}>×</button>
          <h2>{owner ? 'Review requests' : 'My contributions'}</h2>
          {error && <p role="alert">{error}</p>}
          {!enabled && owner && <>
            <p>Require approval so editors submit drafts and only the project owner edits approved files and folders.</p>
            <button type="button" className="dark-btn" disabled={enabling} onClick={async () => {
              setEnabling(true);
              setError('');
              try { await enableReviews(projectId); }
              catch (failure) { setError(failure.message); }
              finally { setEnabling(false); }
            }}>Require owner approval</button>
          </>}
          {enabled && ordered.length === 0 && <p>No contributions to show.</p>}
          {enabled && ordered.map(review => <p key={review.id}>
            <button type="button" className="soft-btn" onClick={() => select(review)}>
              {review.filename} · {review.status.replaceAll('_', ' ')}
            </button>
          </p>)}
        </section>
      </div>, document.body)}
  </>;
}
