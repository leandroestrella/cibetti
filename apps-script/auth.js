/**
 * Cibetti — authorization decisions (framework-free, no UrlFetchApp).
 *
 * The network step, asking Google's tokeninfo endpoint whether an ID token is
 * genuine, lives in Code.js. What this file decides from the claims that come
 * back is pure, so every rejection path is unit-tested:
 *   - no token                     → sign-in required
 *   - tokeninfo refused it         → invalid or expired token
 *   - no OAUTH_CLIENT_ID property  → the server fails closed
 *   - minted for another app       → audience mismatch
 *   - unverified email             → rejected
 *   - past its `exp`               → expired (tokeninfo checks this too; the
 *                                    second check costs nothing)
 *   - email not on the Users tab   → not on the allowlist
 *
 * The caller's email is used only to look them up. Responses carry the name
 * and language from the Users tab, never the email itself.
 */

/**
 * Parses the `Users` tab into a lower-cased email → user lookup.
 * @param {Array<Array<*>>} values full tab values incl. header row
 * @return {Object<string, {email: string, name: string, language: string}>}
 */
function parseUsers(values) {
  var users = {}
  var rows = mapRows(values, mapRowToUser)
  for (var i = 0; i < rows.length; i++) users[rows[i].email] = rows[i]
  return users
}

/**
 * Decides whether tokeninfo claims belong to someone on the allowlist.
 * @param {Object|null} claims tokeninfo response, or null when it was refused
 * @param {string} expectedAud the OAuth client id this backend accepts
 * @param {Object<string, Object>} users from parseUsers
 * @param {number} nowSeconds current Unix time, in seconds
 * @return {{authorized: boolean, email: string, name: string, language: string, reason: string}}
 */
function evaluateUser(claims, expectedAud, users, nowSeconds) {
  var deny = function (email, reason) {
    return { authorized: false, email: email, name: '', language: '', reason: reason }
  }
  if (!claims || !claims.email) return deny('', 'invalid or expired token')
  var email = String(claims.email).trim().toLowerCase()
  if (!expectedAud) return deny(email, 'server missing OAUTH_CLIENT_ID')
  if (claims.aud !== expectedAud) return deny(email, 'token audience mismatch')
  if (claims.email_verified !== true && String(claims.email_verified) !== 'true') {
    return deny(email, 'email not verified')
  }
  var exp = Number(claims.exp)
  if (!isFinite(exp) || exp <= nowSeconds) return deny(email, 'token expired')
  var user = users && Object.prototype.hasOwnProperty.call(users, email) ? users[email] : null
  if (!user) return deny(email, 'not on the allowlist')
  return { authorized: true, email: email, name: user.name || email.split('@')[0], language: user.language, reason: '' }
}
