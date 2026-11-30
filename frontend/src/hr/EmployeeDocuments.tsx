import { useEffect, useRef, useState } from 'react'
import { FileText, Image as ImageIcon, Trash2, Upload } from 'lucide-react'
import './EmployeeDocuments.css'

type DocumentKind = 'id-card' | 'contract' | 'photo' | 'certificate' | 'medical' | 'other'
type EmployeeDocument = { id: string; employeeId: string; kind: DocumentKind; title: string; fileName: string; mime: string; size: number; uploadedAt: string; uploadedBy: string }

const KINDS: { id: DocumentKind; label: string }[] = [
  { id: 'id-card', label: 'ID card (CNIC)' },
  { id: 'contract', label: 'Contract / appointment letter' },
  { id: 'photo', label: 'Photo' },
  { id: 'certificate', label: 'Certificate' },
  { id: 'medical', label: 'Medical' },
  { id: 'other', label: 'Other' },
]
const MAX_BYTES = 8 * 1024 * 1024
const base = '/api/auth/hr/employee-documents'
const fileUrl = (id: string) => `${base}/${encodeURIComponent(id)}/file`
const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB')

async function answer(response: Response) {
  const data = await response.json().catch(() => ({ error: 'Server unavailable. Check your connection.' }))
  if (!response.ok) throw new Error(data.error || 'Unable to reach the HR server.')
  return data
}

/**
 * Papers kept with an employee's record: ID card copy, contract, photo, certificates. Photos and PDFs,
 * up to 8 MB each. Owner and managers only (the server checks). On a phone, "Choose file" offers the camera.
 */
export default function EmployeeDocuments({ employeeId }: { employeeId: string }) {
  const [documents, setDocuments] = useState<EmployeeDocument[] | null>(null)
  const [kind, setKind] = useState<DocumentKind>('id-card')
  const [title, setTitle] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState('')
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    fetch(`${base}?employeeId=${encodeURIComponent(employeeId)}`, { credentials: 'same-origin', cache: 'no-store' })
      .then(answer)
      .then(data => {
        if (alive) setDocuments(data.documents)
      })
      .catch(problem => {
        if (alive) {
          setDocuments([])
          setError(problem instanceof Error ? problem.message : 'Documents could not be loaded.')
        }
      })
    return () => {
      alive = false
    }
  }, [employeeId])

  function choose(next: File | null) {
    setError('')
    if (next && next.size > MAX_BYTES) {
      setError(`That file is ${sizeText(next.size)}. The limit is 8 MB: take a smaller photo or scan.`)
      next = null
    }
    if (next && !/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(next.type)) {
      setError('Only photos (JPG, PNG, WebP) and PDF files can be uploaded.')
      next = null
    }
    setFile(next)
    if (!next && picker.current) picker.current.value = ''
  }

  async function upload(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!file) {
      setError('Choose a file first.')
      return
    }
    const name = title.trim() || KINDS.find(option => option.id === kind)!.label
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`${base}/${encodeURIComponent(employeeId)}?kind=${kind}&title=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
        credentials: 'same-origin',
      })
      const { document } = await answer(response)
      setDocuments(current => [document, ...(current || [])])
      setTitle('')
      setFile(null)
      if (picker.current) picker.current.value = ''
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The document could not be uploaded.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    setError('')
    try {
      await answer(await fetch(`${base}/${encodeURIComponent(id)}/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' }))
      setDocuments(current => (current || []).filter(item => item.id !== id))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The document could not be deleted.')
    } finally {
      setBusy(false)
      setConfirming('')
    }
  }

  return (
    <section className="hr-documents">
      <h3>Documents</h3>
      {documents === null ? (
        <p className="hr-documents-empty">Loading documents…</p>
      ) : documents.length === 0 ? (
        <p className="hr-documents-empty">No documents yet. Add the ID card copy, contract or a photo below.</p>
      ) : (
        <ul className="hr-documents-list">
          {documents.map(item => (
            <li key={item.id}>
              <a href={fileUrl(item.id)} target="_blank" rel="noreferrer" className="hr-document-open" aria-label={'Open ' + item.title}>
                {item.mime.startsWith('image/') ? <img src={fileUrl(item.id)} alt="" loading="lazy" /> : <FileText size={24} />}
              </a>
              <div className="hr-document-text">
                <a href={fileUrl(item.id)} target="_blank" rel="noreferrer">
                  {item.title}
                </a>
                <small>
                  {KINDS.find(option => option.id === item.kind)?.label || 'Other'} · {sizeText(item.size)} · {new Date(item.uploadedAt).toLocaleDateString('en-GB')} · {item.uploadedBy}
                </small>
              </div>
              {confirming === item.id ? (
                <span className="hr-document-confirm">
                  <button type="button" className="store-btn ghost small" disabled={busy} onClick={() => setConfirming('')}>
                    Keep
                  </button>
                  <button type="button" className="store-btn danger small" disabled={busy} onClick={() => void remove(item.id)}>
                    Delete
                  </button>
                </span>
              ) : (
                <button type="button" className="icon-btn" aria-label={'Delete ' + item.title} title="Delete" onClick={() => setConfirming(item.id)}>
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form className="hr-documents-add" onSubmit={upload}>
        <label>
          <span>Kind</span>
          <select value={kind} onChange={event => setKind(event.target.value as DocumentKind)}>
            {KINDS.map(option => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Name (optional)</span>
          <input maxLength={80} value={title} onChange={event => setTitle(event.target.value)} placeholder="e.g. CNIC front" />
        </label>
        <label className="hr-documents-file">
          <span>Photo or PDF, up to 8 MB</span>
          <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={event => choose(event.target.files?.[0] || null)} />
        </label>
        <button className="store-btn" disabled={busy || !file}>
          {file?.type.startsWith('image/') ? <ImageIcon size={15} /> : <Upload size={15} />} {busy ? 'Uploading…' : 'Upload document'}
        </button>
      </form>
      {error && (
        <p className="store-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
