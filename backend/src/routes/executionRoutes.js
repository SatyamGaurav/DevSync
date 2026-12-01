'use strict';
const router = require('express').Router();
const controller = require('../controllers/executionController');
const safe = require('../middleware/asyncHandler');
const rateLimit = require('../middleware/rateLimit');

router.post('/execute', rateLimit(req => req.user.uid, 60, 60_000), safe(controller.execute));

module.exports = router;
