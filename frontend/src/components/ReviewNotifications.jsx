import {Icon} from './Icon';
import React, {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {niceDate} from '../services/firebase';
import {markNotificationRead, watchNotifications} from '../services/reviews';

export function ReviewNotifications({uid}) {
  const [notices, setNotices] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => watchNotifications(uid, setNotices, failure => setError(failure.message)), [uid]);

  return <>
    <button type="button" className="compact-btn" onClick={() => setOpen(true)}>
      <Icon name="bell" /> Notifications{notices.length ? ` (${notices.length})` : ''}
    </button>
    {open && createPortal(<div className="modal-backdrop">
      <section className="app-dialog review-dialog" role="dialog" aria-modal="true" aria-label="Review Notifications">
        <button type="button" className="dialog-x" aria-label="Close notifications" onClick={() => setOpen(false)}>×</button>
        <h2>Review Notifications</h2>
        {error && <p role="alert">{error}</p>}
        {!notices.length && !error && <p>No unread notifications.</p>}
        {notices.map(notice => <article key={notice.id}>
          <h3>{notice.title}</h3>
          <p>{notice.projectName} · {notice.status.replaceAll('_', ' ')}</p>
          <p>{notice.authorName} · {niceDate(notice.createdAt)}</p>
          {notice.comment && <p>{notice.comment}</p>}
          <button type="button" className="soft-btn" onClick={() => {
            markNotificationRead(uid, notice.id).catch(failure => setError(failure.message));
          }}>Mark as read</button>
        </article>)}
      </section>
    </div>, document.body)}
  </>;
}
