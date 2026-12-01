'use strict';
const router = require('express').Router();
const controller = require('../controllers/collaborationController');

router.get('/projects/:projectId/collab-stream', controller.stream);
router.post('/projects/:projectId/collab-event', controller.event);

module.exports = router;
