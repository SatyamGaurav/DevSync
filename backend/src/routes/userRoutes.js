'use strict';
const router = require('express').Router();
const controller = require('../controllers/userController');
const safe = require('../middleware/asyncHandler');

router.get('/me', safe(controller.me));

module.exports = router;
