import { useTranslation } from 'react-i18next'
import { Mascot } from '@/components/Mascot'

/**
 * What cibetti is, for anyone who followed the owl in the footer.
 *
 * Deliberately dependency-free for now. linkulino and georgie both render their
 * README here with react-markdown + remark-gfm + rehype-raw, reading the same
 * `README.md?raw` the repo publishes; phase 6 does the same for cibetti once
 * the READMEs describe something that exists.
 */
export function AboutPage() {
  const { t } = useTranslation()

  return (
    <article className="space-y-6">
      <header className="flex flex-col items-center gap-3 text-center">
        <Mascot className="text-6xl" />
        <h1 className="text-2xl font-medium lowercase">{t('app.name')}</h1>
        <p className="text-muted-foreground lowercase">{t('app.tagline')}</p>
      </header>

      <p className="text-sm leading-relaxed">{t('about.what')}</p>
      <p className="text-sm leading-relaxed text-muted-foreground">{t('about.name')}</p>

      <p className="text-sm">
        <a
          href="https://github.com/leandroestrella/cibetti"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          {t('nav.repo')}
        </a>
      </p>
    </article>
  )
}
