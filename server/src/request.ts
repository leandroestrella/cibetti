/** Reading what a request sends: each helper answers the cleaned value or refuses the request, naming the field. */
import { ApiError } from '@lndrstrll/pomuku-server'
import { UNIT_CODES, VAGUE_UNITS, type Quantity, type UnitCode } from './units.ts'

export type Body = Record<string, unknown>

export const isObject = (value: unknown): value is Body => typeof value === 'object' && value !== null && !Array.isArray(value)

export function object(value: unknown, field: string): Body {
  if (!isObject(value)) throw new ApiError(422, `${field} is required`)
  return value
}

/** Text as sent, trimmed; '' for nothing. */
export const words = (value: unknown): string => (value === null || value === undefined ? '' : String(value).trim())

export function requiredText(value: unknown, field: string): string {
  const text = words(value)
  if (!text) throw new ApiError(422, `${field} is required`)
  return text
}

export function webUrl(value: unknown, field: string): string {
  const url = requiredText(value, field)
  if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) throw new ApiError(422, `${field} must be a web link starting with http:// or https://`)
  return url
}

/** Rounded to 4 decimals, so repeated sums never store float drift. */
export const rounded = (value: number) => Math.round(value * 1e4) / 1e4

/** A number, or null when empty. */
export function amount(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (typeof value === 'boolean' || !Number.isFinite(number)) throw new ApiError(422, `${field} must be a number`)
  return rounded(number)
}

/** An amount of something: never below 0, since a pantry can run out but not hold minus 30 grams. */
export function atLeastZero(value: unknown, field: string): number | null {
  const number = amount(value, field)
  return number === null ? null : Math.max(0, number)
}

export function requiredQuantity(value: unknown, field: string): Quantity {
  const given = object(value, field)
  const unit = words(given.unit).toLowerCase() as UnitCode
  if (!UNIT_CODES.includes(unit)) throw new ApiError(422, `${field} has an unknown unit: ${words(given.unit)}`)
  return { amount: VAGUE_UNITS.includes(unit) ? null : atLeastZero(given.amount, field), unit }
}

export function items(value: unknown, field: string): Body[] {
  if (!Array.isArray(value) || !value.length || !value.every(isObject)) throw new ApiError(422, `${field} are required`)
  return value
}
