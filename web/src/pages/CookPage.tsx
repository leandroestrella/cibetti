import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { deductPantry, getRecipe, onFreshRecipe, peekRecipe, recordCooked } from '@/api/client'
import type { RecipeFull } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useLarder } from '@/larder/LarderProvider'
import { useWriteAction } from '@/hooks/useWriteAction'
import { trackReadFailed } from '@/lib/analytics'
import { RetryNotice } from '@/components/RetryNotice'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { QuantityText } from '@/quantity/QuantityText'
import { formatClock, formatMinutes, todayIso } from '@/lib/format'
import { deductForCook, matchRecipe } from '@/lib/matching'
import * as T from '@/lib/timers'
import { LoadingAvatar } from '@/components/LoadingAvatar'

// ---------------------------------------------------------------------------
// Timers: owned by this route only, so leaving cook mode ends them.
// ---------------------------------------------------------------------------

interface CookValue {
  timers: T.Timer[]
  now: number
  ensure: (id: string, label: string, minutes: number) => void
  update: (id: string, fn: (t: T.Timer, now: number) => T.Timer) => void
  anyRunning: boolean
}

const CookContext = createContext<CookValue | null>(null)

function useCook(): CookValue {
  const value = use(CookContext)
  if (!value) throw new Error('useCook must be used inside cook mode')
  return value
}

/** A short beep and a buzz. Both are best effort: no audio or vibration, no complaint. */
function ring(): void {
  try {
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (AudioCtor) {
      const ctx = new AudioCtor()
      const osc = ctx.createOscillator()
      osc.frequency.value = 880
      osc.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.6)
    }
  } catch { /* no sound available */ }
  try { navigator.vibrate?.([300, 150, 300]) } catch { /* no vibration */ }
}

function CookProvider({ children }: { children: ReactNode }) {
  const [timers, setTimers] = useState<T.Timer[]>([])
  const [now, setNow] = useState(() => Date.now())
  // Which finished timers already rang: a ref, since ringing changes nothing on screen.
  const rung = useRef(new Set<string>())

  // The interval only re-renders; the time itself always comes from Date.now().
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const finished = timers.filter((t) => T.isDone(t, now) && !rung.current.has(t.id))
    if (!finished.length) return
    ring()
    for (const t of finished) rung.current.add(t.id)
  }, [timers, now])

  const ensure = useCallback((id: string, label: string, minutes: number) => {
    setTimers((cur) => (cur.some((t) => t.id === id) ? cur : [...cur, T.newTimer(id, label, minutes)]))
  }, [])
  const update = useCallback((id: string, fn: (t: T.Timer, now: number) => T.Timer) => {
    const at = Date.now()
    setTimers((cur) => cur.map((t) => (t.id === id ? fn(t, at) : t)))
    rung.current.delete(id)
  }, [])

  const anyRunning = timers.some((t) => T.isRunning(t) && !T.isDone(t, now))
  const value = useMemo(() => ({ timers, now, ensure, update, anyRunning }), [timers, now, ensure, update, anyRunning])
  return <CookContext value={value}>{children}</CookContext>
}

/** Keep the screen on while this page is open, where the browser allows it. */
function useWakeLock() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    let cancelled = false
    const request = async () => {
      try {
        const nav = navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }
        const got = await nav.wakeLock?.request('screen')
        if (cancelled) void got?.release()
        else lock = got ?? null
      } catch { /* not supported or refused: the screen may sleep */ }
    }
    void request()
    // The lock is dropped when the tab is hidden; take it again on return.
    const onVisible = () => { if (document.visibilityState === 'visible') void request() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      void lock?.release()
    }
  }, [])
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/**
 * Cook mode: full screen, no app chrome. Mise en place first, then one step at
 * a time with its timers, then a finish sheet that counts the cook and, only
 * if asked, takes what was used out of the pantry.
 */
export function CookPage() {
  const { authorized } = useAuth()
  if (!authorized) return <div className="mx-auto max-w-6xl px-4 sm:px-6"><SignInWall /></div>
  return (
    <CookProvider>
      <CookRunner />
    </CookProvider>
  )
}

