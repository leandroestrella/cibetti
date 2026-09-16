import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import { Mermaid } from '@/components/Mermaid'
import type { LanguageCode } from '@/i18n'
import { readmeForApp, readmeHref, readmeImageSrc } from '@/about/readme'
// The repo-root READMEs are the page: what GitHub shows and what the app shows
// can't disagree. They live above web/, which vite.config allows the dev server
// to read. This page is its own lazy chunk, so nothing else pays for the
// markdown stack.
import readmeEn from '../../../README.md?raw'
import readmeIt from '../../../README.it.md?raw'
import readmeEs from '../../../README.es.md?raw'

const README_BY_LANGUAGE: Record<LanguageCode, string> = { en: readmeEn, it: readmeIt, es: readmeEs }

/**
 * Element styles for the README, by hand against the app's tokens (there's no
 * typography plugin under Tailwind v4).
 */
const components: Components = {
  h1: ({ children }) => <h1 className="mt-8 mb-3 text-3xl font-semibold lowercase tracking-tight first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-10 mb-3 border-b pb-1.5 text-xl font-semibold lowercase tracking-tight">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-6 mb-2 text-lg font-semibold lowercase">{children}</h3>,
  p: ({ children }) => <p className="my-4 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-4 list-disc space-y-1.5 pl-6">{children}</ul>,
  ol: ({ children }) => <ol className="my-4 list-decimal space-y-1.5 pl-6">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-4 border-l-2 border-primary/40 pl-4 text-muted-foreground italic">{children}</blockquote>,
  a: ({ href, children }) => {
    const link = readmeHref(href)
    if (!link) return <span className="font-medium">{children}</span>
    return link.external
      ? <a href={link.href} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">{children}</a>
      : <a href={link.href} className="text-primary underline-offset-4 hover:underline">{children}</a>
  },
  img: ({ src, alt, width }) => (
    <img src={readmeImageSrc(typeof src === 'string' ? src : undefined)} alt={alt ?? ''} width={width} className="my-4 max-w-full" />
  ),
  code: ({ className, children }) => {
    if (className?.includes('language-mermaid')) return <Mermaid chart={String(children)} />
    return className?.includes('language-')
      ? <code className={className}>{children}</code>
      : <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>
  },
  pre: ({ children, node }) => {
    // A mermaid fence becomes a diagram in `code`, so it gets no code-block chrome.
    const child = node?.children?.[0]
    const cls = child?.type === 'element' && Array.isArray(child.properties?.className) ? (child.properties.className as string[]) : []
    if (cls.includes('language-mermaid')) return <>{children}</>
    return <pre className="my-4 overflow-x-auto rounded-lg border bg-muted p-4 text-sm leading-relaxed">{children}</pre>
  },
  table: ({ children }) => <div className="my-4 overflow-x-auto"><table className="w-full text-sm">{children}</table></div>,
  th: ({ children }) => <th className="border-b px-2 py-1 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b px-2 py-1 align-top">{children}</td>,
  hr: () => <hr className="my-8" />,
}

/** What cibetti is: the repo's README, in the reader's language. */
export function AboutPage() {
  const { i18n } = useTranslation()
  const lang = i18n.resolvedLanguage as LanguageCode
  const readme = useMemo(() => readmeForApp(README_BY_LANGUAGE[lang] ?? readmeEn), [lang])

  return (
    <article className="min-w-0 text-foreground">
      {/* rehype-raw renders the README's inline HTML (the mascot <img>). The
          source is our own bundled file, not user input. */}
      <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw]} components={components}>
        {readme}
      </Markdown>
    </article>
  )
}
