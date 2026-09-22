import { useRef, useState, type ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * The "?" beside a field: one line saying what goes in it.
 *
 * Hover alone would be a desktop-only answer — a finger never hovers, and the
 * focus a tap leaves behind is deliberately ignored by the tooltip — so the
 * hint is a button that opens it as well. `wasOpen` is read before the tooltip
 * closes itself on pointer-down, so a second tap closes what the first one
 * opened; a keyboard press (`detail === 0`) is left alone, since focus has
 * already opened it.
 *
 * The text is also the button's own name, so a screen reader hears the hint
 * whether or not the tooltip is showing. It sits next to the label rather than
 * inside it, so it stays out of the field's name.
 */
export function FieldHint({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const wasOpen = useRef(false)
  const button = useRef<HTMLButtonElement>(null)

  // A dialog hands the focus to its first element as it opens, and that is
  // often a hint: only a pointer over the button or a keyboard focus opens
  // the tooltip, so no form greets you with one nobody asked for.
  const asked = (next: boolean) => {
    if (next && !button.current?.matches(':hover, :focus-visible')) return
    setOpen(next)
  }

  return (
    <Tooltip open={open} onOpenChange={asked}>
      <TooltipTrigger asChild>
        <button
          ref={button}
          type="button"
          aria-label={text}
          className="text-muted-foreground border-muted-foreground/40 hover:text-foreground focus-visible:ring-ring/50 flex size-4 shrink-0 cursor-help items-center justify-center rounded-full border text-[10px] leading-none font-normal focus-visible:ring-[3px] focus-visible:outline-none"
          onPointerDown={() => { wasOpen.current = open }}
          onClick={(e) => { if (e.detail !== 0) setOpen(!wasOpen.current) }}
        >
          ?
        </button>
      </TooltipTrigger>
      {/* Written in lowercase already; normal-case keeps a code in it (PRI) as written. */}
      <TooltipContent className="normal-case">{text}</TooltipContent>
    </Tooltip>
  )
}

/** A field's label with its hint beside it. */
export function FieldLabel({
  htmlFor, hint, children,
}: { htmlFor?: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={htmlFor}>{children}</Label>
      <FieldHint text={hint} />
    </div>
  )
}
