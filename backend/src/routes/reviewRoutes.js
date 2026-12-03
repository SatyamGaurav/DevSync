'use strict';

const router = require('express').Router();
const {decide} = require('../controllers/reviewController');
const safe = require('../middleware/asyncHandler');

router.post('/projects/:projectId/reviews/:reviewId/decision', safe(decide));

module.exports = router;
