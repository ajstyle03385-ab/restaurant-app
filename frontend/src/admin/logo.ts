/** Longest side of a stored logo, in pixels: sharp in the top bar and on a bill, small enough to sync. */
const LOGO_SIDE = 320
/** The settings accept 400,000 characters; stay under it with room to spare. */
const LOGO_MAX_CHARS = 380_000

export function logoDimensions(width: number, height: number) {
  if (width < 1 || height < 1) throw new Error('This image could not be opened. Choose a PNG or JPG logo.')
  const scale = Math.min(1, LOGO_SIDE / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Turns a picked image into a small data URL for the settings: shrunk so the longest side is 320px,
 * kept as PNG (logos are often transparent), or as JPG on white when the PNG would be too heavy.
 */
export async function prepareLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('That file is not an image. Choose a PNG or JPG logo.')
  if (file.size === 0 || file.size > 10 * 1024 * 1024) throw new Error('Choose an image smaller than 10 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    try {
      await image.decode()
    } catch {
      throw new Error('This image could not be opened. Choose a PNG or JPG logo.')
    }
    const { width, height } = logoDimensions(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser can not prepare the logo.')
    context.drawImage(image, 0, 0, width, height)
    let data = canvas.toDataURL('image/png')
    if (data.length > LOGO_MAX_CHARS) {
      // JPG has no transparency: put the logo on white before saving it that way.
      context.globalCompositeOperation = 'destination-over'
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
      data = canvas.toDataURL('image/jpeg', 0.85)
    }
    if (data.length > LOGO_MAX_CHARS) throw new Error('This image is too detailed for a logo. Choose a simpler one.')
    return data
  } finally {
    URL.revokeObjectURL(url)
  }
}
