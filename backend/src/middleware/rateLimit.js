'use strict';
function rateLimit(key, max, windowMs) {
  const buckets = new Map();
  return (req, res, next) => {
    const id = key(req);
    const now = Date.now();
    let row = buckets.get(id);
    if (!row || now > row.reset) {
      row = {reset: now + windowMs, count: 0};
      buckets.set(id, row);
    }
    if (++row.count > max) return res.status(429).json({error: 'Too many requests. Try again shortly.'});
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) {
        if (v.reset < now) buckets.delete(k);
      }
    }
    next();
  };
}
module.exports = rateLimit;
