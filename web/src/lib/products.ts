/**
 * Products the household liked or didn't: which ones belong to an ingredient,
 * and what a search matches. Pure.
 */
import type { Ingredient, Product } from '@/api/types'
import { LANG_CODES } from './parse'

/** A new product's starting point, optionally already a kind of `ingredientId`. */
export function blankProduct(ingredientId: string | null = null): Product {
  return {
    id: '', name: '', brand: '', ingredientId, verdict: 'liked', shop: '', price: '', notes: '', imageUrl: '', link: '', archived: false,
  }
}

/** A product's name with its brand, as a list shows it: "Solemoro Salice Salentino · Cantine Due Palme". */
export function productLabel(p: Product): string {
  return p.brand ? `${p.name} · ${p.brand}` : p.name
}

/** The products of one ingredient that aren't archived, liked first, then by name. */
export function productsOf(ingredientId: string | null, products: Product[]): Product[] {
  if (!ingredientId) return []
  return products
    .filter((p) => !p.archived && p.ingredientId === ingredientId)
    .sort((a, b) => (a.verdict === b.verdict ? a.name.localeCompare(b.name) : a.verdict === 'liked' ? -1 : 1))
}

/** Liked and disliked products, per ingredient id, for rows that show both. */
export function productsByIngredient(products: Product[]): Map<string, { liked: Product[]; disliked: Product[] }> {
  const out = new Map<string, { liked: Product[]; disliked: Product[] }>()
  for (const p of products) {
    if (p.archived || !p.ingredientId) continue
    const entry = out.get(p.ingredientId) ?? { liked: [], disliked: [] }
    entry[p.verdict].push(p)
    out.set(p.ingredientId, entry)
  }
  for (const entry of out.values()) {
    entry.liked.sort((a, b) => a.name.localeCompare(b.name))
    entry.disliked.sort((a, b) => a.name.localeCompare(b.name))
  }
  return out
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/**
 * Whether a search matches a product: its name, brand, shop or notes, or any
 * name of the ingredient it's a kind of, so "vino" finds every wine.
 */
export function productMatchesQuery(p: Product, query: string, ingredient?: Ingredient): boolean {
  const q = fold(query.trim())
  if (!q) return true
  const words = [p.name, p.brand, p.shop, p.notes, ...(ingredient ? LANG_CODES.map((l) => ingredient.names[l]) : [])]
  return words.some((w) => w && fold(w).includes(q))
}
