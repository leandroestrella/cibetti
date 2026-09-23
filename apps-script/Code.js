/**
 * Cibetti — Apps Script web app (bound to the kitchen spreadsheet).
 *
 * The ONLY file that touches SpreadsheetApp. Everything it does with the values
 * it reads is pure logic in the other files, unit-tested in Node:
 *   - api.js     the public reads and the response envelope
 *   - sheets.js  the column contract and row ↔ object mapping
 *   - setup.js   the tab layout setupSheets builds
 *   - seed.js    the unit table, Lists taxonomy and starter ingredients
 *   - ids.js     recipe, grocery and ingredient id minting
 *   - writes.js  sign-in gating, the kitchen read and every write
 *   - auth.js    allowlist decisions on verified token claims
 *   - history.js the before → after text written to the History tab
 *   - validate.js the sheet check validateSheet reports
 *   - importer.js a recipe page's source, and the import prompt's reply
 *
 * Endpoints:
 *   GET  (public — recipes are shared by link)
 *        ?action=health | bootstrap | recipe&id=PRI-RIS-043 | lists
 *   POST (JSON body sent as text/plain, so browsers skip the CORS preflight
 *        Apps Script cannot answer; carries the Google ID token as `idToken`)
 *        me | kitchen | history | validate | savePantry | deletePantry | deductPantry | addGrocery | checkGrocery |
 *        uncheckGrocery | clearChecked | saveIngredient | archiveIngredient |
 *        saveRecipe | archiveRecipe | deleteRecipe | toggleFavorite | saveRecipeImage |
 *        savePlanEntry | deletePlanEntry | recordCooked | readRecipePage | importRecipe |
 *        saveProduct | archiveProduct | saveProductImage
 *
 * Run `setupSheets` once from the editor's Run menu on a new sheet (it also
 * grants the spreadsheet scope). Re-running it is safe: it adds missing tabs
 * and columns and never clears or overwrites data.
 *
 * Run `validateSheet` from the Run menu after editing the sheet by hand: it
 * rewrites the Validation tab with every problem it finds and changes nothing
 * else.
 *
 * Scopes: `spreadsheets.currentonly` (the script only ever opens the sheet it
 * is bound to) and `script.external_request` (the tokeninfo call that checks a
 * sign-in token, the recipe-image upload, and a recipe import's page and model
 * call). Script Property
 * `OAUTH_CLIENT_ID` must hold the web client id; without it every gated request
 * is refused. `IMAGE_UPLOAD_URL` and `IMAGE_UPLOAD_SECRET` point at the image
 * host (see cpanel/README.md); without them only `saveRecipeImage` is refused.
 * `IMAGE_UPLOAD_PREFIX` (optional, `dev-` on the development script) is put in
 * front of every filename, so two sheets sharing one host never overwrite each
 * other's photos.
 *
 * `GEMINI_API_KEY` (a Google AI Studio free-tier key) lets `importRecipe` ask
 * Gemini for a recipe; `GEMINI_MODEL` overrides the model. Without the key only
 * `importRecipe` is refused, and the app's copy-the-prompt route still works.
 * See docs/recipe-import.md.
 */

/**
 * GET entry point.
 * @param {GoogleAppsScript.Events.DoGet} e
 * @return {GoogleAppsScript.Content.TextOutput}
 */
function doGet(e) {
  // The spreadsheet is opened only when a tab is actually read, so `health`
  // answers without touching it.
  return json_(handleGet((e && e.parameter) || {}, sheetReader_(function () { return SpreadsheetApp.getActive() })))
}

/**
 * POST entry point. Every action except `me` requires a signed-in user on the
 * Users tab; writes run under the script lock.
 * @param {GoogleAppsScript.Events.DoPost} e
 * @return {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  var body
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}')
  } catch (err) {
    return json_({ ok: false, error: 'request body is not JSON' })
  }
  var ss = SpreadsheetApp.getActive()
  var now = new Date()
  return json_(handlePost(body, {
    readTab: sheetReader_(function () { return ss }),
    writeTab: function (name, values) { writeTab_(ss, name, values) },
    verifyToken: verifyIdToken_,
    clientId: PropertiesService.getScriptProperties().getProperty('OAUTH_CLIENT_ID') || '',
    now: now,
    today: Utilities.formatDate(now, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd'),
    withLock: withScriptLock_,
    fetchImage: fetchImage_,
    uploadImage: uploadImage_,
    fetchPage: fetchPage_,
    askModel: askGemini_,
  }))
}

/** How long a tokeninfo answer is reused, in seconds. An ID token lives about an hour. */
var TOKEN_CACHE_SECONDS = 300

