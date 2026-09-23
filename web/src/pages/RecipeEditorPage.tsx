import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { archiveRecipe, deleteRecipe, getRecipe, saveRecipe } from '@/api/client'
import { mintRecipeId } from '@/api/ids'
import type { Difficulty, RecipeFull, RecipeIngredient, RecipeStep } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { ThisIsButton } from '@/kitchen/IngredientPicker'
import { useWriteAction } from '@/hooks/useWriteAction'
import { trackReadFailed } from '@/lib/analytics'
import { RetryNotice } from '@/components/RetryNotice'
import { FieldHint, FieldLabel } from '@/components/FieldHint'
import { RecipeImageField } from '@/components/RecipeImageField'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { Input } from '@/components/ui/input'
import { QuantityText } from '@/quantity/QuantityText'
import { resolveIngredient } from '@/lib/ingredients'
import { isWebUrl, sameLink, titleFromUrl } from '@/lib/bookmark'
import { LANG_CODES, type LangCode } from '@/lib/parse'
import { lineFromText, lineToText, splitIngredientList, splitStepList, suggestTimer, durationMinutes, type PastedLine, type PastedStep } from '@/lib/recipeDraft'
import { withImport, type ImportHandoff } from '@/lib/recipeImport'
import { LoadingAvatar } from '@/components/LoadingAvatar'

const selectClass = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm'
const DIFFICULTIES: Difficulty[] = ['', 'easy', 'medium', 'hard']

/** An editor row: the text as typed is the source of truth for a line. */
interface LineRow { key: number; text: string; optional: boolean; group: string }
interface StepRow { key: number; text: string; minutes: string; timer: boolean; group: string }

let nextKey = 1
const key = () => nextKey++

const lineRow = (p: PastedLine): LineRow => ({ key: key(), text: p.text, optional: false, group: p.group })
const stepRow = (p: PastedStep): StepRow => ({ key: key(), text: p.text, minutes: p.minutes === null ? '' : String(p.minutes), timer: false, group: p.group })

