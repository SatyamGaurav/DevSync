import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import { CodeRunner, detectLanguage } from '../runner/codeRunner';
import { niceDate } from '../services/firebase';
import { decideReview, enableReviews, watchMyReviews, watchPendingReviews } from '../services/reviews';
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

function ReviewDetails({review, projectId, uid, owner, onClose}) {
  const [changesOnly, setChangesOnly] = useState(true);
  const [input, setInput] = useState('');
  const [comparison, setComparison] = useState(null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const runs = useRef([]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; runs.current.forEach(runner => runner.stop(true)); };
  }, []);
  const executable = ['javascript','python','c','cpp','java','go','rust'].includes(detectLanguage(review.filename));

  function execute(code) {
    return new Promise(resolve => {
      const started = performance.now();
      const output = {stdout: '', stderr: ''};
      const runner = new CodeRunner({
        onOutput(text, kind) {
          if (kind === 'stdout') output.stdout += text;
          if (kind === 'stderr' || kind === 'error') output.stderr += text;
        },
        onStatusChange(status, running) {
          if (!running) resolve({...output, status, elapsedMs: Math.round(performance.now() - started)});
        }
      });
      runs.current.push(runner);
      runner.run({name: review.filename, code, stdin: input, projectId}).catch(error => {
        resolve({...output, stderr: error.message, status: 'ERROR', elapsedMs: Math.round(performance.now() - started)});
      });
    });
  }

  async function compare() {
    setBusy(true);
    setError('');
    const previous = await execute(review.before);
    if (!mounted.current) return;
    const proposed = await execute(review.after);
    if (!mounted.current) return;
    setComparison({previous, proposed, input});
    runs.current = [];
    setBusy(false);
  }

  async function decide(action) {
    setBusy(true);
    setError('');
    try {
      await decideReview(projectId, review.id, uid, action, comment);
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return <div className="modal-backdrop">
    <section className="app-dialog review-dialog" role="dialog" aria-modal="true" aria-label="Review contribution">
      <button type="button" className="dialog-x" aria-label="Close review" onClick={onClose}>×</button>
      <h2>{review.filename}</h2>
      <p>{review.contributorId} · {niceDate(review.createdAt)} · {review.status.replaceAll('_', ' ')}</p>
      <label><input type="checkbox" checked={changesOnly} onChange={e => setChangesOnly(e.target.checked)} /> Changed lines only</label>
      <Diff before={review.before} after={review.after} changesOnly={changesOnly} beforeLabel="Approved code" afterLabel="Proposed code" />
      {owner && executable && <>
        <label htmlFor="review-stdin">Standard input for both versions</label>
        <textarea id="review-stdin" className="form-input" value={input} disabled={busy} onChange={e => setInput(e.target.value)} maxLength={16000} />
        <button className="soft-btn" type="button" disabled={busy} onClick={compare}>Run both versions</button>
      </>}
      {comparison && <>
        <h3>Test input</h3><pre>{comparison.input || '(empty)'}</pre>
        <Diff before={comparison.previous.stdout} after={comparison.proposed.stdout} beforeLabel={`Previous stdout · ${comparison.previous.status} · ${comparison.previous.elapsedMs} ms total`} afterLabel={`Updated stdout · ${comparison.proposed.status} · ${comparison.proposed.elapsedMs} ms total`} />
        <Diff before={comparison.previous.stderr} after={comparison.proposed.stderr} beforeLabel="Previous diagnostics" afterLabel="Updated diagnostics" />
      </>}
      {review.comment && <p>{review.comment}</p>}
      {error && <p role="alert">{error}</p>}
      {owner && review.status === 'pending' && <>
        <label htmlFor="review-comment">Review comment</label>
        <textarea id="review-comment" className="form-input" disabled={busy} value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} />
        <div className="review-actions">
          <button type="button" className="dark-btn" disabled={busy} onClick={() => decide('approved')}>Approve</button>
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
    return owner ? watchPendingReviews(projectId, setReviews, failed)
      : watchMyReviews(projectId, uid, setReviews, failed);
  }, [enabled, owner, projectId, uid]);
  const ordered = [...reviews].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

  return <>
    <button type="button" className="compact-btn" onClick={() => {select(null); setOpen(true);}}>
      Reviews{owner && reviews.length > 0 ? ` (${reviews.length})` : ''}
    </button>
    {open && createPortal(selected ?
      <ReviewDetails key={selected.id} review={reviews.find(item => item.id === selected.id) || selected} projectId={projectId} uid={uid} owner={owner} onClose={() => select(null)} /> :
      <div className="modal-backdrop">
        <section className="app-dialog review-dialog" role="dialog" aria-modal="true" aria-label="Contributions">
          <button type="button" className="dialog-x" aria-label="Close reviews" onClick={() => setOpen(false)}>×</button>
          <h2>{owner ? 'Pending contributions' : 'My contributions'}</h2>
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
