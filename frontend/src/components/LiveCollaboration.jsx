import React, {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {watchDrafts} from '../services/reviews';
import {errorMessage, initials, relativeDate} from '../services/firebase';
import {CodeEditor} from './CodeEditor';
import {ReviewDialog} from './ReviewDialog';
import {Icon} from './Icon';

function MemberWorkspace({projectId, member, nodes}) {
  const [drafts, setDrafts] = useState(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');

  useEffect(() => watchDrafts(projectId, member.uid, setDrafts, failure => {
    setDrafts(null);
    setError(errorMessage(failure));
  }), [projectId, member.uid]);

  const activeSession = member.session;
  const hasDraftWorkspace = !activeSession || activeSession.workspaceUid === member.uid;
  const files = nodes.filter(node => node.type === 'file' && !node.trashed);
  const active = files.find(node => node.id === selected) ??
    files.find(node => node.id === activeSession?.fileId) ?? files[0];

  function filePath(node) {
    const parts = [node.name];
    const visited = new Set([node.id]);
    let parentId = node.parentId;
    while (parentId && !visited.has(parentId)) {
      const parent = nodes.find(item => item.id === parentId);
      if (!parent) break;
      visited.add(parent.id);
      parts.unshift(parent.name);
      parentId = parent.parentId;
    }
    return parts.join('/');
  }

  return <>
    <h2>{member.displayName}’s workspace</h2>
    <p>Read only · {activeSession ? 'Following live cursor' : 'Member is offline'}</p>
    {error && <p role="alert">{error}</p>}
    {!error && !drafts && <p role="status">Loading workspace…</p>}
    {drafts && active && <>
      {selected && activeSession && <button type="button" className="soft-btn" onClick={() => setSelected('')}>Resume following file</button>}
      <label htmlFor="collaboration-file">File</label>
      <select id="collaboration-file" className="form-input" value={active.id} onChange={event => setSelected(event.target.value)}>
        {files.map(node => <option key={node.id} value={node.id}>{filePath(node)}{hasDraftWorkspace && drafts.has(node.id) ? ' (draft)' : ''}</option>)}
      </select>
      <div style={{height: 'min(45vh, 28rem)'}}>
        <CodeEditor filename={active.name} fileId={active.id} value={(hasDraftWorkspace ? drafts.get(active.id)?.content : undefined) ?? active.content}
          remoteUsers={activeSession ? [activeSession] : []} followCursor={Boolean(!selected && activeSession)} readOnly />
      </div>
    </>}
    {drafts && !active && <p>This workspace has no files.</p>}
  </>;
}

export function LiveCollaboration({projectId, members, identities, sessions, nodes, uid, error, onOpen}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const identityByUid = new Map(identities.map(identity => [identity.uid, identity]));
  const sessionByUid = new Map();
  for (const session of sessions) {
    if (!session.uid) continue;
    const previous = sessionByUid.get(session.uid);
    if (!previous || (session.fileId && !previous.fileId) ||
        (Boolean(session.fileId) === Boolean(previous.fileId) && previous.lastActive < session.lastActive)) sessionByUid.set(session.uid, session);
  }
  const people = members.map(member => ({
    uid: member.userId, role: member.role,
    displayName: identityByUid.get(member.userId)?.displayName || sessionByUid.get(member.userId)?.userName || 'Member',
    memberId: identityByUid.get(member.userId)?.memberId,
    session: sessionByUid.get(member.userId)
  }));
  const onlineCount = new Set([uid, ...sessionByUid.keys()]).size;
  const viewed = people.find(person => person.uid === selected);

  return <>
    <button type="button" className="compact-btn" onClick={() => { setSelected(null); setOpen(true); onOpen(); }}>
      <Icon name="members" /> {onlineCount} online{error ? ' · Error' : ''}
    </button>
    {open && createPortal(<ReviewDialog label="Live Collaboration" onClose={() => setOpen(false)}>
        {error && <p role="alert">{error}</p>}
        {viewed ? <>
          <button type="button" className="soft-btn" onClick={() => setSelected(null)}>Stop Following</button>
          <MemberWorkspace key={viewed.uid} projectId={projectId} member={viewed} nodes={nodes} />
        </> : <>
          <h2>Live Collaboration</h2>
          {people.map(person => {
            const {session} = person;
            const isCurrent = person.uid === uid;
            const status = isCurrent ? 'Online' : session?.isTyping ? 'Typing' : session?.idle ? 'Idle' : session ? 'Online' : 'Offline';
            return <div className="review-actions" key={person.uid}>
              <span className="collab-avatar-pill" style={{backgroundColor: session?.color?.hex || '#475569'}}>{initials(person.displayName)}</span>
              <strong>{person.displayName}{isCurrent ? ' (you)' : ''}</strong>
              {person.memberId && <span>{person.memberId}</span>}
              <span>{status}{session?.filename ? ` · ${session.filename}` : ''}</span>
              {session && <span>{relativeDate(session.lastActive)}</span>}
              {!isCurrent && <button type="button" className="soft-btn" onClick={() => setSelected(person.uid)}>{session ? 'Follow cursor' : 'View workspace'}</button>}
            </div>;
          })}
        </>}
    </ReviewDialog>, document.body)}
  </>;
}
