/** What the employee-documents screens share: the kinds of paper, the checks on a chosen file and the upload itself. */
export type DocumentKind = 'id-card' | 'contract' | 'photo' | 'education' | 'certificate' | 'noc' | 'medical' | 'other'
export type EmployeeDocument = { id: string; employeeId: string; kind: DocumentKind; title: string; fileName: string; mime: string; size: number; uploadedAt: string; uploadedBy: string }

export const KINDS: { id: DocumentKind; label: string }[] = [
  { id: 'id-card', label: 'ID card (CNIC)' },
  { id: 'contract', label: 'Contract / appointment letter' },
  { id: 'photo', label: 'Photo' },
  { id: 'education', label: 'Education (degree, marksheet)' },
  { id: 'certificate', label: 'Certificate (course, experience)' },
  { id: 'noc', label: 'NOC' },
  { id: 'medical', label: 'Medical' },
  { id: 'other', label: 'Other' },
]
const MAX_BYTES = 8 * 1024 * 1024
export const base = '/api/auth/hr/employee-documents'
export const fileUrl = (id: string) => `${base}/${encodeURIComponent(id)}/file`
export const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB')

export async function answer(response: Response) {
  const data = await response.json().catch(() => ({ error: 'Server unavailable. Check your connection.' }))
  if (!response.ok) throw new Error(data.error || 'Unable to reach the HR server.')
  return data
}

/** Why a chosen file can not be uploaded, or '' when it can. */
export function fileProblem(file: File) {
  if (file.size > MAX_BYTES) return `That file is ${sizeText(file.size)}. The limit is 8 MB: take a smaller photo or scan.`
  if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type)) return 'Only photos (JPG, PNG, WebP) and PDF files can be uploaded.'
  return ''
}

/** Sends one file to an employee's record and returns what the server stored. */
export async function uploadDocument(employeeId: string, kind: DocumentKind, title: string, file: File): Promise<EmployeeDocument> {
  const name = title.trim() || KINDS.find(option => option.id === kind)!.label
  const response = await fetch(`${base}/${encodeURIComponent(employeeId)}?kind=${kind}&title=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type },
    body: file,
    credentials: 'same-origin',
  })
  return (await answer(response)).document
}

export type QueuedDocument = { key: string; kind: DocumentKind; title: string; file: File }
