import { cn } from '@/lib/utils'

/**
 * The civetta, standing in for the animated mascot until the real art exists.
 *
 * linkulino and georgie both ship a gif at `web/public/<name>.gif`, sized 320px,
 * with the full-resolution original kept out of git in `wip/`. cibetti's is not
 * drawn yet, so this renders the owl as type at whatever size is asked for —
 * same position, same role, no broken image. When the gif lands, this component
 * is the only place that has to change.
 */
export function Mascot({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('inline-block leading-none select-none', className)}>
      🦉
    </span>
  )
}
