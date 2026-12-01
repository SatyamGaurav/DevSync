'use strict';
const router = require('express').Router();
const controller = require('../controllers/projectController');
const safe = require('../middleware/asyncHandler');

router.get('/projects/:projectId/member-identities', safe(controller.memberIdentities));
router.get('/projects/:projectId/sync', safe(controller.getSync));
router.post('/projects/:projectId/sync', safe(controller.postSync));
router.patch('/projects/:projectId', safe(controller.rename));
router.delete('/projects/:projectId', safe(controller.remove));

module.exports = router;
