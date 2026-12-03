import { useState } from 'react'

/**
 * One page of a long list. The list itself can be thousands of rows; only `size` of them are drawn, so a busy
 * month never slows the screen down. The page goes back to the first whenever `resetKey` changes
 * (a new search or other dates).
 */
export function usePage<T>(rows: T[], size = 25, resetKey = '') {
  const [state, setState] = useState({ page: 0, key: resetKey })
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const page = state.key === resetKey ? Math.min(state.page, pages - 1) : 0
  return {
    rows: rows.slice(page * size, page * size + size),
    page,
    pages,
    total: rows.length,
    first: rows.length ? page * size + 1 : 0,
    last: Math.min(rows.length, page * size + size),
    go: (next: number) => setState({ page: Math.max(0, Math.min(pages - 1, next)), key: resetKey }),
  }
}
