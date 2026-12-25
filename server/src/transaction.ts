/**
 * Several rows written as one: a recipe with its lines and steps, a shopping
 * list row ticked off with its pantry row. Either everything is written or
 * nothing is, and a row someone else saved in the meantime stops it all.
 *
 * Like pomuku's own writes, each row changed gets its place in the queue for
 * the sheet. Unlike them, the history log gets one entry per thing a person
 * did, not one per row: a recipe saved with fifteen lines is one entry.
 */
import {
  ApiError, dbName, diffFields, validateRow,
  type Change, type Database, type SqlValue, type Statement, type Table, type Writer,
} from '@lndrstrll/pomuku-server'
import { schema, type Row, type TableName } from './schema.ts'

type Fields = Record<string, unknown>

const encode = (value: unknown): SqlValue => {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (Array.isArray(value)) return JSON.stringify(value)
  return value as SqlValue
}

// Fails the whole batch when the statement before it changed no row: the text
// it asks sqlite to read isn't json.
const GUARD: Statement = { sql: "SELECT CASE WHEN changes() = 0 THEN json('outdated' || changes()) END", params: [] }

export interface Entry {
  entity: TableName
  id: string
  label: string
  /** What happened, where create, update or delete doesn't say it: `cooked`, `check`, `archive`… */
  action?: string
  before: Fields | null
  after: Fields | null
  /** The fields worth logging, in the order a person reads them. */
  fields: readonly string[]
}

export function transaction(db: Database, writer: Writer, now: Date) {
  const at = now.toISOString()
  const statements: Statement[] = []
  const changes: Change[] = []

  const queue = (entity: TableName, id: string, op: Change['op']) => {
    statements.push({ sql: 'INSERT INTO outbox (entity, entity_id, op, at) VALUES (?, ?, ?, ?)', params: [entity, id, op, at] })
    changes.push({ entity, id, op })
  }

  function checked(table: Table, input: Fields, partial: boolean): Fields {
    const result = validateRow(table, input, { partial })
    if (!result.ok) throw new ApiError(422, result.errors.map((error) => `${error.field} ${error.message}`).join('; '), result.errors)
    return result.value as Fields
  }

  return {
    at,

    insert<K extends TableName>(name: K, id: string, input: Fields): Row<K> {
      const table = schema.tables[name] as unknown as Table
      const values = checked(table, input, false)
      const keys = Object.keys(table.columns)
      statements.push({
        sql: `INSERT INTO ${name} (id, ${keys.map(dbName).join(', ')}, rev, updated_at) VALUES (?, ${keys.map(() => '?').join(', ')}, 1, ?)`,
        params: [id, ...keys.map((key) => encode(values[key])), at],
      })
      queue(name, id, 'upsert')
      return { id, rev: 1, updatedAt: at, ...values } as Row<K>
    },

    /** Changes the fields given. One that's the same already isn't written, and an empty checkbox is the same as an unticked one. */
    update<K extends TableName>(name: K, before: Row<K>, input: Fields): Row<K> {
      const table = schema.tables[name] as unknown as Table
      const was = before as Fields
      const values = checked(table, input, true)
      const changed = Object.keys(values).filter((key) => encode(values[key] || null) !== encode(was[key] || null) || (values[key] === 0) !== (was[key] === 0))
      if (!changed.length) return before
      statements.push(
        {
          sql: `UPDATE ${name} SET ${changed.map((key) => `${dbName(key)} = ?`).join(', ')}, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`,
          params: [...changed.map((key) => encode(values[key])), at, before.id, before.rev],
        },
        GUARD,
      )
      queue(name, before.id, 'upsert')
      return { ...before, ...values, rev: before.rev + 1, updatedAt: at }
    },

    remove<K extends TableName>(name: K, before: Row<K>) {
      statements.push({ sql: `DELETE FROM ${name} WHERE id = ? AND rev = ?`, params: [before.id, before.rev] }, GUARD)
      queue(name, before.id, 'delete')
    },

    /** One thing a person did; nothing is logged when none of its fields differ. */
    log(entry: Entry) {
      const { before, after } = entry
      // an empty checkbox saved as unticked is no change to anyone reading
      const fields = entry.fields.filter((field) => !(before && after && !(before[field] ?? false) && after[field] === false))
      const text = diffFields(before, after, fields)
      if (!text) return
      const action = entry.action ?? (!entry.before ? 'create' : !entry.after ? 'delete' : 'update')
      statements.push({
        sql: 'INSERT INTO history (at, actor, actor_kind, action, entity, entity_id, label, changes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        params: [at, writer.name, writer.kind, action, entry.entity, entry.id, entry.label || entry.id, text],
      })
    },

    /** Writes it all, and tells pomuku which rows to send to the sheet. */
    async commit(sent: Change[]) {
      if (!changes.length) return
      try {
        await db.batch(statements)
      } catch (error) {
        const message = String((error as Error)?.message ?? error)
        if (/malformed JSON|UNIQUE constraint failed/i.test(message)) {
          throw new ApiError(409, 'someone else saved this just now; reload and try again')
        }
        throw error
      }
      sent.push(...changes)
    },
  }
}

export type Transaction = ReturnType<typeof transaction>
