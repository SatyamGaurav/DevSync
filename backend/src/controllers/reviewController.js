'use strict';

const {decideReview} = require('../services/reviews');

async function decide(req, res) {
  const {projectId, reviewId} = req.params;
  const result = await decideReview(projectId, reviewId, req.user.uid, req.body);
  res.json(result);
}

module.exports = {decide};
