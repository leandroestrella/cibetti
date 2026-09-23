/**
 * The History log's text format: written by the backend (`apps-script/history.js`)
 * for every real write, and mirrored here so mock mode logs its own writes the
 * same way, and so the activity page can read a diff back into parts.
 *
 *   create     every non-empty field:   `field: value; field: value`
 *   update     only what changed:       `field: before → after; …`
 *   delete     the removed row's fields
 *   overwrite  an update prefixed with the note below
 */
import type { HistoryEntry } from '@/api/types'
import { isUnitCode, type Quantity } from './units'

export const OVERWRITE_NOTE = 'units could not be reconciled, old row replaced'

export const HISTORY_FIELDS: Record<HistoryEntry['entity'], string[]> = {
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

/** A value as History text; quantities as `300 g`, lists comma-joined, null as ''. */
export function historyText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.map(historyText).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('unit' in o && 'amount' in o) return `${o.amount === null || o.amount === undefined ? '' : `${o.amount} `}${o.unit}`
    return JSON.stringify(v)
  }
  return String(v)
}

/** A History entry for one change, or null when nothing changed. */
export function historyEntry(change: {
  timestamp: string; actor: string; action?: string; entity: HistoryEntry['entity']
  entityId: string; label: string; before: object | null; after: object | null
}): HistoryEntry | null {
  const parts: string[] = []
  const before = change.before as Record<string, unknown> | null
  const after = change.after as Record<string, unknown> | null
  for (const f of HISTORY_FIELDS[change.entity]) {
    const a = before ? historyText(before[f]) : ''
    const b = after ? historyText(after[f]) : ''
    if (a === b) continue
    parts.push(!before ? `${f}: ${b}` : !after ? `${f}: ${a}` : `${f}: ${a} → ${b}`)
  }
  if (!parts.length) return null
  const action = change.action ?? (!before ? 'create' : !after ? 'delete' : 'update')
  const changes = parts.join('; ')
  return {
    timestamp: change.timestamp,
    actor: change.actor,
    action,
    entity: change.entity,
    entityId: change.entityId,
    label: change.label,
    changes: action === 'overwrite' ? `${OVERWRITE_NOTE}; ${changes}` : changes,
  }
}

/** One field of a diff, read back. */
export interface ChangePart {
  field: string
  before: string | null
  after: string | null
}

/**
 * Split a History `changes` string into fields. A create or delete has one
 * value per field, reported as `after` or `before` depending on `action`.
 */
export function parseChanges(changes: string, action: string): { overwrite: boolean; parts: ChangePart[] } {
  let text = changes
  const overwrite = text.startsWith(OVERWRITE_NOTE)
  if (overwrite) text = text.slice(OVERWRITE_NOTE.length).replace(/^;\s*/, '')
  const parts = text.split(/;\s(?=[a-zA-Z]+:)/).filter(Boolean).map((chunk): ChangePart => {
    const colon = chunk.indexOf(':')
    const field = chunk.slice(0, colon).trim()
    const value = chunk.slice(colon + 1).trimStart()
    const arrow = value.indexOf(' → ')
    if (arrow !== -1) return { field, before: value.slice(0, arrow), after: value.slice(arrow + 3) }
    // "notes:  → one left" keeps its empty before side.
    if (value.startsWith('→ ')) return { field, before: '', after: value.slice(2) }
    return action === 'delete' ? { field, before: value, after: null } : { field, before: null, after: value }
  })
  return { overwrite, parts }
}

/** A diff value that is a quantity (`300 g`, `qb`), as a Quantity; otherwise null. */
export function quantityFromHistory(text: string | null): Quantity | null {
  if (!text) return null
  const m = /^(?:(-?\d+(?:\.\d+)?)\s)?([a-z]+)$/.exec(text.trim())
  if (!m || !isUnitCode(m[2])) return null
  return { amount: m[1] === undefined ? null : Number(m[1]), unit: m[2] }
}
