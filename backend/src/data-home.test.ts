import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { dataFile, dataHome, replacedOnUpdate } from './data-home.js'

const hosted = '/home/u123/domains/pos.example.com/hbuilds/versions/ab12/nodejs/backend/dist'
const site = '/home/u123/domains/pos.example.com'

describe('where the restaurant data is kept', () => {
  it('stays in "data" beside the server on an ordinary install', () => {
    assert.equal(replacedOnUpdate('/srv/restaurant-app/backend/dist'), '')
    assert.equal(dataHome({}, '/srv/restaurant-app/backend/dist'), resolve('data'))
    assert.equal(dataFile('ORDER_DATABASE_PATH', 'orders.sqlite', {}, '/srv/restaurant-app/backend/dist'), join(resolve('data'), 'orders.sqlite'))
  })

  it('moves out of a folder the host replaces at every update', () => {
    assert.equal(replacedOnUpdate(hosted), site)
    assert.equal(dataHome({}, hosted), join(site, 'restaurant-data'))
    for (const file of ['orders.sqlite', 'staff.sqlite', 'hr.sqlite', 'store.sqlite', 'store-uploads']) {
      const path = dataFile('ANY_PATH', file, {}, hosted)
      assert.equal(path, join(site, 'restaurant-data', file))
      assert.ok(!path.includes('hbuilds'), path)
      assert.ok(!path.includes('public_html'), path)
    }
  })

  it('lets DATA_DIR name the folder, and one file keep its own path', () => {
    assert.equal(dataHome({ DATA_DIR: '/mnt/safe' }, hosted), '/mnt/safe')
    assert.equal(dataFile('HR_DATABASE_PATH', 'hr.sqlite', { DATA_DIR: '/mnt/safe' }, hosted), '/mnt/safe/hr.sqlite')
    assert.equal(dataFile('HR_DATABASE_PATH', 'hr.sqlite', { DATA_DIR: '/mnt/safe', HR_DATABASE_PATH: '/data/hr.sqlite' }, hosted), '/data/hr.sqlite')
  })
})
