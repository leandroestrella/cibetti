/**
 * The one place a match status becomes a colour, an icon and a phrase.
 *
 * Components look statuses up here rather than deciding for themselves, because
 * `environment: 'node'` tests cover this map but cannot cover a component that
 * renders `partial` as if it were `missing`. Pushing every judgement into a
 * tested lookup is what keeps that gap narrow.
 */
import type { MatchStatus } from './compare'
import type { RecipeStatus } from './matching'

export interface StatusTone {
  /** Tailwind classes for a pill or a dot. */
  className: string
  /** Emoji marker — cibetti's house iconography. */
  icon: string
  /** i18n key under `status.` */
  copyKey: string
}

export const LINE_STATUS: Record<MatchStatus, StatusTone> = {
  enough: {
    className: 'text-emerald-700 dark:text-emerald-400',
    icon: '✓',
    copyKey: 'status.enough',
  },
  partial: {
    className: 'text-amber-700 dark:text-amber-400',
    icon: '◐',
    copyKey: 'status.partial',
  },
  missing: {
    className: 'text-red-700 dark:text-red-400',
    icon: '✕',
    copyKey: 'status.missing',
  },
  // Not a warning colour. "I can't tell" is a neutral fact, not a problem with
  // your kitchen — colouring it like an error would train you to dismiss it.
  unknown: {
    className: 'text-muted-foreground',
    icon: '?',
    copyKey: 'status.unknown',
  },
}

export const RECIPE_STATUS: Record<RecipeStatus, StatusTone> = {
  ready: {
    className: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300',
    icon: '🍳',
    copyKey: 'status.ready',
  },
  almost: {
    className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
    icon: '◐',
    copyKey: 'status.almost',
  },
  missing: {
    className: 'bg-muted text-muted-foreground',
    icon: '🛒',
    copyKey: 'status.shopFirst',
  },
  unsure: {
    className: 'bg-muted text-muted-foreground',
    icon: '🦉',
    copyKey: 'status.unsure',
  },
}

/** i18n key for why a line could not be judged, or '' when there is nothing to say. */
export function reasonCopyKey(reason: string): string {
  switch (reason) {
    case 'no-conversion': return 'reason.noConversion'
    case 'vague-have': return 'reason.vagueHave'
    case 'unknown-unit': return 'reason.unknownUnit'
    case 'not-in-pantry': return 'reason.notInPantry'
    case 'staple': return 'reason.staple'
    default: return ''
  }
}
