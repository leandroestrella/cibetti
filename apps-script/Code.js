/**
 * Cibetti — Apps Script web app (bound to the kitchen spreadsheet).
 *
 * The only thing that touches the spreadsheet. Runs as the sheet owner and
 * exposes a small JSON API. For now it answers `health` alone, so the web-app
 * deployments (and their /exec URLs) exist before the real reads and writes
 * land; every later deploy updates those same deployments in place (see
 * deploy.js), so the URLs never change.
 *
 * No oauthScopes in appsscript.json yet: a health check touches nothing, so
 * the deployment needs no consent. Add the spreadsheet scope together with
 * the first action that reads the sheet.
 */

var VERSION = '0.1.0'

/**
 * GET entry point.
 * @param {GoogleAppsScript.Events.DoGet} e
 * @return {GoogleAppsScript.Content.TextOutput}
 */
function doGet(e) {
  var params = (e && e.parameter) || {}
  var action = params.action || 'health'
  if (action === 'health') return json({ ok: true, service: 'cibetti', version: VERSION })
  return json({ ok: false, error: 'unknown action: ' + action })
}

/**
 * @param {Object} data
 * @return {GoogleAppsScript.Content.TextOutput}
 */
function json(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON)
}
