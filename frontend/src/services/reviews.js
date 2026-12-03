import {
  addDoc, collection, doc, getDoc, limit, onSnapshot, orderBy, query,
  runTransaction, serverTimestamp, setDoc, where,
} from 'firebase/firestore';
import { db, nodeRef, projectRef } from './firebase';
import { apiFetch } from './api';

const reviews = projectId => collection(db, 'projects', projectId, 'reviews');
const draft = (projectId, uid, fileId) => doc(db, 'projects', projectId, 'drafts', uid, 'files', fileId);

export function watchDrafts(projectId, uid, onChange, onError) {
  return onSnapshot(collection(db, 'projects', projectId, 'drafts', uid, 'files'), snapshot =>
    onChange(new Map(snapshot.docs.map(item => [item.id, item.data()]))), onError);
}

export async function loadDraft(projectId, uid, fileId) {
  return (await getDoc(draft(projectId, uid, fileId))).data();
}

export function saveDraft(projectId, uid, fileId, content, baseRevision, baseContent) {
  return setDoc(draft(projectId, uid, fileId), {content, baseRevision, baseContent, updatedAt: serverTimestamp()});
}

export async function submitReview(projectId, uid, fileId, content, baseRevision, baseContent, {title, description, stdin}) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
    JSON.stringify([uid, fileId, baseRevision, baseContent, content])
  ));
  const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const proposal = doc(reviews(projectId), id);
  const file = nodeRef(projectId, fileId);
  try {
    await runTransaction(db, async transaction => {
      const approved = (await transaction.get(file)).data();
      if (!approved || approved.trashed || approved.type !== 'file') throw new Error('The approved file is unavailable.');
      if (approved.revision !== baseRevision || approved.content !== baseContent) {
        throw new Error('The approved file changed. Review the current version before submitting again.');
      }
      if (approved.content === content) throw new Error('There are no changes to submit.');
      transaction.set(proposal, {
        fileId, filename: approved.name, contributorId: uid,
        baseRevision, before: approved.content, after: content, title, description, stdin,
        status: 'pending', createdAt: serverTimestamp()
      });
    });
  } catch (error) {
    if (error.code === 'permission-denied') {
      const duplicate = await getDoc(proposal).catch(() => null);
      if (duplicate?.exists()) throw new Error('These changes have already been submitted.');
    }
    throw error;
  }
}

export function watchProjectReviews(projectId, onChange, onError) {
  return onSnapshot(query(reviews(projectId), orderBy('createdAt', 'desc'), limit(50)), snapshot =>
    onChange(snapshot.docs.map(item => ({id: item.id, ...item.data()}))), onError);
}

export function watchMyReviews(projectId, uid, onChange, onError) {
  return onSnapshot(query(reviews(projectId), where('contributorId', '==', uid), limit(50)), snapshot =>
    onChange(snapshot.docs.map(item => ({id: item.id, ...item.data()}))), onError);
}

export function decideReview(projectId, id, decision, comment) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/reviews/${encodeURIComponent(id)}/decision`, {
    method: 'POST', body: {decision, comment}
  });
}

export function watchNotifications(uid, onChange, onError) {
  const notices = collection(db, 'users', uid, 'notifications');
  return onSnapshot(query(notices, where('read', '==', false), limit(50)), snapshot =>
    onChange(snapshot.docs.map(item => ({id: item.id, ...item.data()}))), onError);
}

export function markNotificationRead(uid, id) {
  return setDoc(doc(db, 'users', uid, 'notifications', id), {read: true}, {merge: true});
}

const comparisonRuns = (projectId, reviewId) => collection(doc(reviews(projectId), reviewId), 'runs');

export function storeComparison(projectId, reviewId, result) {
  return addDoc(comparisonRuns(projectId, reviewId), {...result, createdAt: serverTimestamp()});
}

export function watchComparisonHistory(projectId, reviewId, onChange, onError) {
  const recent = query(comparisonRuns(projectId, reviewId), orderBy('createdAt', 'desc'), limit(10));
  return onSnapshot(recent, snapshot => onChange(snapshot.docs.map(item => ({id: item.id, ...item.data()}))), onError);
}

export const enableReviews = (projectId) => setDoc(projectRef(projectId), {reviewRequired: true}, {merge: true});
