import type { usePage } from './usePage'
import './DateRange.css'

export default function Pager({ view, noun = 'rows' }: { view: ReturnType<typeof usePage>; noun?: string }) {
  if (view.total <= view.last - view.first + 1 && view.page === 0) return null
  return (
    <div className="pager">
      <span>
        {view.first}–{view.last} of {view.total} {noun}
      </span>
      <div className="pager-buttons">
        <button type="button" disabled={view.page === 0} onClick={() => view.go(view.page - 1)}>
          ‹ Previous
        </button>
        <span>
          Page {view.page + 1} of {view.pages}
        </span>
        <button type="button" disabled={view.page >= view.pages - 1} onClick={() => view.go(view.page + 1)}>
          Next ›
        </button>
      </div>
    </div>
  )
}
