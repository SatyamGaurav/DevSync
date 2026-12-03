'use strict';
const router = require('express').Router();
const {health} = require('../controllers/healthController');
const rateLimit = require('../middleware/rateLimit');
const requireAuth = require('../middleware/auth');

router.get('/health', health);
router.use(rateLimit(req => req.ip, 200, 60_000));
router.use(require('./emailOtpRoutes'));
router.use(requireAuth);
router.use(require('./userRoutes'));
router.use(require('./invitationRoutes'));
router.use(require('./projectRoutes'));
router.use(require('./reviewRoutes'));
router.use(require('./executionRoutes'));
router.use(require('./gitRoutes'));
router.use(require('./collaborationRoutes'));

module.exports = router;
