#!/usr/bin/env node
// Runs the API and the Next.js storefront together for local development.
//
//   npm run dev                  storefront on 3000 (or next free port), API on 3001
//   npm run dev -- -p 4000       explicit storefront port (also WEB_PORT=4000)
//   API_PORT=3100 npm run dev    explicit API port
//
// The storefront port is left to Next.js: it uses 3000 and moves to the next
// free port when 3000 is taken. The API port comes from API_PORT, else PORT in
// the root .env, else 3001, and the matching NEXT_PUBLIC_API_URL is handed to
// the storefront so the two never disagree.
//
// If an API from this project is already listening on the chosen port (for
// example started with `npm run dev:api` in another terminal), it is reused
// instead of failing with EADDRINUSE.

'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FRONTEND = path.join(ROOT, 'frontend');

function readDotEnvPort() {
  try {
    const text = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    const match = text.match(/^\s*PORT\s*=\s*"?(\d+)"?\s*$/m);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

function parseWebPort(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === '-p' || arg === '--port') && /^\d+$/.test(argv[i + 1] || '')) {
      return Number(argv[i + 1]);
    }
    if (arg.startsWith('--port=') && /^\d+$/.test(arg.slice(7))) {
      return Number(arg.slice(7));
    }
  }
  return null;
}

function isOurApiRunning(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 600 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body).service === 'AffordableComfort API');
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function main() {
  const webPort = parseWebPort(process.argv.slice(2)) || Number(process.env.WEB_PORT) || null;
  const apiPort = Number(process.env.API_PORT) || readDotEnvPort() || 3001;
  const apiUrl = `http://localhost:${apiPort}`;
  const apiAlreadyRunning = await isOurApiRunning(apiPort);

  console.log('AffordableComfort dev');
  console.log(`  API        ${apiUrl}${apiAlreadyRunning ? ' (already running, reusing it)' : ''}`);
  console.log(
    `  Storefront ${webPort ? `http://localhost:${webPort}` : 'http://localhost:3000 (or the next free port)'}`
  );
  console.log('  Ctrl+C stops both.\n');

  const children = [];
  let stopping = false;

  function stopAll(code) {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }
    process.exitCode = code;
  }

  function track(name, child) {
    children.push(child);
    child.on('error', (error) => {
      console.error(`[dev] could not start ${name}: ${error.message}`);
      stopAll(1);
    });
    child.on('exit', (code, signal) => {
      if (stopping) return;
      console.error(`\n[dev] ${name} exited (${signal || `code ${code}`}); stopping the other process.`);
      stopAll(code || 1);
    });
  }

  if (!apiAlreadyRunning) {
    // --watch restarts the API whenever a server-side module changes (server.js,
    // orders.js, db.js, ...). Without it an edited orders.js kept serving the old
    // SQL from the long-running process while Next hot-reloaded the storefront,
    // so the panel rendered fields the API no longer sent. Node watches the
    // modules the process actually loaded, so the storefront is untouched.
    track(
      'API',
      spawn(process.execPath, ['--watch', 'server.js'], {
        cwd: ROOT,
        stdio: 'inherit',
        env: { ...process.env, PORT: String(apiPort) }
      })
    );
  }

  // Resolve Next's CLI directly so the child is a single process: killing it on
  // Ctrl+C cannot leave an orphaned dev server behind the npm wrapper.
  let nextBin = null;
  try {
    nextBin = require.resolve('next/dist/bin/next', { paths: [FRONTEND] });
  } catch {
    nextBin = null;
  }

  const webEnv = {
    ...process.env,
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || apiUrl
  };
  const webArgs = ['dev'];
  if (webPort) webArgs.push('-p', String(webPort));

  const web = nextBin
    ? spawn(process.execPath, [nextBin, ...webArgs], {
        cwd: FRONTEND,
        stdio: 'inherit',
        env: webEnv
      })
    : spawn(
        process.platform === 'win32' ? 'npm.cmd' : 'npm',
        ['run', 'dev', ...(webPort ? ['--', '-p', String(webPort)] : [])],
        { cwd: FRONTEND, stdio: 'inherit', env: webEnv }
      );
  track('Storefront', web);

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => stopAll(0));
  }
}

main();
