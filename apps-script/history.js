/**
 * Cibetti — the History log (framework-free).
 *
 * Every write appends one row per changed entity: who, what, which row, and a
 * before → after diff in plain text. The point is recovery by hand: anyone with
 * the sheet open can read a bad write back out of History and retype it.
 *
 *   create     every non-empty field of the new row
 *   update     only the fields that changed, `field: before → after`
 *   delete     every non-empty field of the row that was removed
 *   overwrite  an update whose units could not be reconciled with the row it
 *              replaced (a pantry row held in pieces, saved back in grams): the
 *              old amount is not convertible, so it is named explicitly
 */

/**
 * A field value as History text: quantities as `300 g`, lists comma-joined,
 * booleans and numbers as written, null and undefined as ''.
 * @param {*} v
 * @return {string}
 */
function historyText(v) {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.map(historyText).join(', ')
  if (typeof v === 'object') {
    if ('unit' in v && 'amount' in v) return (v.amount === null || v.amount === undefined ? '' : v.amount + ' ') + v.unit
    return JSON.stringify(v)
  }
  return String(v)
}

/**
 * The before → after text for the fields that differ, in `fields` order.
 * @param {Object|null} before null for a create
 * @param {Object|null} after null for a delete
 * @param {string[]} fields
 * @return {string}
 */
function diffFields(before, after, fields) {
  var parts = []
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i]
    var a = before ? historyText(before[f]) : ''
    var b = after ? historyText(after[f]) : ''
    if (a === b) continue
    if (!before) parts.push(f + ': ' + b)
    else if (!after) parts.push(f + ': ' + a)
    else parts.push(f + ': ' + a + ' → ' + b)
  }
  return parts.join('; ')
}

/** Fields logged per entity, in the order a human reads them. */
var HISTORY_FIELDS = {
  pantry: ['item', 'ingredientId', 'qty', 'location', 'opened', 'bestBefore', 'lastBought', 'lowThreshold', 'needsReview', 'notes'],
  grocery: ['item', 'ingredientId', 'qty', 'category', 'source', 'sourceId', 'checked', 'checkedAt', 'boughtQty', 'notes'],
  plan: ['date', 'slot', 'recipeId', 'title', 'servings', 'note', 'status'],
  ingredient: ['names', 'aliases', 'category', 'defaultUnit', 'gramsPerPiece', 'gramsPerMl', 'staple', 'notes', 'archived'],
  recipe: ['title', 'course', 'cuisine', 'servings', 'prepMin', 'cookMin', 'restMin', 'difficulty', 'tags', 'language',
    'source', 'sourceUrl', 'imageUrl', 'summary', 'notes', 'favorite', 'archived', 'bookmark', 'timesCooked', 'lastCooked',
    'ingredients', 'steps'],
  list: ['list', 'name', 'names', 'aisle', 'aisleOrder', 'courseCode'],
  user: ['name', 'language'],
  product: ['name', 'brand', 'ingredientId', 'verdict', 'shop', 'price', 'notes', 'imageUrl', 'link', 'archived'],
}

/**
 * Builds a History entry for one entity change, or null when nothing changed.
 * `action` defaults from the shape of the change (create / update / delete).
 * @param {{timestamp: string, actor: string, action: (string|undefined), entity: string,
 *          entityId: string, label: string, before: (Object|null), after: (Object|null)}} change
 * @return {Object|null} a HistoryEntry
 */
function historyEntry(change) {
  var fields = HISTORY_FIELDS[change.entity]
  if (!fields) throw new Error('no history fields for entity: ' + change.entity)
  var changes = diffFields(change.before, change.after, fields)
  if (!changes) return null
  var action = change.action || (!change.before ? 'create' : !change.after ? 'delete' : 'update')
  if (action === 'overwrite') {
    changes = 'units could not be reconciled, old row replaced; ' + changes
  }
  return {
    timestamp: change.timestamp,
    actor: change.actor,
    action: action,
    entity: change.entity,
    entityId: change.entityId,
    label: change.label,
    changes: changes,
  }
}
