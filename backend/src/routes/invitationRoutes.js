'use strict';
const router = require('express').Router();
const controller = require('../controllers/invitationController');
const safe = require('../middleware/asyncHandler');
const rateLimit = require('../middleware/rateLimit');

router.get('/invitations', safe(controller.list));
router.post('/invitations/:projectId/respond', safe(controller.respond));
router.get('/projects/:projectId/member-invitations', safe(controller.listForProject));
router.post('/projects/:projectId/member-invitations', rateLimit(req => req.user.uid, 20, 3600_000), safe(controller.send));
router.post('/projects/:projectId/member-invitations/:recipientUid/revoke', safe(controller.revoke));

module.exports = router;
