'use strict';
const {firebaseInitialized} = require('../config/firebase');
const {healthResponse} = require('../views/responses');
function health(req, res) { return res.json(healthResponse(firebaseInitialized)); }
module.exports = {health};
