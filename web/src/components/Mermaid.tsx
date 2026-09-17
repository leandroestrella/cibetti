import { useEffect, useState } from 'react'

/**
 * Renders a mermaid diagram from its source. `mermaid` is heavy, so it's
 * imported only when a diagram is actually on screen (the About page's
 * architecture chart), never in the main bundle. Renders nothing until the SVG
 * is ready, and nothing at all if the chart doesn't parse.
 */
export function Mermaid({ chart }: { chart: string }) {
  const [svg, setSvg] = useState('')

  useEffect(() => {
    let cancelled = false
    // The README hard-codes a dark theme for GitHub; the app is light.
    const source = chart.replace(/%%\{[\s\S]*?\}%%/g, '').trim()

    import('mermaid')
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict' })
        const { svg } = await mermaid.render(`mermaid-${Math.random().toString(36).slice(2)}`, source)
        if (!cancelled) setSvg(svg)
      })
      .catch(() => {
        // A blank diagram beats a crashed page.
      })

    return () => {
      cancelled = true
    }
  }, [chart])

  if (!svg) return null
  return (
    <div
      className="my-6 flex justify-center overflow-x-auto"
      // mermaid's own output, for a chart from our bundled README, rendered with
      // securityLevel 'strict': no user input reaches it.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
