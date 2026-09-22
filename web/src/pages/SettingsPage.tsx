import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TermDraft } from '@/api/client'
import type { ListKey } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { FieldLabel } from '@/components/FieldHint'
import { SignInWall } from '@/components/SignInWall'
import { Button } from '@/components/ui/button'
import { GlyphButton } from '@/components/GlyphButton'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useLang } from '@/hooks/useLang'
import { useWriteAction } from '@/hooks/useWriteAction'
import { LANGUAGES } from '@/i18n'
import { useKitchen } from '@/kitchen/KitchenProvider'
import type { LangCode } from '@/lib/parse'
import { TermEditor } from '@/settings/TermEditor'
import { cn } from '@/lib/utils'

const selectClass = 'border-input bg-background h-9 w-full max-w-64 rounded-md border px-3 text-sm'

/** The vocabularies, in the order they matter when you're filling the sheet in. */
const LISTS: ListKey[] = ['categories', 'courses', 'cuisines', 'tags', 'slots', 'locations']

/** A blank term for `list`, ready for the editor. */
const blankTerm = (list: ListKey): TermDraft =>
  ({ list, name: '', names: { en: '', it: '', es: '' }, aisle: '', aisleOrder: null, courseCode: '' })

/**
 * Settings: the two things about cibetti that belong to the household rather
 * than to any one recipe.
 *
 * The language here is the account's, saved on the `Users` tab, so the app
 * opens in it on every device someone signs in on — unlike the flag in the
 * header, which only changes the language on the device in front of you.
 *
 * The lists are the vocabularies every picker in the app reads: courses,
 * cuisines, tags, categories, meal slots and pantry locations. They used to be
 * reachable only by opening the spreadsheet, which meant a recipe couldn't be
 * filed under a cuisine nobody had typed into a cell yet.
 */
export function SettingsPage() {
  const { t } = useTranslation()
  const lang = useLang()
  const { authorized, language, setLanguage } = useAuth()
  const { lists } = useKitchen()
  const { run, busy, error } = useWriteAction()
  const [list, setList] = useState<ListKey>('cuisines')
  const [editing, setEditing] = useState<{ draft: TermDraft; isNew: boolean } | null>(null)

  if (!authorized) return <SignInWall />

  /** The chosen list as rows: the stored name, its translation, and what it's paired with. */
  const rows = list === 'cuisines'
    ? lists.cuisines.map((name) => ({ name, shown: name, aside: '' }))
    : lists[list].map((term) => ({
      name: term.name,
      shown: term.names[lang] || term.name,
      aside: list === 'categories'
        ? lists.categoryToAisle[term.name] ?? ''
        : list === 'courses' ? lists.courseCodes[term.name] ?? '' : '',
    }))

  const edit = (name: string) => {
    const term = list === 'cuisines' ? undefined : lists[list].find((x) => x.name === name)
    setEditing({
      isNew: false,
      draft: {
        list,
        name,
        names: term?.names ?? { en: name, it: '', es: '' },
        aisle: lists.categoryToAisle[name] ?? '',
        aisleOrder: lists.aisleOrder[lists.categoryToAisle[name]] ?? null,
        courseCode: lists.courseCodes[name] ?? '',
      },
    })
  }

  return (
    <>
      {editing && <TermEditor initial={editing.draft} isNew={editing.isNew} onClose={() => setEditing(null)} />}

      <h2 className="mb-4 text-lg font-medium lowercase">{t('settings.title')}</h2>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-base lowercase">{t('settings.language')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <FieldLabel htmlFor="settings-language" hint={t('settings.hint_language')}>{t('settings.languageField')}</FieldLabel>
          <select
            id="settings-language"
            className={selectClass}
            value={language}
            disabled={busy}
            onChange={(e) => void run(() => setLanguage(e.target.value as LangCode | ''))}
          >
            <option value="">{t('settings.languageDevice')}</option>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.flag} {l.label}</option>)}
          </select>
          <p className="text-muted-foreground text-sm">{t('settings.languageBody')}</p>
          {error && <p className="text-destructive text-sm">{error}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base lowercase">{t('settings.lists')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-muted-foreground text-sm">{t('settings.listsBody')}</p>
          {/* The add button sits with the picker, not in the header's action
              slot: what it adds depends on which list is chosen right here. */}
          <div className="flex flex-wrap items-center gap-2">
            {LISTS.map((key) => (
              <Button
                key={key}
                size="sm"
                variant={key === list ? 'secondary' : 'ghost'}
                onClick={() => setList(key)}
              >
                {t(`settings.list_${key}`)}
              </Button>
            ))}
            <span className="ml-auto">
              <GlyphButton size="sm" onClick={() => setEditing({ draft: blankTerm(list), isNew: true })} glyph="➕" label={t('settings.add')} />
            </span>
          </div>

          <p className="text-muted-foreground text-sm">{t('settings.count', { count: rows.length })}</p>
          <ul className="divide-y rounded-lg border">
            {rows.map((row) => (
              <li key={row.name}>
                <button
                  type="button"
                  onClick={() => edit(row.name)}
                  className="hover:bg-muted/50 flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm"
                >
                  <span className="flex-1">
                    {row.shown}
                    {row.shown !== row.name && <span className="text-muted-foreground ml-2 text-xs">{row.name}</span>}
                  </span>
                  <span className={cn('text-muted-foreground text-xs', list === 'courses' && 'font-mono normal-case')}>{row.aside}</span>
                </button>
              </li>
            ))}
            {rows.length === 0 && <li className="text-muted-foreground px-3 py-2 text-sm">{t('common.empty')}</li>}
          </ul>
          <p className="text-muted-foreground text-xs">{t('settings.renameNote')}</p>
        </CardContent>
      </Card>
    </>
  )
}
