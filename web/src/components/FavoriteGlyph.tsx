/**
 * ⭐ either way, so the toggle is always the emoji: full once a favourite, and
 * greyed and faded before, lighting up under the pointer of a `group` parent.
 */
export function FavoriteGlyph({ on }: { on: boolean }) {
  return <span className={on ? '' : 'opacity-40 grayscale transition group-hover:opacity-100 group-hover:grayscale-0'}>⭐</span>
}
