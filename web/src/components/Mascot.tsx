import { cn } from '@/lib/utils'

/**
 * The civetta: an owl-person tasting from a wooden spoon, notepad in hand.
 *
 * Three sizes of file. The still `cibetti-sm.png` (256px, ~55KB) is for the
 * avatars that shouldn't move, like the sign-in wall. `footer` plays
 * `cibetti-footer.gif`, an 80px cut of the animation (~125KB) made for the
 * footer icon on every page, as georgie and linkulino animate theirs; a
 * visitor who asks for less motion gets the still there instead. `large` (the
 * hover lightbox and the loading avatar) plays `cibetti.gif`, the 320px
 * animation the READMEs also show. All have a transparent background, and the
 * figure keeps its own light fill and outline, so it reads on light and dark
 * themes alike. Sizing comes from `className` (a width); the image is square.
 * See docs/updating-the-mascot.md.
 */
export function Mascot({ className, large = false, footer = false }: { className?: string; large?: boolean; footer?: boolean }) {
  const img = (
    <img
      src={large ? '/cibetti.gif' : footer ? '/cibetti-footer.gif' : '/cibetti-sm.png'}
      alt=""
      aria-hidden
      draggable={false}
      className={cn('inline-block aspect-square select-none', className)}
    />
  )
  if (!footer) return img
  return (
    <picture>
      <source srcSet="/cibetti-sm.png" media="(prefers-reduced-motion: reduce)" />
      {img}
    </picture>
  )
}