/**
 * Asks Google whether an ID token is genuine and unexpired; returns its claims,
 * or null when it is not (or the check itself failed).
 *
 * The answer is kept in the script cache for a few minutes, keyed by a hash of
 * the token: every request from a signed-in page carries the same token, and
 * without the cache each one spends an extra round trip to Google on top of an
 * Apps Script response that is already slow. Reusing claims is safe because
 * `evaluateUser` still checks their `exp` and audience on every request. A
 * refusal is cached briefly too; a failed check is not cached at all.
 * @param {string} idToken
 * @return {Object|null}
 */
function verifyIdToken_(idToken) {
  var cache = CacheService.getScriptCache()
  var key = 'tokeninfo:' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken),
  )
  var hit = cache.get(key)
  if (hit !== null) return hit === 'invalid' ? null : JSON.parse(hit)
  try {
    var res = UrlFetchApp.fetch(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
      { muteHttpExceptions: true },
    )
    if (res.getResponseCode() !== 200) {
      cache.put(key, 'invalid', 60)
      return null
    }
    var text = res.getContentText()
    cache.put(key, text, TOKEN_CACHE_SECONDS)
    return JSON.parse(text)
  } catch (err) {
    return null
  }
}

/**
 * Fetches an image link so its bytes can be stored on the app's own host.
 * Returns what `prepareRecipeImage_` needs to judge it — the status, the type
 * the other host claims, the size, and the bytes as base64. A request that
 * cannot be made at all is reported as status 0 rather than thrown, so the
 * caller answers with one message for every kind of bad link.
 * @param {string} url
 * @return {{status: number, contentType: string, bytes: number, image: string}}
 */
function fetchImage_(url) {
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true })
    var blob = res.getBlob()
    var bytes = blob.getBytes()
    return {
      status: res.getResponseCode(),
      contentType: blob.getContentType() || '',
      bytes: bytes.length,
      image: Utilities.base64Encode(bytes),
    }
  } catch (err) {
    return { status: 0, contentType: '', bytes: 0, image: '' }
  }
}

/**
 * Fetches another site's page for a recipe import. A request that cannot be
 * made at all is status 0, as with images.
 * @param {string} url
 * @return {{status: number, contentType: string, html: string}}
 */
function fetchPage_(url) {
  try {
    var res = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects: true,
      // Some recipe sites refuse a request that doesn't look like a browser's.
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; cibetti recipe import)', 'Accept': 'text/html,application/xhtml+xml' },
    })
    var headers = res.getHeaders()
    return {
      status: res.getResponseCode(),
      contentType: String(headers['Content-Type'] || headers['content-type'] || ''),
      html: res.getContentText(),
    }
  } catch (err) {
    return { status: 0, contentType: '', html: '' }
  }
}

/**
 * A free-tier Flash model. Google's free-tier model ids change faster than this
 * file does (2.0 Flash was shut down in June 2026, and 2.5 Flash Lite answers
 * 404 to free-tier keys); `GEMINI_MODEL` overrides it without a deploy.
 */
var DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'
/** A long recipe as JSON, with room for the thinking newer Flash models spend from the same budget. */
var GEMINI_MAX_OUTPUT_TOKENS = 8192

/**
 * Asks Gemini (the `generateContent` endpoint) for a JSON reply and returns its
 * text. The key travels in a header, never in the address.
 * @param {string} system
 * @param {string} user
 * @return {string}
 */
function askGemini_(system, user) {
  var props = PropertiesService.getScriptProperties()
  var apiKey = props.getProperty('GEMINI_API_KEY')
  if (!apiKey) {
    throw new Error('no AI model is set up (GEMINI_API_KEY); use "copy the prompt" instead, which needs no key')
  }
  var model = props.getProperty('GEMINI_MODEL') || DEFAULT_GEMINI_MODEL
  var res = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS, responseMimeType: 'application/json' },
      }),
      muteHttpExceptions: true,
    },
  )
  var code = res.getResponseCode()
  if (code === 404) throw new Error('Gemini model "' + model + '" not found: set GEMINI_MODEL to a current free-tier Flash model')
  if (code === 429) throw new Error('the AI model is busy (free-tier limit reached); try again in a minute, or copy the prompt')
  if (code !== 200) throw new Error('Gemini answered HTTP ' + code + ': ' + res.getContentText().slice(0, 300))
  var body = JSON.parse(res.getContentText())
  var candidate = body.candidates && body.candidates[0]
  var text = ((candidate && candidate.content && candidate.content.parts) || [])
    .map(function (part) { return part.text || '' })
    .join('')
  if (candidate && candidate.finishReason === 'MAX_TOKENS') throw new Error('the AI reply was cut off before it finished')
  if (!text) throw new Error('Gemini answered with no text')
  return text
}

