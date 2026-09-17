import { useState } from 'react'

/**
 * The recipe's photo from its image link. A link that doesn't load (moved,
 * private, not an image) hides itself instead of showing a broken icon.
 */
export function RecipeImage({ src, className }: { src: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const url = src.trim()
  if (!url || failed === url) return null
  return <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" className={className} onError={() => setFailed(url)} />
}
