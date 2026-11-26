import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('ZKTeco ADMS push: unknown devices are held until approved, then ATTLOG lines become punches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hr-device-'))
  process.env.HR_DATABASE_PATH = join(dir, 'hr.sqlite')
  const { app } = await import('./app.js')
  const hr = await import('./hr-service.js')
  const { closeHrDatabase } = await import('./hr.js')
  const { DatabaseSync } = await import('node:sqlite')
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const base = `http://127.0.0.1:${address.port}`

    const hello = await fetch(`${base}/iclock/cdata?SN=CKUA123456&options=all&pushver=2.4.1`)
    assert.equal(hello.status, 200)
    assert.match(await hello.text(), /GET OPTION FROM: CKUA123456[\s\S]*Realtime=1/)

    const body = '101\t2026-11-02 09:03:11\t0\t1\t0\t0\t0\n'
    const send = () => fetch(`${base}/iclock/cdata?SN=CKUA123456&table=ATTLOG&Stamp=9999`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body })
    assert.equal(await (await send()).text(), 'OK', 'not approved yet: acknowledged but not stored')

    const db = new DatabaseSync(process.env.HR_DATABASE_PATH)
    const owner = { id: 'o', name: 'Owner', role: 'owner' }
    assert.equal(hr.getDevices(db)[0].approved, false)
    hr.saveDevice(db, owner, { sn: 'CKUA123456', name: 'Front door', approved: true })
    hr.saveEmployee(db, owner, undefined, { name: 'Ali', pin: '101', joinDate: '2026-11-01' })
    db.close()

    assert.equal(await (await send()).text(), 'OK: 1')
    assert.equal(await (await send()).text(), 'OK: 1', 'resending is safe')
    assert.equal(await (await fetch(`${base}/iclock/getrequest?SN=CKUA123456`)).text(), 'OK')
    // The device parser must not swallow JSON sent to the normal API (regression).
    const json = await fetch(`${base}/api/missing`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })
    assert.equal(json.status, 400, 'malformed JSON is still rejected by the JSON parser')

    const check = new DatabaseSync(process.env.HR_DATABASE_PATH)
    const punches = hr.punchesBetween(check, '2026-11-02', '2026-11-02')
    check.close()
    assert.equal(punches.length, 1)
    assert.equal(punches[0].source, 'device')
    assert.equal(punches[0].device, 'CKUA123456')
    assert.ok(punches[0].employeeId)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    closeHrDatabase()
    rmSync(dir, { recursive: true, force: true })
  }
})