function CookRunner() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { anyRunning, timers, now, update } = useCook()
  const [recipe, setRecipe] = useState<RecipeFull | null>(null)
  // Which read failed, so a new recipe or a retry starts without the notice.
  const [reloadKey, setReloadKey] = useState(0)
  const [failedRead, setFailedRead] = useState<string | null>(null)
  const read = `${id}#${reloadKey}`
  const failed = failedRead === read
  const [page, setPage] = useState(0) // 0 = mise en place, 1..n = steps, n+1 = finish
  const [used, setUsed] = useState<Record<string, boolean>>({})
  useWakeLock()

  useEffect(() => {
    let cancelled = false
    const show = (r: RecipeFull | null, first: boolean) => {
      if (cancelled || !r) return
      setRecipe(r)
      if (first) setUsed(Object.fromEntries(r.ingredients.map((l) => [l.lineId, !l.optional])))
    }
    // The copy kept on the device opens cook mode at once; the fresh read replaces it.
    const copy = peekRecipe(id)
    show(copy, true)
    const unsubscribe = onFreshRecipe(id, (r) => show(r, false))
    // A cold backend can time out; without a copy on screen that would spin forever.
    void getRecipe(id).then((r) => show(r, !copy), (err) => {
      if (cancelled) return
      trackReadFailed('cook', id, err)
      if (!copy) setFailedRead(read)
    })
    return () => { cancelled = true; unsubscribe() }
  }, [id, read])

  const last = recipe ? recipe.steps.length + 1 : 1
  const go = useCallback((delta: number) => setPage((p) => Math.min(last, Math.max(0, p + delta))), [last])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1)
      if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go])

  // A timer still running makes leaving worth a second thought.
  useEffect(() => {
    if (!anyRunning) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [anyRunning])

  const [touchX, setTouchX] = useState<number | null>(null)

  if (failed && !recipe) return <div className="mx-auto max-w-6xl px-4 sm:px-6"><RetryNotice onRetry={() => setReloadKey((k) => k + 1)} /></div>
  if (!recipe) return <LoadingAvatar />

  const servings = Number(params.get('servings')) > 0 ? Number(params.get('servings')) : recipe.servings
  const leave = () => {
    if (anyRunning && !window.confirm(t('cook.leaveConfirm'))) return
    navigate(`/recipe/${recipe.id}`)
  }

  return (
    <div
      className="flex min-h-svh flex-col bg-background"
      onTouchStart={(e) => setTouchX(e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX === null) return
        const dx = e.changedTouches[0].clientX - touchX
        if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1)
        setTouchX(null)
      }}
    >
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <Button variant="ghost" size="sm" onClick={leave}>✕</Button>
        <h1 className="flex-1 truncate text-sm font-medium">{recipe.title}</h1>
        <span className="text-xs text-muted-foreground tabular-nums">
          {page === 0 ? t('cook.mise') : page === last ? t('cook.finish') : t('cook.stepOf', { n: page, total: recipe.steps.length })}
        </span>
      </header>

      {timers.length > 0 && (
        <div className="flex flex-wrap gap-2 border-b px-4 py-2">
          {timers.map((timer) => {
            const done = T.isDone(timer, now)
            return (
              <button
                key={timer.id}
                type="button"
                onClick={() => update(timer.id, T.isRunning(timer) ? T.pause : T.start)}
                className={`rounded-full border px-3 py-1 text-sm tabular-nums ${done ? 'animate-pulse border-amber-500 bg-amber-100 dark:bg-amber-900' : ''}`}
              >
                {timer.label} · {formatClock(T.remainingMs(timer, now) / 1000)}
              </button>
            )
          })}
        </div>
      )}

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        {page === 0 && <MiseEnPlace recipe={recipe} servings={servings} used={used} setUsed={setUsed} />}
        {page > 0 && page < last && <Step recipe={recipe} index={page - 1} />}
        {page === last && <FinishSheet recipe={recipe} servings={servings} used={used} />}
      </main>

      <footer className="sticky bottom-0 flex gap-3 border-t bg-background px-4 py-3">
        <GlyphButton variant="outline" size="lg" disabled={page === 0} onClick={() => go(-1)} glyph="◀️" label={t('cook.previous')} />
        <Button size="lg" className="flex-1" disabled={page === last} onClick={() => go(1)}>
          {page === 0 ? t('cook.start') : page === last - 1 ? t('cook.toFinish') : t('cook.next')}
        </Button>
      </footer>
    </div>
  )
}

