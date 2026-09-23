/**
 * Cibetti — starting a recipe from a link or a pasted text.
 *
 * The app writes the prompt (it knows the catalog names, the courses and the
 * cuisines, and the same prompt is what the copy-the-prompt route shows); the
 * backend does the two things a browser can't:
 *   - `readRecipePage` fetches another site's page and boils it down to its
 *     schema.org Recipe data, or its text when it has none;
 *   - `importRecipe` sends the prompt to Gemini with the source put in at the
 *     `{{SOURCE}}` marker, and answers with the model's raw reply. The app
 *     parses it, the same way it parses a reply pasted back by hand.
 *
 * Everything here is pure except the two calls it is handed: `deps.fetchPage`
 * and `deps.askModel` (Code.js). Nothing is written to the sheet.
 */

/** The most source text sent to the model. A recipe's JSON-LD is a few KB; a whole page's text rarely needs more. */
var MAX_SOURCE_CHARS = 20000
/** The most prompt the app may send, before the source goes in. */
var MAX_PROMPT_CHARS = 40000
/** Where the app's prompt wants the source. */
var SOURCE_MARKER = '{{SOURCE}}'

/**
 * Whether a JSON-LD node is a Recipe (`@type` may be a string or a list).
 * @param {*} node
 * @return {boolean}
 */
function isRecipeNode_(node) {
  if (!node || typeof node !== 'object') return false
  var type = node['@type']
  var types = Array.isArray(type) ? type : [type]
  for (var i = 0; i < types.length; i++) {
    if (String(types[i] || '').toLowerCase() === 'recipe') return true
  }
  return false
}

/**
 * The first Recipe in a JSON-LD value: the value itself, an item of a list, or
 * an item of an `@graph`.
 * @param {*} value
 * @return {Object|null}
 */
