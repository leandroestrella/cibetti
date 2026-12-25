/**
 * Photos of recipes and products, kept on the app's own host by a small PHP
 * receiver (cpanel/upload-image.php) that trusts this backend through a shared
 * secret. A photo is named after the row's id, so a new one replaces the old.
 */
import { ApiError } from '@lndrstrll/pomuku-server'
import { words, type Body } from './request.ts'

export interface ImageHost { endpoint?: string; secret?: string; prefix?: string }

/**
 * Smallest believable photo, in bytes. A link that answers with an error page,
 * a placeholder or a tracking pixel is smaller than this, and storing it would
 * replace a working image with a blank one.
 */
const MIN_BYTES = 1024
/** The image host's own limit. */
const MAX_BYTES = 10 * 1024 * 1024
/** How long another site gets to answer with a picture. */
const FETCH_MS = 20_000

async function pictureOf(body: Body, request: typeof fetch): Promise<Blob> {
  // A data URL is accepted as well as bare base64: it is what a browser hands out.
  const image = words(body.image).replace(/^data:[^,]*,/, '')
  if (image) {
    try {
      return new Blob([Uint8Array.from(atob(image), (char) => char.charCodeAt(0))], { type: words(body.contentType) || 'image/jpeg' })
    } catch {
      throw new ApiError(422, 'the image must be base64')
    }
  }
  const url = words(body.url)
  if (!url) throw new ApiError(422, 'provide an image or a link to one')
  if (!/^https?:\/\//i.test(url)) throw new ApiError(422, 'the image link must start with http')
  const got = await request(url, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_MS) }).catch(() => null)
  // Sites behind bot protection show their images to a browser and refuse every
  // server. Nothing here can get past that, so the message says what works.
  if (got?.status === 401 || got?.status === 403) {
    throw new ApiError(502, `that site only shows its images to browsers (HTTP ${got.status}): save the picture to your device and use "upload a photo" instead`)
  }
  if (!got?.ok) throw new ApiError(502, `could not fetch that image (HTTP ${got?.status ?? '?'})`)
  // refused on the size it declares, before any of it is read
  if (Number(got.headers.get('content-length')) > MAX_BYTES) throw new ApiError(422, 'the image is larger than 10 MB')
  const picture = await got.blob().catch(() => null)
  if (!picture) throw new ApiError(502, 'that site stopped answering before the whole image arrived')
  if (!picture.type.startsWith('image/')) throw new ApiError(422, `that link is not an image (${picture.type || 'no type'})`)
  if (picture.size < MIN_BYTES) throw new ApiError(422, 'that image looks empty')
  return picture
}

/** Stores a photo sent as base64 or found at a link, and answers the address it's served at. */
export async function storeImage(id: string, body: Body, host: ImageHost, request: typeof fetch, now: Date): Promise<string> {
  if (!host.endpoint || !host.secret) throw new ApiError(503, 'image hosting is not configured (IMAGE_UPLOAD_URL / IMAGE_UPLOAD_SECRET)')
  // no dots, so that nothing after one is ever taken for a file's type
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new ApiError(422, `bad id for a photo: ${id}`)
  const picture = await pictureOf(body, request)
  if (picture.size > MAX_BYTES) throw new ApiError(422, 'the image is larger than 10 MB')
  // Ids are minted per sheet, so a development copy has its own PRI-RIS-002: the
  // prefix keeps the two in different files on a shared host.
  const name = `${host.prefix ?? ''}${id}`
  const form = new FormData()
  form.set('id', name)
  form.set('file', picture, name)
  const sent = await request(host.endpoint, { method: 'POST', headers: { 'X-Upload-Secret': host.secret }, body: form }).catch(() => null)
  const answer = (await sent?.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null
  if (!sent?.ok || !answer?.ok || !answer.url) throw new ApiError(502, `the image host refused it: ${answer?.error ?? `HTTP ${sent?.status ?? '?'}`}`)
  // The address stays the same when a photo is replaced; this makes browsers fetch the new one.
  return `${answer.url}${answer.url.includes('?') ? '&' : '?'}v=${now.getTime()}`
}