function emptyRecipe(lang: LangCode, bookmark: boolean): RecipeFull {
  return {
    id: '', title: '', course: '', cuisine: '', servings: 2, prepMin: null, cookMin: null, restMin: null, totalMin: null,
    difficulty: '', tags: [], language: lang, source: '', sourceUrl: '', imageUrl: '', summary: '', notes: '',
    ingredientIds: [], timesCooked: 0, lastCooked: '', favorite: false, archived: false, bookmark, ingredients: [], steps: [],
  }
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

const minutesOf = (text: string): number | null => {
  const s = text.trim()
  if (!s) return null
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * Create (`/recipe/new`) or edit (`/recipe/:id/edit`) a recipe. Each ingredient
 * is one typed line, parsed in the recipe's own language with a live preview of
 * what was understood; a whole list can be pasted at once. The Artusi number is
 * previewed on create and never re-minted on edit.
 *
 * `?bookmark=1` creates a bookmark instead: a link to a recipe on another site,
 * with no lines or steps. `?convert=1` on a bookmark opens it as a recipe to
 * write out, keeping its id, link and photo.
 *
 * A recipe read by the import page arrives in the router's state and opens
 * unsaved: on `/recipe/new` as a new recipe, on a bookmark's convert as what
 * the bookmark doesn't already have.
 */
export function RecipeEditorPage() {
  const { id } = useParams()
  const isNew = !id
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { authorized } = useAuth()
  const { recipes, lists, termOf, index, reload } = useKitchen()
  const { run, busy, error } = useWriteAction()
  const [params] = useSearchParams()
  const location = useLocation()
  const convert = params.get('convert') === '1'
  // Read once: a reload of the editor keeps the router state, and that is fine,
  // since the recipe it holds was never saved.
  const [handoff] = useState<ImportHandoff | null>(() => (location.state as ImportHandoff | null) ?? null)

  const [base, setBase] = useState<RecipeFull | null>(
    isNew ? emptyRecipe((i18n.resolvedLanguage ?? 'en') as LangCode, params.get('bookmark') === '1') : null,
  )
  const [card, setCard] = useState<RecipeFull | null>(() => (base && handoff ? withImport(base, handoff, false) : base))
  // The row "add a line" / "add a step" just created. It takes the focus, so
  // typing goes into it instead of pressing the still-focused button again
  // (a space on a focused button clicks it).
  const [added, setAdded] = useState<number | null>(null)
  const [lines, setLines] = useState<LineRow[]>(() => (isNew && handoff ? handoff.imported.lines.map(lineRow) : []))
  const [steps, setSteps] = useState<StepRow[]>(() => (isNew && handoff ? handoff.imported.steps.map(stepRow) : []))
  const [paste, setPaste] = useState('')
  const [stepPaste, setStepPaste] = useState('')
  const [tags, setTags] = useState(() => (isNew && handoff ? (handoff.imported.fields.tags ?? []).join(', ') : ''))
  const [dirty, setDirty] = useState(isNew && handoff !== null)
  // Archive and delete each ask first; only one question shows at a time.
  const [confirming, setConfirming] = useState<'archive' | 'delete' | null>(null)
  // Which read failed, so a new recipe or a retry starts without the notice.
  const [reloadKey, setReloadKey] = useState(0)
  const [failedRead, setFailedRead] = useState<string | null>(null)
  const read = `${id}#${reloadKey}`
  const failed = failedRead === read

  useEffect(() => {
    if (isNew || !authorized) return
    let cancelled = false
    void getRecipe(id)
      .then((recipe) => {
        if (cancelled || !recipe) return
        setBase(recipe)
        if (convert && recipe.bookmark) {
          // A bookmark's servings stand for nothing, so the import's win.
          const filled = handoff ? withImport({ ...recipe, servings: 0 }, handoff, true) : recipe
          setCard({ ...filled, bookmark: false, servings: filled.servings > 0 ? filled.servings : recipe.servings > 0 ? recipe.servings : 2 })
          setTags(filled.tags.join(', '))
          setLines(handoff ? handoff.imported.lines.map(lineRow) : [])
          setSteps(handoff ? handoff.imported.steps.map(stepRow) : [])
          setDirty(true)
          return
        }
        setCard(recipe)
        setTags(recipe.tags.join(', '))
        setLines(recipe.ingredients.map((l) => ({ key: key(), text: lineToText(l, recipe.language), optional: l.optional, group: l.group })))
        setSteps(recipe.steps.map((s) => ({ key: key(), text: s.text, minutes: s.minutes === null ? '' : String(s.minutes), timer: s.timer, group: s.group })))
      })
      // A cold backend can time out; offer another try instead of spinning forever.
      .catch((err) => {
        if (cancelled) return
        setFailedRead(read)
        trackReadFailed('editor', id, err)
      })
    return () => { cancelled = true }
  }, [id, isNew, authorized, read, convert, handoff])

  // Leaving with unsaved edits asks first (reload, tab close).
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const lang = card?.language ?? 'en'
  const drafts = useMemo(
    () => lines.map((row, i) => ({ row, ...lineFromText(row.text, lang, index, { sort: i + 1, optional: row.optional, group: row.group }) })),
    [lines, lang, index],
  )
  const previewId = useMemo(
    () => (card && isNew ? mintRecipeId(card.title, card.course, lists.courseCodes, recipes.map((r) => r.id)) : card?.id ?? ''),
    [card, isNew, lists.courseCodes, recipes],
  )

  if (!authorized) return <SignInWall />
  if (failed && !card) return <RetryNotice onRetry={() => setReloadKey((k) => k + 1)} />
  if (!card) return <LoadingAvatar />

  const update = (patch: Partial<RecipeFull>) => { setCard({ ...card, ...patch }); setDirty(true) }
  const setLinesDirty = (next: LineRow[]) => { setLines(next); setDirty(true) }
  const setStepsDirty = (next: StepRow[]) => { setSteps(next); setDirty(true) }
  const numberField = (value: number | null, onChange: (n: number | null) => void, idAttr: string) => (
    <Input id={idAttr} inputMode="numeric" value={value === null ? '' : String(value)} onChange={(e) => onChange(minutesOf(e.target.value))} />
  )

  // A list still sitting in the paste box counts as lines: saving without
  // pressing "split into lines" used to drop it silently.
  const pastedRows = (text: string): LineRow[] => splitIngredientList(text).map(lineRow)
  const addPasted = () => {
    const pasted = pastedRows(paste)
    if (!pasted.length) return
    setLinesDirty([...lines, ...pasted])
    setPaste('')
  }
  // The same for a pasted method: whatever is left in its box counts as steps.
  const pastedStepRows = (text: string): StepRow[] => splitStepList(text).map(stepRow)
  const addPastedSteps = () => {
    const pasted = pastedStepRows(stepPaste)
    if (!pasted.length) return
    setStepsDirty([...steps, ...pasted])
    setStepPaste('')
  }

  const bookmark = card.bookmark
  const urlOk = isWebUrl(card.sourceUrl)
  const duplicate = sameLink(card.sourceUrl, recipes, card.id)
  const valid = bookmark
    ? card.title.trim() !== '' && urlOk
    : card.title.trim() !== '' && card.servings > 0 && drafts.every((d) => d.line.item !== '') && steps.every((s) => s.text.trim() !== '')

  const save = () => {
    const pending = pastedRows(paste).map((row, i) => lineFromText(row.text, lang, index, { sort: drafts.length + i + 1, group: row.group }).line)
    const recipe: RecipeFull = {
      ...card,
      title: card.title.trim(),
      sourceUrl: card.sourceUrl.trim(),
      tags: tags.split(',').map((x) => x.trim()).filter(Boolean),
      ingredients: bookmark ? [] : [...drafts.map((d): RecipeIngredient => d.line), ...pending],
      steps: bookmark ? [] : [...steps, ...pastedStepRows(stepPaste)].map((s, i): RecipeStep => ({
        recipeId: card.id, step: i + 1, text: s.text.trim(), minutes: minutesOf(s.minutes), timer: s.timer, group: s.group.trim(),
      })),
    }
    void run(() => saveRecipe(recipe), (saved) => {
      setPaste('')
      setStepPaste('')
      setDirty(false)
      void reload()
      navigate(`/recipe/${saved.id}`)
    })
  }

  const cancelHref = isNew ? '/' : `/recipe/${card.id}`

  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); if (valid) save() }}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-medium">
          {bookmark
            ? (isNew ? t('bookmark.newTitle') : t('bookmark.editTitle'))
            : (isNew ? t('editor.newTitle') : t('editor.editTitle'))}
        </h1>
        <span className="text-xs text-muted-foreground tabular-nums">{previewId}</span>
      </header>

      {bookmark && <p className="text-sm text-muted-foreground">{t('bookmark.intro')}</p>}

      <section className="grid gap-3 sm:grid-cols-2">
        {bookmark && (
          <div className="space-y-1 sm:col-span-2">
            <FieldLabel htmlFor="r-link" hint={t('bookmark.hint_link')}>{t('bookmark.link')}</FieldLabel>
            <Input
              id="r-link" type="url" inputMode="url" required autoFocus={isNew} placeholder="https://"
              value={card.sourceUrl}
              onChange={(e) => update({ sourceUrl: e.target.value })}
              // A link whose address reads like a title fills in an empty title.
              onBlur={() => { if (!card.title.trim() && urlOk) update({ title: titleFromUrl(card.sourceUrl) }) }}
            />
            {card.sourceUrl.trim() !== '' && !urlOk && <p className="text-xs text-destructive">{t('bookmark.badLink')}</p>}
          </div>
        )}
        {duplicate && (
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {t('bookmark.duplicate')} <Link className="underline" to={`/recipe/${duplicate.id}`}>{duplicate.title}</Link>
          </p>
        )}
        <div className="space-y-1 sm:col-span-2">
          <FieldLabel htmlFor="r-title" hint={t('editor.hint_title')}>{t('editor.title')}</FieldLabel>
          <Input id="r-title" value={card.title} onChange={(e) => update({ title: e.target.value })} required />
        </div>
        <div className="space-y-1">
          <FieldLabel htmlFor="r-lang" hint={t('editor.hint_language')}>{t('editor.language')}</FieldLabel>
          <select id="r-lang" className={selectClass} value={card.language} onChange={(e) => update({ language: e.target.value as LangCode })}>
            {LANG_CODES.map((l) => <option key={l} value={l}>{t(`editor.lang_${l}`)}</option>)}
          </select>
        </div>
        {!bookmark && (
          <div className="space-y-1">
            <FieldLabel htmlFor="r-servings" hint={t('editor.hint_servings')}>{t('recipe.servings')}</FieldLabel>
            {numberField(card.servings, (n) => update({ servings: n ?? 0 }), 'r-servings')}
          </div>
        )}
        <div className="space-y-1">
          <FieldLabel htmlFor="r-course" hint={t('editor.hint_course')}>{t('editor.course')}</FieldLabel>
          <select id="r-course" className={selectClass} value={card.course} onChange={(e) => update({ course: e.target.value })}>
            <option value="">—</option>
            {lists.courses.map((c) => <option key={c.name} value={c.name}>{termOf(lists.courses, c.name)}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <FieldLabel htmlFor="r-cuisine" hint={t('editor.hint_cuisine')}>{t('editor.cuisine')}</FieldLabel>
          <select id="r-cuisine" className={selectClass} value={card.cuisine} onChange={(e) => update({ cuisine: e.target.value })}>
            <option value="">—</option>
            {lists.cuisines.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {!bookmark && <div className="grid grid-cols-3 gap-2 sm:col-span-2">
          <div className="space-y-1"><FieldLabel htmlFor="r-prep" hint={t('editor.hint_prep')}>{t('recipe.prep')}</FieldLabel>{numberField(card.prepMin, (n) => update({ prepMin: n }), 'r-prep')}</div>
          <div className="space-y-1"><FieldLabel htmlFor="r-cook" hint={t('editor.hint_cook')}>{t('recipe.cook')}</FieldLabel>{numberField(card.cookMin, (n) => update({ cookMin: n }), 'r-cook')}</div>
          <div className="space-y-1"><FieldLabel htmlFor="r-rest" hint={t('editor.hint_rest')}>{t('recipe.rest')}</FieldLabel>{numberField(card.restMin, (n) => update({ restMin: n }), 'r-rest')}</div>
        </div>}
        {!bookmark && (
          <div className="space-y-1">
            <FieldLabel htmlFor="r-difficulty" hint={t('editor.hint_difficulty')}>{t('editor.difficulty')}</FieldLabel>
            <select id="r-difficulty" className={selectClass} value={card.difficulty} onChange={(e) => update({ difficulty: e.target.value as Difficulty })}>
              {DIFFICULTIES.map((d) => <option key={d} value={d}>{d ? t(`editor.difficulty_${d}`) : '—'}</option>)}
            </select>
          </div>
        )}
        <div className="space-y-1">
          <FieldLabel htmlFor="r-tags" hint={t('editor.hint_tags')}>{t('editor.tags')}</FieldLabel>
          <Input id="r-tags" value={tags} onChange={(e) => { setTags(e.target.value); setDirty(true) }} placeholder={lists.tags.map((x) => x.name).slice(0, 3).join(', ')} />
        </div>
        <div className="space-y-1"><FieldLabel htmlFor="r-source" hint={t('editor.hint_source')}>{t('editor.source')}</FieldLabel><Input id="r-source" value={card.source} onChange={(e) => update({ source: e.target.value })} /></div>
        {!bookmark && <div className="space-y-1"><FieldLabel htmlFor="r-source-url" hint={t('editor.hint_sourceUrl')}>{t('editor.sourceUrl')}</FieldLabel><Input id="r-source-url" type="url" value={card.sourceUrl} onChange={(e) => update({ sourceUrl: e.target.value })} /></div>}
        <RecipeImageField
          recipeId={isNew ? '' : card.id}
          value={card.imageUrl}
          onChange={(imageUrl) => update({ imageUrl })}
          // Stored photos are already on the sheet, so this is not an unsaved edit.
          onStored={(imageUrl) => setCard({ ...card, imageUrl })}
        />
        <div className="space-y-1 sm:col-span-2"><FieldLabel htmlFor="r-summary" hint={t('editor.hint_summary')}>{t('editor.summary')}</FieldLabel><Input id="r-summary" value={card.summary} onChange={(e) => update({ summary: e.target.value })} /></div>
        <div className="space-y-1 sm:col-span-2"><FieldLabel htmlFor="r-notes" hint={t('editor.hint_notes')}>{t('editor.notes')}</FieldLabel><Input id="r-notes" value={card.notes} onChange={(e) => update({ notes: e.target.value })} /></div>
      </section>

      {bookmark ? (
        <Button type="button" variant="outline" size="sm" onClick={() => update({ bookmark: false, servings: card.servings > 0 ? card.servings : 2 })}>
          {t('bookmark.convert')}
        </Button>
      ) : (<>
      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 text-sm font-medium">{t('recipe.ingredients')}<FieldHint text={t('editor.hint_lines')} /></h2>
        <p className="text-xs text-muted-foreground">{t('editor.linesHint')}</p>
        <ul className="space-y-2">
          {drafts.map(({ row, line, parsed }, i) => {
            const unresolved = line.item && !line.ingredientId && resolveIngredient(line.item, index).id === null
            return (
              <li key={row.key} className="space-y-1 rounded-md border p-2">
                <div className="flex gap-1">
                  <Input
                    aria-label={t('editor.line', { n: i + 1 })}
                    autoFocus={row.key === added}
                    value={row.text}
                    onChange={(e) => setLinesDirty(lines.map((r) => (r.key === row.key ? { ...r, text: e.target.value } : r)))}
                  />
                  <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" onClick={() => setLinesDirty(move(lines, i, i - 1))} glyph="↑" label={t('editor.up')} />
                  <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" onClick={() => setLinesDirty(move(lines, i, i + 1))} glyph="↓" label={t('editor.down')} />
                  <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" onClick={() => setLinesDirty(lines.filter((r) => r.key !== row.key))} glyph="🗑️" label={t('editor.remove')} />
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {line.item ? (
                    <span>
                      <QuantityText qty={line.qty} /> · {line.item}{line.prepNote && `, ${line.prepNote}`}
                    </span>
                  ) : <span className="text-destructive">{t('editor.noName')}</span>}
                  {parsed.confidence === 'implied-count' && <span>{t('editor.impliedCount')}</span>}
                  {parsed.confidence === 'range' && <span>{t('editor.range')}</span>}
                  {unresolved && <ThisIsButton word={line.item} />}
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={row.optional} onChange={(e) => setLinesDirty(lines.map((r) => (r.key === row.key ? { ...r, optional: e.target.checked } : r)))} />
                    {t('recipe.optional')}
                  </label>
                  <input
                    className="border-input h-6 w-32 rounded border bg-transparent px-1"
                    value={row.group}
                    placeholder={t('editor.group')}
                    onChange={(e) => setLinesDirty(lines.map((r) => (r.key === row.key ? { ...r, group: e.target.value } : r)))}
                  />
                </div>
              </li>
            )
          })}
        </ul>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          const k = key()
          setAdded(k)
          setLinesDirty([...lines, { key: k, text: '', optional: false, group: lines.at(-1)?.group ?? '' }])
        }}>
          {t('editor.addLine')}
        </Button>
        <div className="space-y-1">
          <FieldLabel htmlFor="r-paste" hint={t('editor.hint_paste')}>{t('editor.paste')}</FieldLabel>
          <textarea id="r-paste" className="border-input bg-background min-h-20 w-full rounded-md border p-2 text-sm" value={paste} onChange={(e) => { setPaste(e.target.value); setDirty(true) }} />
          <Button type="button" variant="outline" size="sm" disabled={!paste.trim()} onClick={addPasted}>{t('editor.splitPaste')}</Button>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 text-sm font-medium">{t('recipe.steps')}<FieldHint text={t('editor.hint_steps')} /></h2>
        <ol className="space-y-2">
          {steps.map((step, i) => {
            const suggested = suggestTimer(step.text)
            return (
              <li key={step.key} className="space-y-1 rounded-md border p-2">
                <div className="flex gap-1">
                  <textarea
                    aria-label={t('recipe.step', { n: i + 1 })}
                    autoFocus={step.key === added}
                    className="border-input bg-background min-h-16 w-full rounded-md border p-2 text-sm"
                    value={step.text}
                    onChange={(e) => {
                      const text = e.target.value
                      const minutes = step.minutes || (durationMinutes(text) !== null ? String(durationMinutes(text)) : '')
                      setStepsDirty(steps.map((s) => (s.key === step.key ? { ...s, text, minutes } : s)))
                    }}
                  />
                  <div className="flex flex-col">
                    <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" disabled={i === 0} onClick={() => setStepsDirty(move(steps, i, 0))} glyph="⤒" label={t('editor.top')} />
                    <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" onClick={() => setStepsDirty(move(steps, i, i - 1))} glyph="↑" label={t('editor.up')} />
                    <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" onClick={() => setStepsDirty(move(steps, i, i + 1))} glyph="↓" label={t('editor.down')} />
                    <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" disabled={i === steps.length - 1} onClick={() => setStepsDirty(move(steps, i, steps.length - 1))} glyph="⤓" label={t('editor.bottom')} />
                    <GlyphButton type="button" variant="ghost" size="sm" className="min-w-8" onClick={() => setStepsDirty(steps.filter((s) => s.key !== step.key))} glyph="🗑️" label={t('editor.remove')} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <label className="flex items-center gap-1">
                    {t('editor.minutes')}
                    <input className="border-input h-6 w-14 rounded border bg-transparent px-1" inputMode="numeric" value={step.minutes} onChange={(e) => setStepsDirty(steps.map((s) => (s.key === step.key ? { ...s, minutes: e.target.value } : s)))} />
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={step.timer} onChange={(e) => setStepsDirty(steps.map((s) => (s.key === step.key ? { ...s, timer: e.target.checked } : s)))} />
                    {t('editor.timer')}
                  </label>
                  {suggested && !step.timer && (
                    <button type="button" className="underline underline-offset-2" onClick={() => setStepsDirty(steps.map((s) => (s.key === step.key ? { ...s, timer: true } : s)))}>
                      {t('editor.suggestTimer')}
                    </button>
                  )}
                  <input className="border-input h-6 w-32 rounded border bg-transparent px-1" value={step.group} placeholder={t('editor.group')} onChange={(e) => setStepsDirty(steps.map((s) => (s.key === step.key ? { ...s, group: e.target.value } : s)))} />
                </div>
              </li>
            )
          })}
        </ol>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          const k = key()
          setAdded(k)
          setStepsDirty([...steps, { key: k, text: '', minutes: '', timer: false, group: steps.at(-1)?.group ?? '' }])
        }}>
          {t('editor.addStep')}
        </Button>
        <div className="space-y-1">
          <FieldLabel htmlFor="r-paste-steps" hint={t('editor.hint_pasteSteps')}>{t('editor.pasteSteps')}</FieldLabel>
          <textarea id="r-paste-steps" className="border-input bg-background min-h-20 w-full rounded-md border p-2 text-sm" value={stepPaste} onChange={(e) => { setStepPaste(e.target.value); setDirty(true) }} />
          <Button type="button" variant="outline" size="sm" disabled={!stepPaste.trim()} onClick={addPastedSteps}>{t('editor.splitSteps')}</Button>
        </div>
      </section>
      </>)}

      {error && <p className="text-destructive text-sm">{/recipe in use/.test(error) ? t('editor.deleteInUse') : error}</p>}

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        {!isNew && base && (
          confirming ? (
            <span className="flex flex-wrap items-center gap-2 text-sm">
              {confirming === 'archive' ? t('editor.archiveConfirm') : t('editor.deleteConfirm')}
              <GlyphButton
                type="button" size="sm" variant="destructive" disabled={busy}
                onClick={() => void run(
                  async () => { if (confirming === 'archive') await archiveRecipe(base.id); else await deleteRecipe(base.id) },
                  () => { setDirty(false); void reload(); navigate('/') },
                )}
                glyph={confirming === 'archive' ? '🗃️' : '🗑️'}
                label={confirming === 'archive' ? t('ingredients.archive') : t('editor.delete')}
              />
              <GlyphButton type="button" size="sm" variant="ghost" onClick={() => setConfirming(null)} glyph="❌" label={t('common.cancel')} />
            </span>
          ) : (
            <span className="flex items-center gap-2">
              <GlyphButton type="button" variant="ghost" onClick={() => setConfirming('archive')} glyph="🗃️" label={t('ingredients.archive')} />
              <GlyphButton type="button" variant="ghost" onClick={() => setConfirming('delete')} glyph="🗑️" label={t('editor.delete')} />
            </span>
          )
        )}
        <div className="ml-auto flex gap-2">
          <GlyphButton asChild variant="ghost" label={t('common.cancel')}>
            <Link to={cancelHref} onClick={(e) => { if (dirty && !window.confirm(t('editor.discard'))) e.preventDefault() }}>
              ❌
            </Link>
          </GlyphButton>
          <GlyphButton type="submit" disabled={busy || !valid} glyph="💾" label={t('common.save')} />
        </div>
      </footer>
    </form>
  )
}
