import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { HrError, canUseHr, getEmployees, type Actor } from './hr-service.js'

/**
 * Documents kept with an employee's record: ID card copy, contract, photo, certificates…
 * The files themselves are stored on disk in the branch's own folder (see hr.ts); this table holds what each
 * file is. Like the rest of HR, documents are for the owner and managers only.
 */
export const DOCUMENT_KINDS = ['id-card', 'contract', 'photo', 'education', 'certificate', 'noc', 'medical', 'other'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
export type EmployeeDocument = {
  id: string
  employeeId: string
  kind: DocumentKind
  title: string
  /** Name of the stored file: the document id plus the extension worked out from the file's content. */
  fileName: string
  mime: string
  size: number
  uploadedAt: string
  uploadedBy: string
}

const MAX_PER_EMPLOYEE = 30

export function migrateDocuments(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hr_documents (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      uploaded_at TEXT NOT NULL,
      uploaded_by TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS hr_documents_employee ON hr_documents (employee_id);
  `)
}

type Row = Record<string, unknown>
const toDocument = (row: Row): EmployeeDocument => ({
  id: String(row.id),
  employeeId: String(row.employee_id),
  kind: String(row.kind) as DocumentKind,
  title: String(row.title),
  fileName: String(row.file_name),
  mime: String(row.mime),
  size: Number(row.size),
  uploadedAt: String(row.uploaded_at),
  uploadedBy: String(row.uploaded_by),
})

/**
 * What a file really is, from its first bytes. The name and type the browser sends are never trusted:
 * only photos and PDFs are accepted, so nothing that could run is ever stored or served back.
 */
export function sniffDocument(buffer: Buffer): { mime: string; ext: string } | null {
  if (buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' }
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' }
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' }
  return null
}

const inputSchema = z.object({
  employeeId: z.string().min(1).max(80),
  kind: z.enum(DOCUMENT_KINDS, { message: 'Choose what kind of document this is.' }),
  title: z.string().trim().min(1, 'Give the document a name.').max(80),
})

/** Records an uploaded file against an employee. The caller then writes the file as `fileName`. */
export function addDocument(db: DatabaseSync, actor: Actor, input: unknown, file: { mime: string; ext: string; size: number }): EmployeeDocument {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const parsed = inputSchema.safeParse(input)
  if (!parsed.success) throw new HrError(400, parsed.error.issues[0]?.message || 'Check the document details.')
  const data = parsed.data
  if (!getEmployees(db).some(employee => employee.id === data.employeeId)) throw new HrError(404, 'Employee not found.')
  const count = Number((db.prepare('SELECT COUNT(*) AS n FROM hr_documents WHERE employee_id = ?').get(data.employeeId) as { n: number }).n)
  if (count >= MAX_PER_EMPLOYEE) throw new HrError(409, `An employee can have at most ${MAX_PER_EMPLOYEE} documents. Delete one first.`)
  const id = randomUUID()
  db.prepare(
    'INSERT INTO hr_documents (id, employee_id, kind, title, file_name, mime, size, uploaded_at, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, data.employeeId, data.kind, data.title, `${id}.${file.ext}`, file.mime, file.size, new Date().toISOString(), actor.name)
  return getDocument(db, id)!
}

export function listDocuments(db: DatabaseSync, employeeId: string): EmployeeDocument[] {
  return (db.prepare('SELECT * FROM hr_documents WHERE employee_id = ? ORDER BY uploaded_at DESC').all(employeeId) as Row[]).map(toDocument)
}

/** How many documents each employee has, for the badge in the employee list. */
export function documentCounts(db: DatabaseSync): Record<string, number> {
  const rows = db.prepare('SELECT employee_id, COUNT(*) AS n FROM hr_documents GROUP BY employee_id').all() as { employee_id: string; n: number }[]
  return Object.fromEntries(rows.map(row => [row.employee_id, Number(row.n)]))
}

export function getDocument(db: DatabaseSync, id: string): EmployeeDocument | undefined {
  const row = db.prepare('SELECT * FROM hr_documents WHERE id = ?').get(id) as Row | undefined
  return row ? toDocument(row) : undefined
}

/** Removes the record and returns it, so the caller can delete the file. */
export function removeDocument(db: DatabaseSync, actor: Actor, id: string): EmployeeDocument {
  if (!canUseHr(actor)) throw new HrError(403, 'Owner or manager access required.')
  const document = getDocument(db, id)
  if (!document) throw new HrError(404, 'Document not found.')
  db.prepare('DELETE FROM hr_documents WHERE id = ?').run(id)
  return document
}
