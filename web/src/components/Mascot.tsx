import { cn } from '@/lib/utils'

/**
 * The civetta: an owl-person tasting from a wooden spoon, notepad in hand.
 *
 * Everything shown at avatar size uses `cibetti-sm.png`, a 256px still, so the
 * footer icon on every page stays around 55KB and doesn't animate. `large`
 * (the hover lightbox) plays `cibetti.gif`, the 320px animation the READMEs
 * also show. Both have a transparent background, and the figure keeps its own
 * light fill and outline, so it reads on light and dark themes alike. Sizing
 * comes from `className` (a width); the image is square. See
 * docs/updating-the-mascot.md.
 */
export function Mascot({ className, large = false }: { className?: string; large?: boolean }) {
  return (
    <img
      src={large ? '/cibetti.gif' : '/cibetti-sm.png'}
      alt=""
      aria-hidden
      draggable={false}
      className={cn('inline-block aspect-square select-none', className)}
    />
  )
}
