import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ReviewDialog} from './ReviewDialog';
import {getEditorMode} from './CodeEditor';
import { CodeRunner, detectLanguage } from '../runner/codeRunner';
import { nodeRef, onSnapshot } from '../services/firebase';
import { decideReview, watchMyReviews, watchProjectReviews, storeComparison, watchComparisonHistory } from '../services/reviews';
import { alignLines } from '../services/reviewDiff';

const comparisonCache = new Map();
const statusLabels = {pending: 'Pending Review', approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes Requested'};

function highlightLines(source, filename, maxLine) {
  const cm = window.CodeMirror;
  if (!cm || !filename) return [];
  const mode = cm.getMode({indentUnit: 2}, getEditorMode(filename));
  const state = cm.startState(mode);
  return source.split('\n').slice(0, maxLine).map(line => {
    if (!line) mode.blankLine?.(state);
    const stream = new cm.StringStream(line, 4);
    const tokens = [];
    while (!stream.eol()) {
      stream.start = stream.pos;
      const style = mode.token(stream, state);
      if (stream.pos <= stream.start) stream.pos = stream.start + 1;
      const className = style?.split(/\s+/).map(name => `cm-${name}`).join(' ');
      tokens.push(<span className={className} key={stream.start}>{stream.current()}</span>);
    }
    return tokens;
  });
}

function Diff({ before, after, beforeLabel, afterLabel, changesOnly, filename }) {
  const [visible, setVisible] = useState(400);
  const rows = useMemo(() => alignLines(before, after).filter(row => !changesOnly || row.changed),
    [before, after, changesOnly]);
  const oldMax = rows.slice(0, visible).reduce((max, row) => Math.max(max, row.oldNumber), 0);
  const newMax = rows.slice(0, visible).reduce((max, row) => Math.max(max, row.newNumber), 0);
  const oldTokens = useMemo(() => highlightLines(before, filename, oldMax), [before, filename, oldMax]);
  const newTokens = useMemo(() => highlightLines(after, filename, newMax), [after, filename, newMax]);
  return <>
    <div className="review-diff-labels"><strong>{beforeLabel}</strong><strong>{afterLabel}</strong></div>
    <div className="review-diff" tabIndex={0}>
      <table><tbody>{rows.slice(0, visible).map((row, index) => <tr key={index}>
        <td className={row.changed && row.oldNumber ? 'review-deletion' : ''}>
          <span className="review-line-number">{row.oldNumber}</span><code>{oldTokens[row.oldNumber - 1] || row.oldLine}</code>
        </td>
        <td className={row.changed && row.newNumber ? 'review-addition' : ''}>
          <span className="review-line-number">{row.newNumber}</span><code>{newTokens[row.newNumber - 1] || row.newLine}</code>
        </td>
      </tr>)}</tbody></table>
    </div>
    <div className="review-diff-stacked">
      {[[beforeLabel, 'oldNumber', 'oldLine', oldTokens, 'review-deletion'],
        [afterLabel, 'newNumber', 'newLine', newTokens, 'review-addition']].map(([label, number, line, tokens, change]) =>
        <section key={number} aria-label={label}>
          <strong>{label}</strong>
          <ol>{rows.slice(0, visible).filter(row => row[number]).map(row =>
            <li key={row[number]} className={row.changed ? change : ''}>
              <span className="review-line-number">{row[number]}</span>
              <code>{tokens[row[number] - 1] || row[line]}</code>
            </li>
          )}</ol>
        </section>
      )}
    </div>
    {rows.length > visible && <button type="button" className="soft-btn" onClick={() => setVisible(current => current + 400)}>Show more lines</button>}
    {rows.length === 0 && <p>No differences.</p>}
  </>;
}

function ReviewDetails({review, projectId, projectName, contributorName, owner, onClose}) {
  const [changesOnly, setChangesOnly] = useState(false);
  const [cases, setCases] = useState([{input: review.stdin || '', expected: ''}]);
  const [caseIndex, setCaseIndex] = useState(0);
  const {input, expected} = cases[caseIndex];
  const editCase = patch => setCases(previous => previous.map((testCase, index) =>
    index === caseIndex ? {...testCase, ...patch} : testCase));

  const [comparisons, setComparisons] = useState({});
  const [history, setHistory] = useState([]);
  const candidate = comparisons[caseIndex];
  const comparison = candidate?.input === input && candidate.expected === expected ? candidate : null;
  const autoStarted = useRef(false);
  const [deciding, setDeciding] = useState(false);
  const comparisonRun = useRef(0);
  const [busy, setBusy] = useState(false);
  const [currentFile, setCurrentFile] = useState(undefined);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const runs = useRef([]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++comparisonRun.current; autoStarted.current = false; runs.current.forEach(runner => runner.stop(true)); runs.current = []; };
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

  const cacheKey = JSON.stringify([projectId, review.id, review.filename, review.before, review.after,
    input, expected, 'isolated-runner-v1']);

  useEffect(() => {
    if (!owner || !executable || review.status !== 'pending' || autoStarted.current) return;
    // Defer through the effect cleanup so React Strict Mode does not start a duplicate run.
    const timer = setTimeout(() => {
      autoStarted.current = true;
      const cached = comparisonCache.get(cacheKey);
      if (cached) setComparisons(current => ({...current, [caseIndex]: cached}));
      else compare('both');
    }, 0);
    return () => clearTimeout(timer);
  }, [owner, executable, review.status, cacheKey]);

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
    if (result.previous && result.proposed) {
      comparisonCache.delete(cacheKey);
      comparisonCache.set(cacheKey, result);
      if (comparisonCache.size > 20) comparisonCache.delete(comparisonCache.keys().next().value);
    }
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
    if (action === 'approved' && !window.confirm('Approve and merge these changes into the main file?')) return;
    setDeciding(true);
    setError('');
    try {
      await decideReview(projectId, review.id, action, comment);
      onClose();
    } catch (failure) {
      setError(failure.message);
      setDeciding(false);
    }
  }

  function close() {
    if (deciding || (comment.trim() && !window.confirm('Discard your unsaved review feedback?'))) return;
    onClose();
  }

  return <ReviewDialog label="Review contribution" onClose={close}>
      <h2>{review.title || review.filename}</h2>
      {review.description && <p className="review-description">{review.description}</p>}
      <dl className="review-metadata">
        <div><dt>Contributor</dt><dd>{contributorName}</dd></div>
        <div><dt>Project</dt><dd>{projectName}</dd></div>
        <div><dt>File</dt><dd>{review.filename}</dd></div>
        <div><dt>Submitted</dt><dd>{review.createdAt?.toDate?.().toLocaleString() || 'Just now'}</dd></div>
        <div><dt>Status</dt><dd>{statusLabels[review.status] || review.status}</dd></div>
      </dl>
      {owner && <>
      <label><input type="checkbox" checked={changesOnly} onChange={e => setChangesOnly(e.target.checked)} /> Changed lines only</label>
      <Diff filename={review.filename} before={review.before} after={review.after} changesOnly={changesOnly} beforeLabel={`Previous Code · submission base r${review.baseRevision}`} afterLabel="Modified Code" />
      {hasConflict && <>
        <p role="alert">The approved file has changed since submission. Request changes before merging.</p>
        {currentFile && !currentFile.trashed && <Diff filename={review.filename} before={currentFile.content} after={review.after}
          beforeLabel={`Current approved code · revision ${currentFile.revision}`} afterLabel="Modified Code"
          changesOnly={changesOnly} />}
      </>}
      {busy && <p role="status">Comparing program outputs…</p>}
      {!executable && <p>Automatic output comparison is unavailable for this file type.</p>}
      {comparison && <div className="review-output-grid">
        {[[outputLabel('Previous Code Output', comparison.previous), comparison.previous], [outputLabel('Modified Code Output', comparison.proposed), comparison.proposed]].map(([label, result]) =>
          <section key={label} className="review-output"><h3>{label}</h3>
            {result && <><h4>Standard output</h4><pre>{result.stdout || '(empty)'}</pre>
            {result.stderr && <><h4>Standard error</h4><pre>{result.stderr}</pre></>}
            {result.compileOutput && <><h4>Compiler diagnostics</h4><pre>{result.compileOutput}</pre></>}</>}
          </section>
        )}
      </div>}
      {executable && <details><summary>Execution settings and rerun</summary>
        <p>{['javascript', 'python'].includes(detectLanguage(review.filename)) ? 'Runs in an isolated browser worker.' : 'Runs with the configured Compiler Explorer runtime, subject to provider availability and time limits.'}</p>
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
      </details>}
      </>}
      {review.comment && <section><h3>Owner feedback</h3><p className="review-description">{review.comment}</p></section>}
      {error && <p role="alert">{error}</p>}
      {owner && review.status === 'pending' && <>
        <h3>Owner Review Decision</h3>
        <label htmlFor="review-comment">Review feedback / reason</label>
        <textarea id="review-comment" className="form-input" disabled={deciding} value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} />
        <div className="review-actions">
          <button type="button" className="dark-btn" disabled={busy || deciding || currentFile === undefined || hasConflict} onClick={() => decide('approved')}>Approve &amp; Merge</button>
          <button type="button" className="soft-btn" disabled={busy || deciding || !comment.trim()} onClick={() => decide('changes_requested')}>Request Changes</button>
          <button type="button" className="soft-btn danger-btn" disabled={busy || deciding || !comment.trim()} onClick={() => decide('rejected')}>Reject</button>
        </div>
      </>}
  </ReviewDialog>;
}

