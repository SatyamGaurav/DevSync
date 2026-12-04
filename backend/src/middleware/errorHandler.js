'use strict';
const {apiNotFound, routeNotFound, errorResponse} = require('../views/responses');

function errorHandler(error, req, res, next) {
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  return errorResponse(res, status, status >= 500 ? (error.publicMessage || 'Server error. Check the Node terminal.') : error.message);
}
module.exports = {apiNotFound, routeNotFound, errorHandler};
