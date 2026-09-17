import { useTranslation } from 'react-i18next'
import type { LangCode } from '@/lib/parse'

/** The reader's current language, as the parser and formatters expect it. */
export function useLang(): LangCode {
  const { i18n } = useTranslation()
  return (i18n.resolvedLanguage ?? 'en') as LangCode
}
