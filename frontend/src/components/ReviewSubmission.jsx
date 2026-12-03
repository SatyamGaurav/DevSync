import React, {useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {ReviewDialog} from './ReviewDialog';
import {alignLines} from '../services/reviewDiff';

export function ReviewSubmission({file, before, after, onSubmit, onClose}) {
  const [title, setTitle] = useState(file.name);
  const [description, setDescription] = useState('');
  const [stdin, setStdin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changes = useMemo(() => alignLines(before, after).filter(row => row.changed), [before, after]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit({title: title.trim(), description: description.trim(), stdin});
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    const dirty = title !== file.name || description || stdin;
    if (!dirty || window.confirm('Discard the unsaved submission details?')) onClose();
  }

  return createPortal(<ReviewDialog label="Export for Review" onClose={close}>
    <form onSubmit={submit}>
      <h2>Export for Review</h2>
      <p>The project owner will review these changes before they appear in the main file.</p>
      <p>{file.name} · +{changes.filter(row => row.newNumber).length} −{changes.filter(row => row.oldNumber).length}</p>
      <label htmlFor="review-title">Title</label>
      <input className="form-input" id="review-title" maxLength={120} value={title} onChange={event => setTitle(event.target.value)} required />
      <label htmlFor="review-description">Description</label>
      <textarea className="form-input" id="review-description" maxLength={1000} value={description} onChange={event => setDescription(event.target.value)} />
      <label htmlFor="review-input">Standard input</label>
      <textarea className="form-input" id="review-input" maxLength={16000} value={stdin} onChange={event => setStdin(event.target.value)} />
      {error && <p role="alert">{error}</p>}
      <div className="review-actions">
        <button type="button" className="soft-btn" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="dark-btn" disabled={busy || !title.trim()}>Submit for Review</button>
      </div>
    </form>
  </ReviewDialog>, document.body);
}
