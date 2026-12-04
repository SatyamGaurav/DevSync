import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ReviewDialog} from './ReviewDialog';
import {getEditorMode} from './CodeEditor';
import { CodeRunner, detectLanguage } from '../runner/codeRunner';
import { initials, nodeRef, onSnapshot } from '../services/firebase';
import { decideReview, watchMyReviews, watchProjectReviews, storeComparison, watchComparisonHistory } from '../services/reviews';
import { alignLines } from '../services/reviewDiff';
import '../styles/reviewDashboard.css';

const comparisonCache = new Map();
const statusLabels = {pending: 'Pending Review', approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes Requested'};

const filters = [['all', 'All Reviews'], ['pending', 'Pending'], ['approved', 'Approved'],
  ['changes_requested', 'Changes Requested'], ['rejected', 'Rejected']];

function StatusBadge({status}) {
  return <span className="rd-badge" data-status={status}>{statusLabels[status] || status}</span>;
}

function ReviewPerson({name}) {
  return <span className="rd-person"><span className="rd-avatar" aria-hidden="true">{initials(name)}</span>{name}</span>;
}

const dateLabel = value => value?.toDate?.().toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) || 'Just now';
const timeValue = value => value?.toMillis?.() ?? (value?.seconds || 0) * 1000;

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

