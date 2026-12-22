const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// frontend/src/lib/errors.ts is the only place that decides what an admin reads
// when something fails, and the frontend has no test runner of its own. errors.ts
// only pulls in ApiError from api.ts, so compile those two files into a temp
// folder (about 0.1s) and exercise the emitted JavaScript. When the frontend's
// dependencies are not installed there is no compiler to call, so the tests are
// skipped rather than failing the server suite.
const FRONTEND = path.join(__dirname, '..', 'frontend');
const TSC = path.join(FRONTEND, 'node_modules', 'typescript', 'bin', 'tsc');

function compileErrors() {
  if (!fs.existsSync(TSC)) return null;
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shara-errors-'));
  const { version } = JSON.parse(
    fs.readFileSync(path.join(FRONTEND, 'node_modules', 'typescript', 'package.json'), 'utf8')
  );
  const args = [
    '--target', 'es2020',
    '--module', 'commonjs',
    '--skipLibCheck',
    '--types', 'node',
    '--outDir', outDir
  ];
  // TypeScript 7 refuses a command-line file list while a tsconfig.json exists.
  if (Number(version.split('.')[0]) >= 7) args.unshift('--ignoreConfig');
  args.push(
    path.join(FRONTEND, 'src', 'lib', 'errors.ts'),
    path.join(FRONTEND, 'src', 'lib', 'api.ts')
  );
  try {
    // cwd matters: --types node resolves @types/node from the frontend install.
    execFileSync(process.execPath, [TSC, ...args], {
      cwd: FRONTEND,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (error) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw new Error(
      `Could not compile frontend/src/lib/errors.ts for the test:\n${error.stdout || ''}${error.stderr || ''}`
    );
  }
  return outDir;
}

const compiledDir = compileErrors();
const skip = compiledDir ? false : 'frontend dependencies are not installed';
let compiled = null;

if (compiledDir) {
  compiled = {
    api: require(path.join(compiledDir, 'api.js')),
    errors: require(path.join(compiledDir, 'errors.js'))
  };
  test.after(() => fs.rmSync(compiledDir, { recursive: true, force: true }));
}

const FALLBACK = 'Could not save the product. Please try again.';

test('describeError maps each HTTP failure to its own pop-up', { skip }, () => {
  const { ApiError } = compiled.api;
  const { describeError } = compiled.errors;
  const cases = [
    [401, 'Invalid or expired access token', 'session'],
    [403, 'Administrator privileges required', 'forbidden'],
    [404, 'Product not found', 'not_found'],
    [413, 'Image is larger than 4 MB', 'too_large'],
    [409, 'You cannot remove your own admin role.', 'conflict'],
    [429, 'Too many requests', 'rate_limit'],
    [408, 'Request timed out', 'timeout'],
    [400, 'name is required', 'invalid'],
    [422, 'price must be a number', 'invalid'],
    [500, 'relation "products" does not exist', 'server']
  ];

  for (const [status, message, expected] of cases) {
    const friendly = describeError(new ApiError(message, status), FALLBACK);
    assert.equal(friendly.code, expected, `HTTP ${status} should map to ${expected}`);
    // Every pop-up carries a headline and a next step, never the raw upstream text.
    assert.ok(friendly.title.length > 0);
    assert.ok(friendly.hint.length > 0);
  }

  // The API's lower-case validation hints are turned into sentences.
  assert.equal(
    describeError(new ApiError('name is required', 400), FALLBACK).message,
    'Name is required'
  );
});

test('describeError prefers the API code over the status code', { skip }, () => {
  const { ApiError } = compiled.api;
  const { describeError } = compiled.errors;

  // Database outages win over auth errors: a paused Supabase project also makes
  // Supabase Auth answer 401 / "Database error querying schema", and signing the
  // admin out would not fix the outage.
  const outageWithAuthStatus = new ApiError('Invalid or expired access token', 401, {
    error: 'Invalid or expired access token',
    code: 'DB_UNAVAILABLE'
  });
  assert.equal(describeError(outageWithAuthStatus, FALLBACK).code, 'database');

  // The 503 the API sends when it cannot reach Postgres.
  const outage = new ApiError('The store database is not reachable right now.', 503, {
    error: 'The store database is not reachable right now.',
    code: 'DB_UNAVAILABLE'
  });
  const friendly = describeError(outage, FALLBACK);
  assert.equal(friendly.code, 'database');
  assert.equal(friendly.title, 'The database is not answering');
  assert.match(friendly.message, /database/i);

  // Upstream wording with no code still maps to the same pop-up.
  for (const raw of [
    'The database is currently not reachable',
    'Database error querying schema',
    'TypeError: fetch failed',
    'PGRST003: Timed out acquiring connection',
    'This project is paused due to inactivity'
  ]) {
    assert.equal(
      describeError(new ApiError(raw, 500), FALLBACK).code,
      'database',
      `"${raw}" should be reported as a database outage`
    );
    assert.equal(describeError(new Error(raw), FALLBACK).code, 'database');
  }

  // A 409 that names the clash reads better as "already taken" than as a refusal.
  // This is the shape fail() returns for a 23505 unique violation.
  assert.equal(
    describeError(new ApiError('That value is already in use.', 409)).code,
    'duplicate'
  );
  assert.equal(
    describeError(new ApiError('slug already in use', 400, { code: 'DUPLICATE' })).code,
    'duplicate'
  );
  assert.equal(
    describeError(new ApiError('Refused by rule', 400, { code: 'RULE' })).code,
    'conflict'
  );
  assert.equal(describeError(new ApiError('Bad field', 500, { code: 'INVALID' })).code, 'invalid');
});

test('describeError reports an unreachable API as offline, not as a database outage', { skip }, () => {
  const { ApiError } = compiled.api;
  const { describeError } = compiled.errors;
  const offline = new ApiError('Cannot reach the API at http://localhost:3001.', 0);

  assert.equal(describeError(offline, FALLBACK).code, 'offline');
  assert.equal(describeError(offline).title, 'Cannot reach the shop server');

  // The hint differs between the deployed shop and a local build.
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.match(describeError(offline).hint, /internet connection/i);
    process.env.NODE_ENV = 'development';
    assert.match(describeError(offline).hint, /npm run dev/i);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('describeError hides library placeholders behind the page fallback', { skip }, () => {
  const { ApiError } = compiled.api;
  const { describeError } = compiled.errors;
  const cases = [
    new ApiError('Something went wrong. Please try again.', 500),
    new ApiError('Request failed (HTTP 500).', 500),
    new ApiError('Internal server error', 400),
    new ApiError('The store is temporarily unavailable. Please try again shortly.', 400)
  ];

  for (const error of cases) {
    const friendly = describeError(error, FALLBACK);
    assert.ok(
      friendly.message.includes(FALLBACK),
      `"${error.message}" should fall back to the page wording, got "${friendly.message}"`
    );
  }

  // Nothing recognisable at all: the fallback becomes the headline.
  assert.deepEqual(describeError('Request failed (HTTP 418).', FALLBACK), {
    code: 'unknown',
    title: FALLBACK,
    message: '',
    hint: ''
  });
});

test('formError keeps page-written validation copy as is', { skip }, () => {
  const { formError } = compiled.errors;

  assert.deepEqual(formError('Add at least one photo.'), {
    code: 'invalid',
    title: 'Check the form',
    message: 'Add at least one photo.',
    hint: ''
  });
  assert.equal(formError('Pick a category.', 'Missing details').title, 'Missing details');
});
