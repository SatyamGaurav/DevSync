'use strict';
// REST representation layer: React owns the actual HTML views.
function healthResponse(firebaseInitialized) {
  return {ok: true, service: 'RotSac Node API', version: '4.1', firebase: firebaseInitialized, runner: process.env.NODE_ENV === 'production' ? 'disabled' : 'docker'};
}
function errorResponse(res, status, error) { return res.status(status).json({error}); }
function apiNotFound(req, res) { return errorResponse(res, 404, 'API endpoint not found.'); }
function routeNotFound(req, res) { return errorResponse(res, 404, 'Route not found.'); }
module.exports = {healthResponse, errorResponse, apiNotFound, routeNotFound};