function MiseEnPlace({
  recipe, servings, used, setUsed,
}: { recipe: RecipeFull; servings: number; used: Record<string, boolean>; setUsed: (u: Record<string, boolean>) => void }) {
  const { t } = useTranslation()
  const { index } = useKitchen()
  const { pantry } = useLarder()
  const match = useMemo(() => matchRecipe(recipe, pantry, servings, index), [recipe, pantry, servings, index])
  return (
    <section>
      <h2 className="mb-1 text-lg font-medium">{t('cook.mise')}</h2>
      <p className="mb-4 text-sm text-muted-foreground">{t('cook.miseHint', { count: servings })}</p>
      <ul className="divide-y rounded-lg border">
        {match.lines.map((line) => (
          <li key={line.lineId}>
            <label className="flex min-h-12 items-center gap-3 px-3 py-2 text-base">
              <input
                type="checkbox"
                className="size-5"
                checked={used[line.lineId] ?? !line.optional}
                onChange={(e) => setUsed({ ...used, [line.lineId]: e.target.checked })}
              />
              <span className="flex-1">
                {line.name}
                {line.prepNote && <span className="text-muted-foreground">, {line.prepNote}</span>}
                {line.optional && <span className="ml-2 text-xs text-muted-foreground">{t('recipe.optional')}</span>}
              </span>
              <QuantityText qty={line.need} className="tabular-nums text-muted-foreground" />
            </label>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Step({ recipe, index }: { recipe: RecipeFull; index: number }) {
  const { t } = useTranslation()
  const { timers, now, ensure, update } = useCook()
  const step = recipe.steps[index]
  const id = `${recipe.id}:${step.step}`
  const timer = timers.find((x) => x.id === id)

  useEffect(() => {
    if (step.timer && step.minutes) ensure(id, t('cook.stepShort', { n: step.step }), step.minutes)
  }, [id, step, ensure, t])

  return (
    <section className="space-y-6">
      {step.group && <p className="text-xs tracking-wide text-muted-foreground">{step.group}</p>}
      <p className="text-2xl leading-snug sm:text-3xl">{step.text}</p>
      {step.minutes && !step.timer && (
        <p className="text-muted-foreground">~{formatMinutes(step.minutes)}</p>
      )}
      {timer && (
        <div className="space-y-3 rounded-lg border p-4 text-center">
          <p className={`text-5xl tabular-nums ${T.isDone(timer, now) ? 'text-amber-600' : ''}`}>{formatClock(T.remainingMs(timer, now) / 1000)}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {T.isRunning(timer) ? (
              <GlyphButton size="lg" variant="outline" onClick={() => update(id, T.pause)} glyph="⏸️" label={t('cook.pause')} />
            ) : (
              <GlyphButton size="lg" onClick={() => update(id, T.start)} glyph="▶️" label={t('cook.startTimer')} />
            )}
            <Button size="lg" variant="outline" onClick={() => update(id, T.addMinute)}>+1 min</Button>
            <GlyphButton size="lg" variant="ghost" onClick={() => update(id, (x) => T.reset(x))} glyph="🔄" label={t('cook.reset')} />
          </div>
        </div>
      )}
    </section>
  )
}

function FinishSheet({ recipe, servings, used }: { recipe: RecipeFull; servings: number; used: Record<string, boolean> }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { index, conversionOf, reload } = useKitchen()
  const { pantry, plan, apply } = useLarder()
  const { run, busy, error } = useWriteAction()
  const [deduct, setDeduct] = useState(false)

  const result = useMemo(
    () => deductForCook(matchRecipe(recipe, pantry, servings, index), used, pantry, conversionOf),
    [recipe, pantry, servings, index, used, conversionOf],
  )
  const today = todayIso()
  const todaysMeal = plan.find((p) => p.date === today && p.recipeId === recipe.id && p.status !== 'cooked')
  const skipped = result.skipped.filter((s) => s.reason !== 'not-used')

  const finish = () => void run(async () => {
    if (deduct && result.patches.length) await deductPantry(result.patches)
    const { kitchen } = await recordCooked(recipe.id, todaysMeal ? { date: todaysMeal.date, slot: todaysMeal.slot } : undefined)
    return kitchen
  }, (kitchen) => {
    apply(kitchen)
    void reload()
    navigate(`/recipe/${recipe.id}`)
  })

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-medium">{t('cook.finishTitle')}</h2>
      <p className="text-sm text-muted-foreground">{todaysMeal ? t('cook.willRecordPlan') : t('cook.willRecord')}</p>

      <label className="flex items-center gap-3 rounded-lg border p-3 text-base">
        <input type="checkbox" className="size-5" checked={deduct} onChange={(e) => setDeduct(e.target.checked)} />
        {t('cook.deduct')}
      </label>

      {deduct && (
        <div className="space-y-3 text-sm">
          {result.patches.length > 0 && (
            <div>
              <h3 className="mb-1 font-medium">{t('cook.willSubtract')}</h3>
              <ul className="divide-y rounded-md border">
                {result.patches.map((p) => {
                  const before = pantry.find((r) => r.ingredientId === p.ingredientId && r.item === p.item)
                  return (
                    <li key={`${p.ingredientId}-${p.item}`} className="flex gap-2 px-3 py-2">
                      <span className="flex-1">{p.item}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {before && <QuantityText qty={before.qty} />} → <QuantityText qty={p.qty} />
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {result.clamped.length > 0 && (
            <div>
              <h3 className="mb-1 font-medium">{t('cook.clamped')}</h3>
              <ul className="space-y-1 text-muted-foreground">
                {result.clamped.map((c) => (
                  <li key={c.lineId}>{t('cook.clampedLine', { name: c.name })} <QuantityText qty={c.wanted} /> / <QuantityText qty={c.had} /></li>
                ))}
              </ul>
            </div>
          )}
          {skipped.length > 0 && (
            <div>
              <h3 className="mb-1 font-medium">{t('cook.skipped')}</h3>
              <ul className="space-y-1 text-muted-foreground">
                {skipped.map((s) => <li key={s.lineId}>{s.name} — {t(`cook.skip_${s.reason}`)}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}

      {error && <p className="text-destructive text-sm">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={busy} onClick={finish}>{deduct ? t('cook.doneDeduct') : t('cook.done')}</Button>
        <GlyphButton asChild size="lg" variant="ghost" label={t('common.cancel')}><Link to={`/recipe/${recipe.id}`}>❌</Link></GlyphButton>
      </div>
    </section>
  )
}