export function Diff({ before, after, beforeLabel, afterLabel, changesOnly, filename }) {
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

  return <ReviewDialog label="Review contribution" className="rd-dashboard rd-detail" onClose={close}>
      <header className="rd-header">
        <button type="button" className="soft-btn rd-back" onClick={close}>Back to reviews</button>
        <div className="rd-title-row"><h2>{review.title || review.filename}</h2><StatusBadge status={review.status} /></div>
        <div className="rd-byline"><ReviewPerson name={contributorName} /><span>{projectName}</span></div>
        <dl className="rd-facts">
          <div><dt>File</dt><dd><code>{review.filename}</code></dd></div>
          <div><dt>Submitted</dt><dd>{dateLabel(review.createdAt)}</dd></div>
          {review.reviewedAt && <div><dt>Decision date</dt><dd>{dateLabel(review.reviewedAt)}</dd></div>}
        </dl>
        {review.description && <p className="review-description">{review.description}</p>}
      </header>
      {owner && <>
      <div className="rd-section-heading"><h3>Code comparison</h3><label><input type="checkbox" checked={changesOnly} onChange={e => setChangesOnly(e.target.checked)} /> Changed lines only</label></div>
      <Diff filename={review.filename} before={review.before} after={review.after} changesOnly={changesOnly} beforeLabel={`Previous Code · submission base r${review.baseRevision}`} afterLabel="Modified Code" />
      {hasConflict && <>
        <p role="alert">The approved file has changed since submission. Request changes before merging.</p>
        {currentFile && !currentFile.trashed && <Diff filename={review.filename} before={currentFile.content} after={review.after}
          beforeLabel={`Current approved code · revision ${currentFile.revision}`} afterLabel="Modified Code"
          changesOnly={changesOnly} />}
      </>}
      <section className="rd-results">
        <h3>Output comparison</h3>
        <div className="review-output-grid">
          {[[ 'Previous', comparison?.previous ], [ 'Modified', comparison?.proposed ]].map(([side, result]) =>
            <section key={side} className="review-output">
              <header><h4>{side} Output</h4>{result && <p>{outputLabel(side + ' Code Output', result)}</p>}</header>
              {result ? <div className="rd-output-content"><h5>Standard output</h5><pre>{result.stdout || '(empty)'}</pre>
                {result.stderr && <><h5>Standard error</h5><pre>{result.stderr}</pre></>}
                {result.compileOutput && <><h5>Compiler diagnostics</h5><pre>{result.compileOutput}</pre></>}
              </div> : <p className="rd-output-placeholder" role={busy ? 'status' : undefined}>
                {busy ? 'Comparing program outputs…' : executable ? 'No output recorded for this test case.' : 'Execution is unavailable for this file type.'}
              </p>}
            </section>
          )}
        </div>
      </section>
      {executable && <details className="rd-settings"><summary>Execution settings and rerun</summary>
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
      {review.comment && <section className="rd-feedback"><h3>Owner feedback</h3><p className="review-description">{review.comment}</p></section>}
      {error && <p role="alert">{error}</p>}
      {owner && review.status === 'pending' && <section className="rd-decision">
        <h3>Owner Review Decision</h3>
        <label htmlFor="review-comment">Review feedback / reason</label>
        <textarea id="review-comment" className="form-input" disabled={deciding} value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} />
        <div className="review-actions">
          <button type="button" className="dark-btn" disabled={busy || deciding || currentFile === undefined || hasConflict} onClick={() => decide('approved')}>Approve &amp; Merge</button>
          <button type="button" className="soft-btn" disabled={busy || deciding || !comment.trim()} onClick={() => decide('changes_requested')}>Request Changes</button>
          <button type="button" className="soft-btn danger-btn" disabled={busy || deciding || !comment.trim()} onClick={() => decide('rejected')}>Reject</button>
        </div>
      </section>}
  </ReviewDialog>;
}

export function ContributionReview({projectId, projectName, uid, owner, identities, onOpen}) {
  const [reviews, setReviews] = useState([]);
  const [selected, select] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!uid) return;
    setLoading(true);
    setError('');
    const received = items => { setReviews(items); setLoading(false); };
    const failed = failure => { setError(failure.message); setLoading(false); };
    return owner ? watchProjectReviews(projectId, received, failed)
      : watchMyReviews(projectId, uid, received, failed);
  }, [owner, projectId, uid]);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const nameFor = review => identities.find(item => item.uid === review.contributorId)?.displayName || review.contributorId;
  const counts = {all: reviews.length};
  for (const review of reviews) counts[review.status] = (counts[review.status] || 0) + 1;
  const needle = search.trim().toLocaleLowerCase();
  const ordered = reviews.filter(review => (status === 'all' || review.status === status) &&
    [review.title, review.filename, nameFor(review)].some(value => value?.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => (timeValue(b.createdAt) - timeValue(a.createdAt)) * (sort === 'newest' ? 1 : -1));
  const active = reviews.find(item => item.id === selected?.id) || selected;

  return <>
    <button type="button" className="compact-btn" onClick={() => {select(null); setOpen(true); onOpen();}}>
      Reviews{owner && counts.pending ? ` (${counts.pending})` : ''}
    </button>
    {open && createPortal(active ?
      <ReviewDetails key={active.id} review={active} projectId={projectId} projectName={projectName}
        contributorName={nameFor(active)} owner={owner} onClose={() => select(null)} /> :
      <ReviewDialog label="Contributions" className="rd-dashboard rd-list" onClose={() => setOpen(false)}>
        <header className="rd-header"><h2>{owner ? 'Review requests' : 'My contributions'}</h2><p>{projectName}</p></header>
        <nav className="rd-filters" aria-label="Review status">
          {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}>
            {label} <span>{counts[key] || 0}</span>
          </button>)}
        </nav>
        <div className="rd-toolbar">
          <label>Search reviews<input className="form-input" type="search" placeholder="Title, contributor, or filename" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <label>Sort by<select className="form-input" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
          </select></label>
        </div>
        {error && <p role="alert" className="rd-empty">{error}</p>}
        {loading && <p role="status" className="rd-empty">Loading reviews…</p>}
        {!error && !loading && !ordered.length && <p className="rd-empty">{reviews.length ? 'No reviews match your filters.' : 'No reviews have been submitted yet.'}</p>}
        <div className="rd-cards">
          {ordered.map(review => <article className="rd-card" key={review.id}>
            <div className="rd-title-row"><h3>{review.title || review.filename}</h3><StatusBadge status={review.status} /></div>
            <div className="rd-byline"><ReviewPerson name={nameFor(review)} /><code>{review.filename}</code><span>{dateLabel(review.createdAt)}</span></div>
            {review.description && <p className="rd-preview">{review.description}</p>}
            {!owner && review.reviewedAt && <p className="rd-reviewed">Decided {dateLabel(review.reviewedAt)}</p>}
            <button type="button" className="soft-btn" aria-label={`Open review: ${review.title || review.filename} · ${statusLabels[review.status] || review.status}`} onClick={() => select(review)}>Open review</button>
          </article>)}
        </div>
      </ReviewDialog>, document.body)}
  </>;
}