/**
 * Stores one image on the app's own host, named after the recipe, and returns
 * the url it is served at. The host is a small PHP receiver in the site's
 * docroot (cpanel/upload-image.php) that trusts this script through a shared
 * secret; both it and the endpoint come from Script Properties, so a sheet
 * without them simply cannot save images.
 * @param {string} id the recipe id, which becomes the filename
 * @param {string} image base64 bytes
 * @param {string} contentType
 * @return {{ok: boolean, url: string, error: string}}
 */
function uploadImage_(id, image, contentType) {
  var props = PropertiesService.getScriptProperties()
  var endpoint = props.getProperty('IMAGE_UPLOAD_URL')
  var secret = props.getProperty('IMAGE_UPLOAD_SECRET')
  if (!endpoint || !secret) {
    return { ok: false, url: '', error: 'image hosting is not configured (IMAGE_UPLOAD_URL / IMAGE_UPLOAD_SECRET)' }
  }
  // Recipe ids are minted per sheet, so the development and production sheets
  // both have a PRI-RIS-002 that are different recipes. On a shared host the
  // prefix keeps them in different files.
  var name = (props.getProperty('IMAGE_UPLOAD_PREFIX') || '') + id
  var blob = Utilities.newBlob(Utilities.base64Decode(image), contentType, name)
  var res
  try {
    res = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      headers: { 'X-Upload-Secret': secret },
      payload: { id: name, file: blob },
      muteHttpExceptions: true,
    })
  } catch (err) {
    return { ok: false, url: '', error: 'the image host could not be reached' }
  }
  var text = res.getContentText()
  if (res.getResponseCode() !== 200) {
    return { ok: false, url: '', error: 'HTTP ' + res.getResponseCode() + ': ' + text.slice(0, 200) }
  }
  var out = null
  try {
    out = JSON.parse(text)
  } catch (err) {
    return { ok: false, url: '', error: 'the image host did not answer with JSON' }
  }
  if (!out || !out.ok || !out.url) return { ok: false, url: '', error: (out && out.error) || 'unknown' }
  return { ok: true, url: out.url, error: '' }
}

/**
 * Runs `fn` holding the script lock, so two writes never interleave.
 * @param {function(): *} fn
 * @return {*}
 */
function withScriptLock_(fn) {
  var lock = LockService.getScriptLock()
  lock.waitLock(30000)
  try {
    return fn()
  } finally {
    lock.releaseLock()
  }
}

/**
 * Replaces a tab's values (header first). Rows the new values no longer reach
 * are cleared, not deleted, so formats and dropdowns stay in place.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} name
 * @param {Array<Array<*>>} values
 */
function writeTab_(ss, name, values) {
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name)
  var cols = values[0].length
  var oldRows = sheet.getLastRow()
  if (sheet.getMaxColumns() < cols) sheet.insertColumnsAfter(sheet.getMaxColumns(), cols - sheet.getMaxColumns())
  if (sheet.getMaxRows() < values.length) sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows())
  sheet.getRange(1, 1, values.length, cols).setValues(values)
  if (oldRows > values.length) sheet.getRange(values.length + 1, 1, oldRows - values.length, cols).clearContent()
}

/**
 * A `readTab(name)` over the live sheet, reading each tab at most once per
 * request. A missing or empty tab reads as `[]`.
 * @param {function(): GoogleAppsScript.Spreadsheet.Spreadsheet} openSheet called on the first read
 * @return {function(string): Array<Array<*>>}
 */
function sheetReader_(openSheet) {
  var memo = {}
  var ss = null
  return function (name) {
    if (!Object.prototype.hasOwnProperty.call(memo, name)) {
      ss = ss || openSheet()
      var sheet = ss.getSheetByName(name)
      memo[name] = sheet && sheet.getLastRow() > 0 ? sheet.getDataRange().getValues() : []
    }
    return memo[name]
  }
}

/**
 * @param {Object} data
 * @return {GoogleAppsScript.Content.TextOutput}
 */
function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON)
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/**
 * Builds or repairs every tab: header rows, frozen headers, plain-text date
 * columns, checkboxes and dropdowns, and seeds Lists and Ingredients when they
 * have no rows yet. Safe to re-run.
 */
