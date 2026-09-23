import { useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { importRecipe, readRecipePage } from '@/api/client'
import { hasBackend } from '@/config'
import { MOCK_IMPORT_REPLY } from '@/api/mock'
import { useAuth } from '@/auth/AuthProvider'
import { useKitchen } from '@/kitchen/KitchenProvider'
import { useWriteAction } from '@/hooks/useWriteAction'
import { FieldLabel } from '@/components/FieldHint'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { Input } from '@/components/ui/input'
import { isWebUrl } from '@/lib/bookmark'
import { buildImportPrompt, parseImportReply, promptToCopy, type ImportHandoff } from '@/lib/recipeImport'

const areaClass = 'border-input bg-background w-full rounded-md border p-2 text-sm'

/**
 * `/recipe/import`: start a recipe from a link or a pasted text. An AI model
 * reads it, either through the backend (Gemini) or by copying the prompt into
 * any other assistant and pasting its reply back. Either way the result opens
 * in the editor, unsaved, to check first.
 *
 * `?url=` fills the link. `?bookmark=<id>` imports a saved link's page and
 * opens that bookmark to write out, keeping its id, title and photo.
 */
export function ImportRecipePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { authorized } = useAuth()
  const { ingredients, lists, recipes } = useKitchen()
  const [params] = useSearchParams()
  const bookmarkId = params.get('bookmark') ?? ''
  const bookmark = bookmarkId ? recipes.find((r) => r.id === bookmarkId && r.bookmark) : undefined

  const [url, setUrl] = useState(params.get('url') ?? bookmark?.sourceUrl ?? '')
  const [text, setText] = useState('')
  // The copy-the-prompt route: the prompt once built, and the reply pasted back.
  const [copyText, setCopyText] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // The photo the page's recipe data names, for when the model's answer leaves it out.
  const [pagePhoto, setPagePhoto] = useState('')
  const { run, busy, error } = useWriteAction()
  const textRef = useRef<HTMLTextAreaElement>(null)

  const prompt = useMemo(() => buildImportPrompt(ingredients, lists), [ingredients, lists])
  const link = (bookmark?.sourceUrl ?? url).trim()
  const pasted = text.trim()
  // Pasted text wins over a link: it is what the backend reads too.
  const from: { text: string } | { url: string } | null = pasted ? { text: pasted } : isWebUrl(link) ? { url: link } : null

  if (!authorized) return <SignInWall />

  const open = (answer: string, photo = pagePhoto) => {
    let handoff: ImportHandoff
    try {
      const imported = parseImportReply(answer, lists)
      if (!imported.fields.imageUrl && photo) imported.fields.imageUrl = photo
      handoff = { imported, sourceUrl: isWebUrl(link) ? link : '' }
    } catch (err) {
      setProblem(t(String(err).includes('no-json') ? 'import.noJson' : 'import.noRecipe'))
      return
    }
    navigate(bookmark ? `/recipe/${bookmark.id}/edit?convert=1` : '/recipe/new', { state: handoff })
  }

  const automatic = () => {
    if (!from) return
    setProblem(null)
    void run(() => importRecipe(prompt, from), (res) => open(res.reply, res.imageUrl))
  }

  const manual = () => {
    if (!from) return
    setProblem(null)
    setCopied(false)
    if ('text' in from) {
      setPagePhoto('')
      setCopyText(promptToCopy(prompt, from.text))
      return
    }
    void run(() => readRecipePage(from.url), (page) => {
      setPagePhoto(page.imageUrl)
      setCopyText(promptToCopy(prompt, page.source))
    })
  }

  const copy = () => {
    if (copyText === null) return
    void navigator.clipboard?.writeText(copyText).then(() => setCopied(true), () => setCopied(false))
  }

  // The backend's reasons, in the reader's words where there is one to give.
  const shownError = error && (
    /page unreadable/.test(error) ? t('import.unreadable')
      : /no AI model is set up/.test(error) ? t('import.noModel')
        : /busy/.test(error) ? t('import.busy')
          : error
  )

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-medium">{bookmark ? t('import.bookmarkTitle', { title: bookmark.title }) : t('import.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('import.intro')}</p>
      </header>

      <section className="space-y-3">
        {!bookmark && (
          <div className="space-y-1">
            <FieldLabel htmlFor="i-link" hint={t('import.hint_link')}>{t('import.link')}</FieldLabel>
            <Input
              id="i-link" type="url" inputMode="url" placeholder="https://" autoFocus
              value={url} onChange={(e) => { setUrl(e.target.value); setCopyText(null) }}
            />
            {url.trim() !== '' && !isWebUrl(url) && <p className="text-xs text-destructive">{t('bookmark.badLink')}</p>}
          </div>
        )}
        <div className="space-y-1">
          <FieldLabel htmlFor="i-text" hint={t('import.hint_text')}>{bookmark ? t('import.textInstead') : t('import.text')}</FieldLabel>
          <textarea
            id="i-text" ref={textRef} className={`${areaClass} min-h-32`}
            value={text} onChange={(e) => { setText(e.target.value); setCopyText(null) }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={busy || !from} onClick={automatic}>🪄 {t('import.automatic')}</Button>
          <Button type="button" variant="outline" disabled={busy || !from} onClick={manual}>📋 {t('import.manual')}</Button>
        </div>
        {!hasBackend && <p className="text-xs text-muted-foreground">{t('import.demo')}</p>}
        {busy && <p className="text-sm text-muted-foreground">{t('import.working')}</p>}
        {shownError && (
          <div className="space-y-1 text-sm">
            <p className="text-destructive">{shownError}</p>
            {/* What the server itself said ("the site answered HTTP 403"), in its own words. */}
            {shownError !== error && <p className="text-xs text-muted-foreground">{error.replace(/^(\w*Error: )?(page unreadable: )?/, '')}</p>}
            {/page unreadable/.test(error ?? '') && (
              <div className="flex flex-wrap gap-2">
                {isWebUrl(link) && (
                  <Button asChild variant="outline" size="sm">
                    <a href={link} target="_blank" rel="noopener noreferrer">↗ {t('import.openPage')}</a>
                  </Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => textRef.current?.focus()}>{t('import.pasteInstead')}</Button>
              </div>
            )}
          </div>
        )}
      </section>

      {copyText !== null && (
        <section className="space-y-3 rounded-lg border p-3">
          <h2 className="text-sm font-medium">{t('import.manualTitle')}</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>{t('import.manualStep1')}</li>
            <li>{t('import.manualStep2')}</li>
          </ol>
          <div className="space-y-1">
            <FieldLabel htmlFor="i-prompt" hint={t('import.hint_prompt')}>{t('import.prompt')}</FieldLabel>
            <textarea id="i-prompt" readOnly className={`${areaClass} min-h-32 font-mono text-xs`} value={copyText} onFocus={(e) => e.target.select()} />
            <div className="flex items-center gap-2">
              <GlyphButton type="button" variant="outline" size="sm" onClick={copy} glyph="📋" label={t('import.copy')} />
              {copied && <span className="text-xs text-muted-foreground">{t('import.copied')}</span>}
            </div>
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor="i-reply" hint={t('import.hint_reply')}>{t('import.reply')}</FieldLabel>
            <textarea id="i-reply" className={`${areaClass} min-h-32 font-mono text-xs`} value={reply} onChange={(e) => { setReply(e.target.value); setProblem(null) }} />
            <div className="flex flex-wrap items-center gap-2">
              <GlyphButton type="button" size="sm" disabled={!reply.trim()} onClick={() => open(reply)} glyph="✅" label={t('import.useReply')} />
              {!hasBackend && (
                <Button type="button" variant="outline" size="sm" onClick={() => setReply(MOCK_IMPORT_REPLY)}>{t('import.sampleReply')}</Button>
              )}
            </div>
          </div>
        </section>
      )}

      {problem && <p className="text-sm text-destructive">{problem}</p>}
    </div>
  )
}
