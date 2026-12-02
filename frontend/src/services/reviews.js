import {
  collection, doc, getDoc, limit, onSnapshot, query,
  runTransaction, serverTimestamp, setDoc, where,
} from 'firebase/firestore';
import { db, nodeRef, projectRef, versionsRef } from './firebase';

const reviews = projectId => collection(db, 'projects', projectId, 'reviews');
const draft = (projectId, uid, fileId) => doc(db, 'projects', projectId, 'drafts', uid, 'files', fileId);

export async function loadDraft(projectId, uid, fileId) {
  return (await getDoc(draft(projectId, uid, fileId))).data();
}

export function saveDraft(projectId, uid, fileId, content, baseRevision, baseContent) {
  return setDoc(draft(projectId, uid, fileId), {content, baseRevision, baseContent, updatedAt: serverTimestamp()});
}

export async function submitReview(projectId, uid, fileId, content, baseRevision, baseContent) {
  const proposal = doc(reviews(projectId));
  const file = nodeRef(projectId, fileId);
  return runTransaction(db, async transaction => {
    const approved = (await transaction.get(file)).data();
    if (!approved || approved.trashed || approved.type !== 'file') throw new Error('The approved file is unavailable.');
    if (approved.revision !== baseRevision || approved.content !== baseContent) {
      throw new Error('The approved file changed. Rebase your draft onto the current version before submitting.');
    }
    if (approved.content === content) throw new Error('There are no changes to submit.');
    transaction.set(proposal, {
      fileId, filename: approved.name, contributorId: uid,
      baseRevision, before: approved.content, after: content,
      status: 'pending', createdAt: serverTimestamp()
    });
  });
}

export function watchPendingReviews(projectId, onChange, onError) {
  return onSnapshot(query(reviews(projectId), where('status', '==', 'pending'), limit(50)), snapshot =>
    onChange(snapshot.docs.map(item => ({id: item.id, ...item.data()}))), onError);
}

export function watchMyReviews(projectId, uid, onChange, onError) {
  return onSnapshot(query(reviews(projectId), where('contributorId', '==', uid), limit(50)), snapshot =>
    onChange(snapshot.docs.map(item => ({id: item.id, ...item.data()}))), onError);
}

export function decideReview(projectId, id, uid, decision, comment) {
  if (!['approved', 'rejected', 'changes_requested'].includes(decision)) throw new Error('Invalid review action.');
  if (decision !== 'approved' && !comment.trim()) throw new Error('Add a reason for the contributor.');
  const proposal = doc(reviews(projectId), id);
  const project = projectRef(projectId);
  return runTransaction(db, async transaction => {
    const [projectSnap, proposalSnap] = await Promise.all([transaction.get(project), transaction.get(proposal)]);
    if (projectSnap.data()?.ownerId !== uid) throw new Error('Only the project owner can review contributions.');
    const review = proposalSnap.data();
    if (review?.status !== 'pending') throw new Error('This contribution has already been reviewed.');

    if (decision === 'approved') {
      const file = nodeRef(projectId, review.fileId);
      const current = (await transaction.get(file)).data();
      if (!current || current.trashed || current.name !== review.filename ||
          current.revision !== review.baseRevision || current.content !== review.before) {
        throw new Error('The approved file has changed. Request an updated submission.');
      }
      const revision = current.revision + 1;
      const updatedAt = serverTimestamp();
      transaction.update(file, {content: review.after, revision, updatedAt, updatedBy: uid});
      transaction.set(doc(versionsRef(projectId, review.fileId), 'review_' + id), {
        content: review.after, message: 'Approved contribution ' + id, revision,
        createdAt: updatedAt, createdBy: uid
      });
      transaction.update(project, {updatedAt});
    }
    transaction.update(proposal, {status: decision, comment: comment.trim(), reviewerId: uid, reviewedAt: serverTimestamp()});
  });
}

export const enableReviews = (projectId) => setDoc(projectRef(projectId), {reviewRequired: true}, {merge: true});
