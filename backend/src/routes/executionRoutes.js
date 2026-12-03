'use strict';
const router = require('express').Router();
const controller = require('../controllers/executionController');
const safe = require('../middleware/asyncHandler');
const rateLimit = require('../middleware/rateLimit');

router.post('/execute', rateLimit(req => req.user.uid, 60, 60_000), safe(controller.execute));
router.post('/execute/session', rateLimit(req => req.user.uid, 60, 60_000), safe(controller.startSession));
router.get('/execute/session/:sessionId/stream', controller.streamSession);
router.post('/execute/session/:sessionId/stdin', rateLimit(req => req.user.uid, 300, 60_000), safe(controller.sendSessionInput));
router.post('/execute/session/:sessionId/stop', safe(controller.killSession));

module.exports = router;
