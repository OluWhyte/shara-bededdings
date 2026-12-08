// Vercel entry point.
//
// The whole Express app is served as a single serverless function. `server.js`
// already exports the app and only calls `app.listen()` when it is run
// directly (`node server.js`), so the same file works locally and on Vercel.
//
// `vercel.json` rewrites every path to this function, which is why Express's
// own routes (`/api/health`, `/api/products`, ...) are still what match.
module.exports = require('../server');
