import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { HrError, migrateHr, saveEmployee } from './hr-service.js'
import { addDocument, documentCounts, getDocument, listDocuments, migrateDocuments, removeDocument, sniffDocument } from './hr-documents.js'

const owner = { id: 'o', name: 'Owner', role: 'owner' }
const manager = { id: 'm', name: 'Manager', role: 'manager' }
const waiter = { id: 'w', name: 'Ali', role: 'waiter' }
const jpg = { mime: 'image/jpeg', ext: 'jpg', size: 1200 }

function setup() {
  const db = new DatabaseSync(':memory:')
  migrateHr(db)
  migrateDocuments(db)
  const employee = saveEmployee(db, owner, undefined, { name: 'Sara Khan', pin: '101', joinDate: '2026-01-01', salaryType: 'monthly', salary: 40000 })
  return { db, employee }
}

test('only photos and PDFs are accepted, judged by the file content', () => {
  assert.deepEqual(sniffDocument(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), { mime: 'image/jpeg', ext: 'jpg' })
  assert.deepEqual(sniffDocument(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), { mime: 'image/png', ext: 'png' })
  assert.deepEqual(sniffDocument(Buffer.from('%PDF-1.7 some content')), { mime: 'application/pdf', ext: 'pdf' })
  assert.equal(sniffDocument(Buffer.from('<html><script>alert(1)</script></html>')), null)
  assert.equal(sniffDocument(Buffer.from('MZ executable file bytes')), null)
  assert.equal(sniffDocument(Buffer.from('tiny')), null)
})

test('owner or manager adds, lists and deletes documents of an employee', () => {
  const { db, employee } = setup()
  assert.throws(() => addDocument(db, waiter, { employeeId: employee.id, kind: 'id-card', title: 'CNIC front' }, jpg), (e: HrError) => e.status === 403)
  assert.throws(() => addDocument(db, owner, { employeeId: 'nobody', kind: 'id-card', title: 'CNIC front' }, jpg), (e: HrError) => e.status === 404)
  assert.throws(() => addDocument(db, owner, { employeeId: employee.id, kind: 'passport', title: 'x' }, jpg), (e: HrError) => e.status === 400)
  assert.throws(() => addDocument(db, owner, { employeeId: employee.id, kind: 'id-card', title: '  ' }, jpg), (e: HrError) => e.status === 400)

  const front = addDocument(db, manager, { employeeId: employee.id, kind: 'id-card', title: ' CNIC front ' }, jpg)
  assert.deepEqual(
    { kind: front.kind, title: front.title, mime: front.mime, size: front.size, by: front.uploadedBy, file: front.fileName },
    { kind: 'id-card', title: 'CNIC front', mime: 'image/jpeg', size: 1200, by: 'Manager', file: front.id + '.jpg' }
  )
  addDocument(db, owner, { employeeId: employee.id, kind: 'contract', title: 'Job contract' }, { mime: 'application/pdf', ext: 'pdf', size: 90000 })
  assert.equal(listDocuments(db, employee.id).length, 2)
  assert.deepEqual(documentCounts(db), { [employee.id]: 2 })

  assert.throws(() => removeDocument(db, waiter, front.id), (e: HrError) => e.status === 403)
  assert.equal(removeDocument(db, owner, front.id).fileName, front.fileName)
  assert.equal(getDocument(db, front.id), undefined)
  assert.throws(() => removeDocument(db, owner, front.id), (e: HrError) => e.status === 404)
})

test('an employee has at most 30 documents', () => {
  const { db, employee } = setup()
  for (let n = 1; n <= 30; n++) addDocument(db, owner, { employeeId: employee.id, kind: 'other', title: 'Paper ' + n }, jpg)
  assert.throws(() => addDocument(db, owner, { employeeId: employee.id, kind: 'other', title: 'One too many' }, jpg), (e: HrError) => e.status === 409)
})
