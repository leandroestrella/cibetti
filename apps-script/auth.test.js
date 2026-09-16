/**
 * Tests for the allowlist decisions in auth.js (run with `npm test`).
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadGas } = require('./gas-context.js')

const gas = loadGas()
const plain = (v) => JSON.parse(JSON.stringify(v))

const CLIENT = 'client-123.apps.googleusercontent.com'
const NOW = 1_800_000_000
const USERS_TAB = [
  ['Name', 'Email', 'Language'],
  ['Leandro', ' Leandro@Example.com ', 'it'],
  ['Guest', 'guest@example.com', ''],
  ['', '', ''],
]
const claims = (extra = {}) => ({ aud: CLIENT, email: 'leandro@example.com', email_verified: 'true', exp: String(NOW + 600), ...extra })

test('parseUsers keys the allowlist by lower-cased email', () => {
  assert.deepEqual(plain(gas.parseUsers(USERS_TAB)), {
    'leandro@example.com': { email: 'leandro@example.com', name: 'Leandro', language: 'it' },
    'guest@example.com': { email: 'guest@example.com', name: 'Guest', language: '' },
  })
  assert.deepEqual(plain(gas.parseUsers([])), {})
})

test('an allowlisted, verified, unexpired token for our client is authorized', () => {
  const r = plain(gas.evaluateUser(claims({ email: 'LEANDRO@example.com' }), CLIENT, gas.parseUsers(USERS_TAB), NOW))
  assert.deepEqual(r, { authorized: true, email: 'leandro@example.com', name: 'Leandro', language: 'it', reason: '' })
  assert.equal(gas.evaluateUser(claims({ email_verified: true }), CLIENT, gas.parseUsers(USERS_TAB), NOW).authorized, true)
})

test('every way a token can be wrong is refused, with a reason', () => {
  const users = gas.parseUsers(USERS_TAB)
  const cases = [
    [null, CLIENT, 'invalid or expired token'],
    [{}, CLIENT, 'invalid or expired token'],
    [claims(), '', 'server missing OAUTH_CLIENT_ID'],
    [claims({ aud: 'someone-else' }), CLIENT, 'token audience mismatch'],
    [claims({ email_verified: 'false' }), CLIENT, 'email not verified'],
    [claims({ email_verified: undefined }), CLIENT, 'email not verified'],
    [claims({ exp: String(NOW) }), CLIENT, 'token expired'],
    [claims({ exp: undefined }), CLIENT, 'token expired'],
    [claims({ email: 'stranger@example.com' }), CLIENT, 'not on the allowlist'],
  ]
  for (const [c, aud, reason] of cases) {
    const r = gas.evaluateUser(c, aud, users, NOW)
    assert.equal(r.authorized, false, reason)
    assert.equal(r.reason, reason)
    assert.equal(r.name, '')
  }
})
