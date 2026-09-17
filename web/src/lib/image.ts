/**
 * Preparing a picked photo for upload.
 *
 * A phone camera hands over several megabytes, and the recipe page shows the
 * photo a few hundred pixels wide: sending it whole would crawl on the phone's
 * own connection and fill the host for nothing. So the browser redraws it
 * smaller and encodes a JPEG, which also means the image host only ever
 * receives one format, whatever the camera or the file happened to be.
 *
 * Anything the browser cannot decode — a HEIC picked on a desktop browser is
 * the usual case — fails here, with a message, instead of being uploaded as
 * bytes nothing can display.
 */

/** Longest edge kept, in pixels. The recipe page shows the photo full-width. */
export const MAX_IMAGE_EDGE = 1400

/** JPEG quality: the point where a food photo stops losing anything visible. */
const QUALITY = 0.85

/**
 * The size to redraw an image at, keeping its proportions. An image already
 * smaller than `maxEdge` keeps its size: upscaling would only add weight.
 */
export function scaleToFit(width: number, height: number, maxEdge = MAX_IMAGE_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (!(longest > 0)) throw new Error('that image has no size')
  const scale = Math.min(1, maxEdge / longest)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('could not read that file'))
    reader.readAsDataURL(file)
  })
}

function decode(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('could not open that image'))
    img.src = dataUrl
  })
}

/**
 * A picked file as base64 JPEG bytes, ready for `saveRecipeImage`. The photo is
 * drawn through an `<img>`, so the browser has already applied the rotation a
 * phone records in EXIF and a picture taken sideways is stored upright.
 */
export async function fileToUpload(
  file: File,
  maxEdge = MAX_IMAGE_EDGE,
): Promise<{ image: string; contentType: string }> {
  const img = await decode(await readDataUrl(file))
  const { width, height } = scaleToFit(img.naturalWidth || img.width, img.naturalHeight || img.height, maxEdge)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('this browser cannot resize images')
  ctx.drawImage(img, 0, 0, width, height)
  const image = canvas.toDataURL('image/jpeg', QUALITY).split(',')[1]
  if (!image) throw new Error('could not read that image')
  return { image, contentType: 'image/jpeg' }
}