function setupSheets() {
  var ss = SpreadsheetApp.getActive()
  setupUnitsTab()
  var sheets = {}
  for (var i = 0; i < TABS.length; i++) sheets[TABS[i]] = ensureTab_(ss, TABS[i])
  sheets[UNITS_TAB] = ss.getSheetByName(UNITS_TAB)

  seedIfEmpty_(sheets.Lists, seedListsRows)
  seedIfEmpty_(sheets.Ingredients, seedIngredientsRows)

  var text = textColumns()
  for (var t = 0; t < text.length; t++) {
    columnBody_(sheets[text[t].tab], text[t].column).setNumberFormat('@')
  }
  var checkbox = SpreadsheetApp.newDataValidation().requireCheckbox().build()
  var boxes = checkboxColumns()
  for (var c = 0; c < boxes.length; c++) {
    columnBody_(sheets[boxes[c].tab], boxes[c].column).setDataValidation(checkbox)
  }
  var rules = validations()
  for (var v = 0; v < rules.length; v++) {
    var rule = rules[v]
    var builder = SpreadsheetApp.newDataValidation()
    builder = rule.range
      ? builder.requireValueInRange(columnBody_(sheets[rule.range.tab], rule.range.column), true)
      : builder.requireValueInList(rule.values, true)
    columnBody_(sheets[rule.tab], rule.column).setDataValidation(builder.setAllowInvalid(true).build())
  }
  SpreadsheetApp.flush()
}

/**
 * Checks the sheet for drift from hand edits and writes the findings to the
 * Validation tab (rewritten on every run) and the execution log. Report only:
 * it never fixes or deletes anything.
 */
function validateSheet() {
  var ss = SpreadsheetApp.getActive()
  var problems = validateTabs(sheetReader_(function () { return ss }))
  var values = validationTabValues(problems, new Date().toISOString())
  var sheet = ss.getSheetByName(VALIDATION_TAB) || ss.insertSheet(VALIDATION_TAB)
  sheet.clearContents()
  sheet.getRange(1, 1, values.length, values[0].length).setValues(values)
  sheet.getRange(1, 1, 1, values[0].length).setFontWeight('bold')
  sheet.setFrozenRows(1)
  for (var i = 0; i < problems.length; i++) {
    var p = problems[i]
    Logger.log(p.tab + (p.row ? ' row ' + p.row : '') + ': ' + p.problem + ' → ' + p.fix)
  }
  Logger.log(problems.length ? problems.length + ' problem(s); see the Validation tab' : 'no problems found')
}

/**
 * Rewrites the Units tab from the unit table in code. It exists as a dropdown
 * source and a human lookup; nothing ever reads it back, so hand edits there
 * are simply overwritten on the next run.
 */
function setupUnitsTab() {
  var ss = SpreadsheetApp.getActive()
  var sheet = ss.getSheetByName(UNITS_TAB) || ss.insertSheet(UNITS_TAB)
  var values = unitsTabValues()
  sheet.clearContents()
  sheet.getRange(1, 1, values.length, values[0].length).setValues(values)
  sheet.getRange(1, 1, 1, values[0].length).setFontWeight('bold')
  sheet.setFrozenRows(1)
}

/**
 * Returns the tab, creating it with its full header row, or appending any
 * headers it is missing after the existing ones.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} tab
 * @return {GoogleAppsScript.Spreadsheet.Sheet}
 */
function ensureTab_(ss, tab) {
  var sheet = ss.getSheetByName(tab) || ss.insertSheet(tab)
  var lastCol = sheet.getLastColumn()
  var existing = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : []
  var add = missingHeaders(tab, existing)
  if (add.length) {
    var needed = lastCol + add.length
    if (sheet.getMaxColumns() < needed) sheet.insertColumnsAfter(sheet.getMaxColumns(), needed - sheet.getMaxColumns())
    sheet.getRange(1, lastCol + 1, 1, add.length).setValues([add])
  }
  sheet.getRange(1, 1, 1, sheet.getLastColumn()).setFontWeight('bold')
  sheet.setFrozenRows(1)
  return sheet
}

/**
 * Writes seed rows into a tab that has a header row and nothing else.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {function(Array<*>): Array<Array<*>>} rowsFor builds rows for a header row
 */
function seedIfEmpty_(sheet, rowsFor) {
  if (sheet.getLastRow() > 1) return
  var header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
  var rows = rowsFor(header)
  if (rows.length) sheet.getRange(2, 1, rows.length, header.length).setValues(rows)
}

/**
 * Every cell below the header in the column with this header name.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {string} header
 * @return {GoogleAppsScript.Spreadsheet.Range}
 */
function columnBody_(sheet, header) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
  var col = indexHeaders(headers)[header]
  if (col === undefined) throw new Error(sheet.getName() + ' has no column ' + header)
  return sheet.getRange(2, col + 1, Math.max(sheet.getMaxRows() - 1, 1), 1)
}
