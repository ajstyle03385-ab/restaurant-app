import { useEffect, useRef, useState } from 'react'
import { FileText, Image as ImageIcon, Trash2, Upload } from 'lucide-react'
import { KINDS, answer, base, fileProblem, fileUrl, sizeText, uploadDocument, type DocumentKind, type EmployeeDocument, type QueuedDocument } from './documents'
import './EmployeeDocuments.css'

const MAX_QUEUED = 10

/**
 * Files picked while an employee is being added or edited. Nothing is sent from here: the form uploads them
 * once the employee is saved, because a new employee has no record to attach a file to yet.
 */
export function DocumentQueue({ queued, onChange, disabled }: { queued: QueuedDocument[]; onChange: (next: QueuedDocument[]) => void; disabled?: boolean }) {
  const [kind, setKind] = useState<DocumentKind>('id-card')
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')

  function add(input: HTMLInputElement) {
    const files = [...(input.files || [])]
    input.value = ''
    setError('')
    const next = [...queued]
    for (const file of files) {
      const problem = next.length >= MAX_QUEUED ? `Add up to ${MAX_QUEUED} files here; more can be added from the profile afterwards.` : fileProblem(file)
      if (problem) {
        setError(files.length > 1 ? `${file.name}: ${problem}` : problem)
        break
      }
      const label = KINDS.find(option => option.id === kind)!.label
      // Several files of one kind picked together are told apart by their number.
      const name = title.trim() || label
      next.push({ key: crypto.randomUUID(), kind, title: files.length > 1 ? `${name} ${files.indexOf(file) + 1}` : name, file })
    }
    onChange(next)
    setTitle('')
  }

  return (
    <fieldset className="hr-section hr-documents-queue">
      <legend>Documents</legend>
      <p className="store-muted">ID card copy, contract, photo, education papers, certificates, NOC. Photos or PDF, up to 8 MB each. They are saved with the employee.</p>
      {queued.length > 0 && (
        <ul className="hr-documents-list">
          {queued.map(item => (
            <li key={item.key}>
              <span className="hr-document-open">{item.file.type.startsWith('image/') ? <ImageIcon size={22} /> : <FileText size={22} />}</span>
              <div className="hr-document-text">
                <strong>{item.title}</strong>
                <small>
                  {KINDS.find(option => option.id === item.kind)!.label} · {item.file.name} · {sizeText(item.file.size)}
                </small>
              </div>
              <button type="button" className="icon-btn" aria-label={'Remove ' + item.title} title="Remove" disabled={disabled} onClick={() => onChange(queued.filter(other => other.key !== item.key))}>
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="hr-documents-add">
        <label>
          <span>Kind</span>
          <select value={kind} disabled={disabled} onChange={event => setKind(event.target.value as DocumentKind)}>
            {KINDS.map(option => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Name (optional)</span>
          <input maxLength={70} value={title} disabled={disabled} onChange={event => setTitle(event.target.value)} placeholder="e.g. CNIC front" />
        </label>
        <label className="hr-documents-file">
          <span>{queued.length ? 'Add another file' : 'Choose the file'}</span>
          <input type="file" multiple disabled={disabled} accept="image/jpeg,image/png,image/webp,application/pdf" onChange={event => add(event.target)} />
        </label>
      </div>
      {error && (
        <p className="store-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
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
    const problem = next ? fileProblem(next) : ''
    if (problem) {
      setError(problem)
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
    setBusy(true)
    setError('')
    try {
      const document = await uploadDocument(employeeId, kind, title, file)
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