function findRecipeNode_(value) {
  if (Array.isArray(value)) {
    for (var i = 0; i < value.length; i++) {
      var found = findRecipeNode_(value[i])
      if (found) return found
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  if (isRecipeNode_(value)) return value
  if (value['@graph']) return findRecipeNode_(value['@graph'])
  return null
}

/**
 * The photo a schema.org Recipe names: `image` may be an address, a list of
 * them, or an ImageObject (or a list of those). '' when there is none.
 * @param {Object} recipe
 * @return {string}
 */
function recipeImage_(recipe) {
  var image = recipe && recipe.image
  if (Array.isArray(image)) image = image[0]
  if (image && typeof image === 'object') image = image.url || image.contentUrl
  var url = String(image || '').trim()
  return /^https?:\/\//i.test(url) ? url : ''
}

/**
 * A page's share photo (`og:image`), which nearly every site sets: the photo
 * when the Recipe data names none, or when there is no Recipe data at all.
 * @param {string} html
 * @return {string}
 */
function shareImage_(html) {
  var tags = String(html || '').match(/<meta\b[^>]*>/gi) || []
  for (var i = 0; i < tags.length; i++) {
    if (!/(property|name)\s*=\s*["']og:image(:secure_url)?["']/i.test(tags[i])) continue
    var content = /content\s*=\s*["']([^"']+)["']/i.exec(tags[i])
    var url = content ? decodeEntities_(content[1]).trim() : ''
    if (/^https?:\/\//i.test(url)) return url
  }
  return ''
}

/**
 * JSON-LD as sites write it. Some leave raw line breaks or tabs inside a text
 * value, which JSON forbids; outside a string they are only whitespace, so
 * turning every control character into a space rescues the block either way.
 * @param {string} text
 * @return {*} the parsed value, or null
 */
function parseJsonLd_(text) {
  try {
    return JSON.parse(text)
  } catch (err) {
    try {
      return JSON.parse(text.replace(/[\u0000-\u001f]+/g, ' '))
    } catch (err2) {
      return null
    }
  }
}

/**
 * The HTML entities a page's text is likely to carry.
 * @param {string} text
 * @return {string}
 */
function decodeEntities_(text) {
  var named = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', frac12: '½', frac14: '¼', frac34: '¾',
    rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—',
  }
  // Accented letters, the ones Italian and Spanish recipes are full of: &egrave; &ntilde; &Agrave;…
  var accents = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' }
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, function (whole, code) {
    if (code[0] === '#') {
      var n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole
    }
    var hit = named[code.toLowerCase()]
    if (hit !== undefined) return hit
    var accented = /^([a-z])(grave|acute|circ|tilde|uml|cedil)$/i.exec(code)
    return accented ? (accented[1] + accents[accented[2].toLowerCase()]).normalize('NFC') : whole
  })
}

/**
 * A page's readable text: scripts, styles and markup gone, block ends kept as
 * line breaks so a list still reads as a list.
 * @param {string} html
 * @return {string}
 */
function pageText_(html) {
  var body = String(html || '')
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|ul|ol)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities_(body)
    .split('\n')
    .map(function (line) { return line.replace(/[ \t\f\v ]+/g, ' ').trim() })
    .filter(Boolean)
    .join('\n')
}

/**
 * What of a page goes to the model: its schema.org Recipe as JSON when it has
 * one (the title, times, ingredients and steps, already structured), otherwise
 * its text. Cut to `MAX_SOURCE_CHARS`.
 * The photo comes back on its own, read straight from the Recipe data (or the
 * page's share photo), so the recipe keeps it however the model answers.
 * @param {string} html
 * @return {{source: string, kind: string, imageUrl: string}} kind is 'recipe-data' | 'page-text' | 'empty'
 */
function extractRecipeSource(html) {
  var text = String(html || '')
  var re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi
  var m
  while ((m = re.exec(text)) !== null) {
    var recipe = findRecipeNode_(parseJsonLd_(m[1].trim()))
    if (recipe) {
      return { source: JSON.stringify(recipe).slice(0, MAX_SOURCE_CHARS), kind: 'recipe-data', imageUrl: recipeImage_(recipe) || shareImage_(text) }
    }
  }
  var plain = pageText_(text)
  if (!plain) return { source: '', kind: 'empty', imageUrl: '' }
  return { source: plain.slice(0, MAX_SOURCE_CHARS), kind: 'page-text', imageUrl: shareImage_(text) }
}

/**
 * Whether a string is an http(s) address worth fetching.
 * @param {*} url
 * @return {boolean}
 */
function isFetchableUrl_(url) {
  return /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(String(url || '').trim())
}

/**
 * Fetches a recipe page and extracts its source. A page that can't be read, or
 * reads empty, is an error the app answers by asking for the text instead.
 * @param {*} url
 * @param {function(string): {status: number, contentType: string, html: string}} fetchPage
 * @return {{source: string, kind: string}}
 */
function readRecipePage_(url, fetchPage) {
  var link = String(url || '').trim()
  if (!isFetchableUrl_(link)) throw new Error('that is not a web address')
  var page = fetchPage(link)
  if (!page || page.status === 0) throw new Error('page unreadable: the site could not be reached')
  if (page.status < 200 || page.status >= 300) throw new Error('page unreadable: the site answered HTTP ' + page.status)
  if (page.contentType && !/html|xml|text/i.test(page.contentType)) {
    throw new Error('page unreadable: the link is not a web page (' + page.contentType + ')')
  }
  var out = extractRecipeSource(page.html)
  if (out.kind === 'empty') throw new Error('page unreadable: the page has no text (it may need a browser to show it)')
  return out
}

/**
 * The source an import works from: pasted text as it is, or a fetched page.
 * @param {Object} b the request body
 * @param {Object} deps
 * @return {{source: string, kind: string}}
 */
function importSource_(b, deps) {
  var text = String(b.text || '').trim()
  if (text) return { source: text.slice(0, MAX_SOURCE_CHARS), kind: 'pasted', imageUrl: '' }
  if (String(b.url || '').trim()) return readRecipePage_(b.url, deps.fetchPage)
  throw new Error('import needs a link or some text')
}

/**
 * `readRecipePage`: the source a link gives, for the copy-the-prompt route.
 * @param {Object} b `{ url }`
 * @param {Object} deps
 * @return {{source: string, kind: string}}
 */
function handleReadRecipePage(b, deps) {
  return readRecipePage_(b.url, deps.fetchPage)
}

/**
 * `importRecipe`: the app's prompt with the source put in, sent to the model.
 * Answers with the raw reply; the app parses it.
 * @param {Object} b `{ system, user, url | text }`; `user` holds `{{SOURCE}}`
 * @param {Object} deps
 * @return {{reply: string, kind: string, imageUrl: string}}
 */
function handleImportRecipe(b, deps) {
  var system = String(b.system || '')
  var user = String(b.user || '')
  if (user.indexOf(SOURCE_MARKER) === -1) throw new Error('import prompt has no ' + SOURCE_MARKER + ' marker')
  if (system.length + user.length > MAX_PROMPT_CHARS) throw new Error('import prompt is too long')
  var src = importSource_(b, deps)
  // split/join rather than replace: a source may hold "$&" and friends.
  var reply = deps.askModel(system, user.split(SOURCE_MARKER).join(src.source))
  return { reply: reply, kind: src.kind, imageUrl: src.imageUrl }
}

