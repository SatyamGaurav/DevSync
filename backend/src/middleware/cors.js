'use strict';

const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean));
const rotSacOrigin = 'https://rotsac-vgit.netlify.app';
const rotSacPreviews = /^https:\/\/(?:deploy-preview-[1-9][0-9]*|[0-9a-f]{24})--rotsac-vgit\.netlify\.app$/;

function cors(req, res, next) {
  const origin = req.get('Origin');
  res.vary('Origin');
  if (origin && (allowedOrigins.has(origin) || (allowedOrigins.has(rotSacOrigin) && rotSacPreviews.test(origin)))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Member-Id, X-User-Uid');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  if (req.method === 'OPTIONS') return res.sendStatus(403);
  next();
}

module.exports = cors;
