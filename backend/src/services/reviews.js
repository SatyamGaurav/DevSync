'use strict';

const {validProjectId} = require('./invitations');
const {db, admin} = require('../config/firebase');

const decisions = new Set(['approved', 'rejected', 'changes_requested']);
const fail = (status, message) => Object.assign(new Error(message), {status});

async function decideReview(projectId, reviewId, uid, body) {
  if (!db) throw fail(503, 'Reviews require Firebase.');
  if (!validProjectId(projectId) || !/^[A-Za-z0-9_-]{1,120}$/.test(reviewId)) {
    throw fail(400, 'Invalid review reference.');
  }
  const {decision, comment = ''} = body || {};
  if (!decisions.has(decision) || typeof comment !== 'string' || comment.length > 1000 ||
      (decision !== 'approved' && !comment.trim())) {
    throw fail(400, 'Choose a valid decision and give a reason when required.');
  }
  const project = db.doc(`projects/${projectId}`);
  const proposal = project.collection('reviews').doc(reviewId);

  return db.runTransaction(async transaction => {
    const [projectSnapshot, authorSnapshot] = await Promise.all([
      transaction.get(project), transaction.get(db.collection('users').doc(uid))
    ]);
    const projectData = projectSnapshot.data();
    if (projectData?.ownerId !== uid) throw fail(403, 'Only the project owner can decide reviews.');
    const review = (await transaction.get(proposal)).data();
    if (review?.status !== 'pending') throw fail(409, 'This review is no longer pending.');
    const member = project.collection('members').doc(review.contributorId);
    if ((await transaction.get(member)).data()?.role !== 'editor') {
      throw fail(409, 'The contributor no longer has editor access.');
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    if (decision === 'approved') {
      const file = project.collection('nodes').doc(review.fileId);
      const current = (await transaction.get(file)).data();
      if (current?.type !== 'file' || current.trashed || current.name !== review.filename ||
          current.revision !== review.baseRevision || current.content !== review.before) {
        throw fail(409, 'The approved file has changed. Request a revised submission.');
      }
      if (typeof review.after !== 'string' || review.after.length > 150000) {
        throw fail(409, 'The review snapshot is invalid.');
      }
      const revision = current.revision + 1;
      transaction.update(file, {content: review.after, revision, updatedAt: now, updatedBy: uid});
      transaction.create(file.collection('versions').doc(`review_${reviewId}`), {
        content: review.after, message: 'Approved contribution',
        revision, createdAt: now, createdBy: uid, contributorId: review.contributorId, reviewId
      });
      transaction.update(project, {updatedAt: now});
    }

    const notice = db.collection('users').doc(review.contributorId).collection('notifications')
      .doc(`${projectId}_${reviewId}`);
    transaction.create(notice, {
      projectId, reviewId, projectName: projectData.name,
      title: review.title || review.filename, status: decision,
      authorId: uid, authorName: authorSnapshot.data()?.displayName || 'Project owner',
      comment: comment.trim(), createdAt: now, read: false
    });
    transaction.update(proposal, {status: decision, comment: comment.trim(), reviewerId: uid, reviewedAt: now});
    return {status: decision};
  });
}

module.exports = {decideReview};