export function ContributionReview({projectId, projectName, uid, owner, identities, onOpen}) {
  const [reviews, setReviews] = useState([]);
  const [selected, select] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!uid) return;
    const failed = failure => setError(failure.message);
    return owner ? watchProjectReviews(projectId, setReviews, failed)
      : watchMyReviews(projectId, uid, setReviews, failed);
  }, [owner, projectId, uid]);
  const pendingCount = reviews.filter(review => review.status === 'pending').length;
  const ordered = [...reviews].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

  return <>
    <button type="button" className="compact-btn" onClick={() => {select(null); setOpen(true); onOpen();}}>
      Reviews{owner && pendingCount > 0 ? ` (${pendingCount})` : ''}
    </button>
    {open && createPortal(selected ?
      <ReviewDetails key={selected.id} review={reviews.find(item => item.id === selected.id) || selected} projectId={projectId} projectName={projectName} contributorName={identities.find(item => item.uid === selected.contributorId)?.displayName || selected.contributorId} owner={owner} onClose={() => select(null)} /> :
      <ReviewDialog label="Contributions" onClose={() => setOpen(false)}>
          <h2>{owner ? 'Review requests' : 'My contributions'}</h2>
          {error && <p role="alert">{error}</p>}
          {ordered.length === 0 && <p>No contributions to show.</p>}
          {ordered.map(review => <p key={review.id}>
            <button type="button" className="soft-btn" onClick={() => select(review)}>
              {review.title || review.filename} · {statusLabels[review.status] || review.status}
            </button>
          </p>)}
      </ReviewDialog>, document.body)}
  </>;
}
