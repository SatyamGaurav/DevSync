'use strict';
require('dotenv').config();
const express = require('express');
const cors = require('./middleware/cors');
const securityHeaders = require('./middleware/securityHeaders');
const {apiNotFound, routeNotFound, errorHandler} = require('./middleware/errorHandler');
const apiRoutes = require('./routes');

const app = express();
app.use(cors);
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({limit: '125kb'}));
app.use('/api', apiRoutes);
app.use('/api', apiNotFound);
app.use(routeNotFound);
app.use(errorHandler);

module.exports = app;
