import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { getHistory, type HistoryPage as Page } from '@/api/client'
import type { HistoryEntry } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useSubHeaderContainer } from '@/components/subheader'
import { LoadingAvatar } from '@/components/LoadingAvatar'
import { RetryNotice } from '@/components/RetryNotice'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { QuantityText } from '@/quantity/QuantityText'
import { parseChanges, quantityFromHistory } from '@/lib/history'
import { cn } from '@/lib/utils'

const PAGE = 30
const ENTITIES: HistoryEntry['entity'][] = ['recipe', 'ingredient', 'product', 'pantry', 'grocery', 'plan', 'list', 'user']
const ICON: Record<HistoryEntry['entity'], string> = {
  recipe: '📖', ingredient: '🥕', product: '🍷', pantry: '🧺', grocery: '🛒', plan: '📅', list: '🏷️', user: '⚙️',
}
const selectClass = 'border-input bg-background h-8 rounded-md border px-2 text-sm'

/** "3 minutes ago", in the reader's language. */
function relativeTime(iso: string, lang: string | undefined): string {
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [['year', 31_536_000], ['month', 2_592_000], ['day', 86_400], ['hour', 3600], ['minute', 60]]
  for (const [unit, size] of steps) if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  return rtf.format(Math.round(seconds), 'second')
}

/** A diff value: a quantity is formatted for the reader, anything else shown as written. */
function Value({ text }: { text: string | null }) {
  if (text === null) return null
  const qty = quantityFromHistory(text)
  if (qty) return <QuantityText qty={qty} />
  // An address (a photo, a source) is shown as stored.
  return <span className={/^https?:\/\//.test(text) ? 'normal-case break-all' : undefined}>{text === '' ? '—' : text}</span>
}

/**
 * The activity log: every change anyone made, newest first, the way the
 * sibling apps show it. A pantry row that was overwritten because its units
 * couldn't be reconciled is marked, since those are the ones worth auditing.
 */
export function HistoryPage() {
  const { t, i18n } = useTranslation()
  const { authorized } = useAuth()
  const { recipes, index } = useKitchen()
  const slot = useSubHeaderContainer()
  const [entity, setEntity] = useState('')
  const [actor, setActor] = useState('')
  const [page, setPage] = useState<Page | null>(null)
  const [more, setMore] = useState<HistoryEntry[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const [error, setError] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!authorized) return
    let cancelled = false
    void getHistory({ limit: PAGE, entity: entity || undefined, actor: actor || undefined })
      .then((p) => { if (!cancelled) { setPage(p); setMore([]); setError(false) } })
      .catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [authorized, entity, actor, reloadKey])

  if (!authorized) return <SignInWall />
  if (!page && !error) return <LoadingAvatar />

  const entries = [...(page?.entries ?? []), ...more]
  const loadMore = () => void getHistory({ offset: entries.length, limit: PAGE, entity: entity || undefined, actor: actor || undefined })
    .then((p) => setMore((m) => [...m, ...p.entries]))
    .catch(() => setError(true))

  const hrefOf = (e: HistoryEntry): string | null => {
    if (e.entity === 'recipe' && recipes.some((r) => r.id === e.entityId)) return `/recipe/${e.entityId}`
    if (e.entity === 'ingredient' && index.byId.has(e.entityId)) return '/ingredients'
    if (e.entity === 'product') return '/ingredients?tab=products'
    if (e.entity === 'pantry') return '/pantry'
    if (e.entity === 'grocery') return '/grocery'
    if (e.entity === 'plan') return '/plan'
    if (e.entity === 'list' || e.entity === 'user') return '/settings'
    return null
  }

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <select aria-label={t('history.entity')} className={selectClass} value={entity} onChange={(e) => setEntity(e.target.value)}>
        <option value="">{t('history.everything')}</option>
        {ENTITIES.map((x) => <option key={x} value={x}>{ICON[x]} {t(`history.entity_${x}`)}</option>)}
      </select>
      {(page?.actors.length ?? 0) > 1 && (
        <select aria-label={t('history.actor')} className={selectClass} value={actor} onChange={(e) => setActor(e.target.value)}>
          <option value="">{t('history.anyone')}</option>
          {page!.actors.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      )}
    </div>
  )

  return (
    <div className="flex flex-col gap-4">
      {slot && createPortal(toolbar, slot)}
      <h2 className="text-xl font-semibold">{t('history.title')}</h2>
      {error && <RetryNotice message={t('history.loadError')} onRetry={() => { setError(false); setReloadKey((k) => k + 1) }} />}
      {!error && entries.length === 0 && <p className="text-muted-foreground">{t('history.empty')}</p>}

      <div className="flex flex-col gap-2">
        {entries.map((entry, i) => {
          const { overwrite, parts } = parseChanges(entry.changes, entry.action)
          const href = hrefOf(entry)
          // The log has one favorite action for both directions; the diff tells which.
          const action = entry.action === 'favorite' && parts.some((p) => p.field === 'favorite' && p.after === 'false') ? 'unfavorite' : entry.action
          return (
            // Timestamps aren't unique (two writes in one request), so pair with the index.
            <Card key={`${entry.timestamp}-${i}`} className={cn('py-0', overwrite && 'border-amber-300 dark:border-amber-800')}>
              <CardContent className="flex flex-col gap-1 py-3">
                <button type="button" className="text-left text-sm" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
                  <span aria-hidden className="mr-2">{ICON[entry.entity]}</span>
                  <span className="font-medium">{entry.actor}</span>{' '}
                  {t(`history.action_${action}`, { defaultValue: action })}{' '}
                  <span className="lowercase">{entry.label}</span>
                  {overwrite && <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">🦉 {t('history.overwrite')}</span>}
                </button>
                {open === i && (
                  <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {parts.map((p) => (
                      <li key={p.field}>
                        <span className="text-foreground">{t(`history.field_${p.field}`, { defaultValue: p.field })}</span>:{' '}
                        <Value text={p.before} />{p.before !== null && p.after !== null && ' → '}<Value text={p.after} />
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-1 flex justify-between text-xs text-muted-foreground">
                  {href ? <Link to={href} className="underline">{t('history.open')}</Link> : <span />}
                  <time dateTime={entry.timestamp} title={new Date(entry.timestamp).toLocaleString(i18n.resolvedLanguage)}>
                    {relativeTime(entry.timestamp, i18n.resolvedLanguage)}
                  </time>
                </p>
              </CardContent>
            </Card>
          )
        })}
      </div>
      {page && entries.length < page.total && (
        <Button variant="outline" onClick={loadMore}>{t('history.more', { count: page.total - entries.length })}</Button>
      )}
    </div>
  )
}
