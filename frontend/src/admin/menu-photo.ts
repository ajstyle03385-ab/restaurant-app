const acceptedTypes = ['image/jpeg', 'image/png', 'image/webp']
export function validatePhotoFile(file: Pick<File, 'type' | 'size'>): string | null {
  if (!acceptedTypes.includes(file.type)) return 'Choose a JPG, PNG or WebP photo.'
  if (file.size === 0 || file.size > 5 * 1024 * 1024) return 'Choose a photo smaller than 5 MB.'
  return null
}
export function photoDimensions(width: number, height: number) {
  if (width < 1 || height < 1 || width * height > 25000000) throw new Error('Photo dimensions are too large. Choose an image under 25 megapixels.')
  const scale = Math.min(1, 640 / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
export async function prepareMenuPhoto(file: File): Promise<string> {
  const error = validatePhotoFile(file)
  if (error) throw new Error(error)
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    try { await image.decode() } catch { throw new Error('This photo could not be opened. Please choose a different file.') }
    const dimensions = photoDimensions(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = dimensions.width; canvas.height = dimensions.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Photo upload is not supported in this browser.')
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', 0.8)
    if (data.length > 400000) throw new Error('This photo is too detailed for local storage. Choose a smaller photo.')
    return data
  } finally { URL.revokeObjectURL(url) }
}
