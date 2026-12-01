'use strict';
const app = require('./app');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';

app.listen(PORT, HOST, () => console.log(`RotSac v4.1 at http://${HOST}:${PORT} · Node.js API`));
