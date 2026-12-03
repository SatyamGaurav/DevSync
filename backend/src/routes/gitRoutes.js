'use strict';
const router = require('express').Router();
const controller = require('../controllers/gitController');
const safe = require('../middleware/asyncHandler');
const rateLimit = require('../middleware/rateLimit');

router.get('/projects/:projectId/git/status', safe(controller.status));
router.post('/projects/:projectId/git/status', safe(controller.status));
router.post('/projects/:projectId/git/init', safe(controller.init));
router.post('/projects/:projectId/git/stage', safe(controller.stage));
router.post('/projects/:projectId/git/unstage', safe(controller.unstage));
router.post('/projects/:projectId/git/commit', safe(controller.commit));
router.post('/projects/:projectId/git/branch', safe(controller.branch));
router.post('/projects/:projectId/git/checkout', safe(controller.checkout));
router.post('/projects/:projectId/git/merge', safe(controller.merge));
router.post('/projects/:projectId/git/remote', safe(controller.setRemote));
router.post('/projects/:projectId/git/push', rateLimit(req => req.user.uid, 30, 60_000), safe(controller.push));
router.post('/projects/:projectId/git/pull', rateLimit(req => req.user.uid, 30, 60_000), safe(controller.pull));
router.post('/projects/:projectId/git/diff', safe(controller.diff));
router.post('/projects/:projectId/terminal/session', rateLimit(req => req.user.uid, 120, 60_000), safe(controller.startTerminalSession));

module.exports = router;
