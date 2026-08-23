import { useTranslation } from 'react-i18next'
import { formatQuantity, formatQuantityWithName } from '@/lib/format'
import type { LangCode } from '@/lib/parse'
import type { Quantity } from '@/lib/units'

/** A quantity on its own: "300 g", "≈ 1.5", "q.b.". */
export function QuantityText({ qty, className }: { qty: Quantity | null; className?: string }) {
  const { i18n } = useTranslation()
  const lang = (i18n.resolvedLanguage ?? 'en') as LangCode
  return <span className={className}>{formatQuantity(qty, lang)}</span>
}

/** A quantity with what it is: "300 g pasta", "2 carote", "sale q.b.". */
export function QuantityWithName({
  qty, name, className,
}: { qty: Quantity | null; name: string; className?: string }) {
  const { i18n } = useTranslation()
  const lang = (i18n.resolvedLanguage ?? 'en') as LangCode
  return <span className={className}>{formatQuantityWithName(qty, name, lang)}</span>
}
