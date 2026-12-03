import { createHash } from 'node:crypto'

/**
 * Dish photos are saved inside the workspace (so one backup holds everything), but they are megabytes that
 * almost never change. Screens therefore get the workspace with a short address in place of each photo and
 * fetch the picture itself once, like any other image; the browser then keeps it. Without this, registering
 * one guest made every tablet download every dish photo again.
 */
export const PHOTO_PATH = '/api/auth/menu-photo/'

type Entry = { id: string; archived?: boolean; values: Record<string, string> }
type Workspace = { records?: Record<string, unknown> } & Record<string, unknown>

const menuOf = (workspace: unknown): Entry[] => {
  const menu = (workspace as Workspace | undefined)?.records?.menu
  return Array.isArray(menu) ? (menu as Entry[]) : []
}
const isPhotoData = (value: unknown): value is string => typeof value === 'string' && value.startsWith('data:image/')
const isPhotoAddress = (value: unknown): value is string => typeof value === 'string' && value.startsWith(PHOTO_PATH)

const lightCopies = new WeakMap<object, unknown>()

/** The workspace as screens receive it: every saved dish photo replaced by the address it is served from. */
export function lightWorkspace<T>(workspace: T): T {
  if (!workspace || typeof workspace !== 'object') return workspace
  const kept = lightCopies.get(workspace)
  if (kept) return kept as T
  const menu = menuOf(workspace)
  let light: unknown = workspace
  if (menu.some(item => isPhotoData(item?.values?.photo))) {
    const source = workspace as unknown as Workspace
    light = {
      ...source,
      records: {
        ...source.records,
        menu: menu.map(item =>
          isPhotoData(item?.values?.photo)
            ? { ...item, values: { ...item.values, photo: `${PHOTO_PATH}${encodeURIComponent(item.id)}?h=${createHash('sha1').update(item.values.photo).digest('hex').slice(0, 12)}` } }
            : item
        ),
      },
    }
  }
  lightCopies.set(workspace, light)
  return light as T
}

/**
 * A screen saved a dish it had received with an address instead of its photo: put the saved photo back.
 * A newly picked photo arrives as picture data and is kept as it is.
 */
export function restorePhotos<T>(stored: unknown, next: T): T {
  const menu = menuOf(next)
  if (!menu.some(item => isPhotoAddress(item?.values?.photo))) return next
  const saved = new Map(menuOf(stored).map(item => [item.id, item.values?.photo]))
  const source = next as unknown as Workspace
  return {
    ...source,
    records: {
      ...source.records,
      menu: menu.map(item => {
        if (!isPhotoAddress(item?.values?.photo)) return item
        const from = decodeURIComponent(item.values.photo.slice(PHOTO_PATH.length).split('?')[0])
        const photo = saved.get(from)
        return { ...item, values: { ...item.values, photo: isPhotoData(photo) ? photo : '' } }
      }),
    },
  } as unknown as T
}

/** One dish's saved photo as a file, or null. Only real picture types are ever served. */
export function photoFile(workspace: unknown, id: string): { type: string; bytes: Buffer } | null {
  const photo = menuOf(workspace).find(item => item.id === id)?.values?.photo
  const match = isPhotoData(photo) ? /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(photo) : null
  return match ? { type: match[1], bytes: Buffer.from(match[2], 'base64') } : null
}
