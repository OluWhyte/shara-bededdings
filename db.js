// Single data layer for the API.
//
// Architecture: the API service owns every operation. There are no database
// triggers and no stored procedures - each operation is one JavaScript function
// that runs inside one Postgres transaction (`begin ... commit`), so it either
// completes in full or leaves nothing behind. Postgres keeps the declarative
// parts only: column types, constraints, indexes and the RLS policies that
// guard the public PostgREST surface.
//
// Supabase's query API (PostgREST) is no longer used for data access. The only
// Supabase services left in the request path are the ones that are not the
// database: Auth (token verification) and Storage (image uploads).
//
// The connection uses a dedicated `app_api` login role (supabase/api_role.sql)
// through DATABASE_URL. The role is not the table owner and does not bypass
// RLS; the policies in supabase/policies.sql grant it exactly the tables the
// API touches. Unlike the old per-caller-JWT design, a leaked DATABASE_URL now
// carries the API's own data access: it is a server-side secret with the same
// trust level as the code, so keep it out of logs and client bundles.

const { Pool, types } = require('pg');

// node-postgres returns numeric and bigint columns as strings (to protect
// precision). The previous data path (PostgREST) sent them as JSON numbers and
// the storefront's TypeScript types expect numbers, so parse them numerically.
// Money columns are decimal(10,2)/decimal(12,2), well inside a double's exact
// range for the values this store trades in, and the only bigint this API reads
// is count(*) for the admin user directory.
const NUMERIC_OID = 1700;
const INT8_OID = 20;
types.setTypeParser(NUMERIC_OID, (value) => (value === null ? null : Number(value)));
types.setTypeParser(INT8_OID, (value) => (value === null ? null : Number(value)));

// The pooler's certificate chain roots at Supabase's own self-signed CA
// ("Supabase Root 2021 CA", valid to 2031), which is not in Node's trust store.
// pg 8.23 also treats sslmode=require as verify-full, so the plain connection
// string Supabase hands out fails with SELF_SIGNED_CERT_IN_CHAIN. Pinning the
// root keeps certificate and hostname verification switched on without
// depending on a certificate file the serverless bundle would have to ship. Set
// DATABASE_CA to a PEM to rotate the trust anchor without a code change.
const SUPABASE_ROOT_CA_2021_PEM = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----`;

// The TLS settings for the database connection: verify the server against the
// pinned root (or an operator-supplied PEM) and the hostname against the cert.
function databaseSsl(env = process.env) {
  const override = String((env && env.DATABASE_CA) || '').trim();
  return {
    ca: override || SUPABASE_ROOT_CA_2021_PEM,
    rejectUnauthorized: true
  };
}

// The connection string handed to pg. TLS query parameters are stripped because
// the pool supplies the pinned CA itself - pg lets a connection string override
// an explicit `ssl` option, so leaving an sslmode in the URL would silently
// discard the pinned root (and sslmode=require alone fails against Supabase's
// self-signed chain). An explicit sslmode=disable is kept so a local, non-TLS
// database still works. Returns null for anything that is not a postgres URL.
function normalizeDatabaseUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!/^postgres(ql)?:$/i.test(url.protocol) || !url.hostname) return null;

  const explicitlyDisabled = (url.searchParams.get('sslmode') || '').toLowerCase() === 'disable';
  for (const key of ['sslmode', 'uselibpqcompat', 'sslrootcert', 'sslcert', 'sslkey']) {
    url.searchParams.delete(key);
  }
  if (explicitlyDisabled) url.searchParams.set('sslmode', 'disable');
  return url.toString();
}

// True when the API has a usable database connection string. Every operation
// needs it; a request without it answers 503 DATABASE_NOT_CONFIGURED rather
// than half-working.
function databaseConfigured(env = process.env) {
  return Boolean(normalizeDatabaseUrl(env && env.DATABASE_URL));
}

let pool = null;
let poolUrl = null;

// One small pool per warm serverless instance (Vercel reuses the module), with
// allowExitOnIdle so an idle function is not kept alive by the pool.
function getPool(env = process.env) {
  const url = normalizeDatabaseUrl(env && env.DATABASE_URL);
  if (!url) return null;
  if (pool && poolUrl === url) return pool;
  if (pool) {
    pool.end().catch(() => {});
    pool = null;
  }
  pool = new Pool({
    connectionString: url,
    // Verified TLS against the pinned Supabase root (see databaseSsl). The URL
    // is stripped of sslmode by normalizeDatabaseUrl so this option is the one
    // pg actually uses.
    ssl: databaseSsl(env),
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
    allowExitOnIdle: true
  });
  pool.on('error', (error) => {
    console.error('Database pool error:', error.message);
  });
  poolUrl = url;
  return pool;
}

function notConfiguredError() {
  const error = new Error('DATABASE_URL is not configured');
  error.code = 'DATABASE_NOT_CONFIGURED';
  return error;
}

// Runs one statement (or a parameterised query) on a pooled connection and
// returns the rows. Single-statement reads use this; anything with more than one
// step must use withTransaction so it is all-or-nothing.
async function query(text, params = [], env = process.env) {
  const db = getPool(env);
  if (!db) throw notConfiguredError();
  const result = await db.query(text, params);
  return result.rows;
}

// Runs `work(client)` inside BEGIN ... COMMIT. Any throw rolls the whole
// transaction back, so an operation either completes in full or leaves the
// database exactly as it was. This is the only way the API performs an
// operation that touches more than one row or table.
async function withTransaction(work, env = process.env) {
  const db = getPool(env);
  if (!db) throw notConfiguredError();
  const client = await db.connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      // The connection is already gone; Postgres rolled the transaction back
      // when it dropped. Nothing else to undo.
    }
    throw error;
  } finally {
    client.release();
  }
}

// An error the API raises on purpose with an HTTP status the client should see
// (400 validation, 404 not found, 409 conflict, ...). `code` is an optional
// machine-readable string next to the human message, mirroring the responses
// the routes already send. `fail()` in server.js serialises these as-is and
// never leaks anything else to the client.
function appError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  if (code) error.code = code;
  return error;
}

module.exports = {
  SUPABASE_ROOT_CA_2021_PEM,
  databaseSsl,
  normalizeDatabaseUrl,
  databaseConfigured,
  getPool,
  query,
  withTransaction,
  appError
};
