// Loads a menu file (menus/*.txt) into a running install, as the owner. Safe to run again: a dish that is
// already there is updated (name, category, price, description), never added twice, and its photo is kept.
//
//   node scripts/import-menu.mjs menus/pave-cafe.txt --url https://pos.example.com --user owner --brand Pave
//
//   --url     the app's address (default http://localhost:3001)
//   --user    owner or manager username; the password is read from APP_PASSWORD, or asked for
//   --demo    local demo install: use the one-click owner instead of a password
//   --brand   when restaurants share one place: the restaurant these dishes belong to (name or id)
//   --origin  only for a local development server: the address its screens are served from
//   --dry     only show what would be sent
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { createInterface } from 'node:readline/promises'

const args = process.argv.slice(2)
const flag = name => args.includes('--' + name)
const option = (name, fallback = '') => (args.includes('--' + name) ? args[args.indexOf('--' + name) + 1] || '' : fallback)
const file = args.find((arg, i) => !arg.startsWith('--') && !(args[i - 1] || '').match(/^--(url|user|brand|origin)$/))
if (!file) {
  console.error('Give the menu file, e.g.  node scripts/import-menu.mjs menus/pave-cafe.txt --demo')
  process.exit(1)
}
const url = option('url', 'http://localhost:3001').replace(/\/+$/, '')
const origin = option('origin', url)
const prefix = basename(file).replace(/\.[^.]+$/, '')
const slug = text => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// ---- read the file
const dishes = []
let category = ''
for (const [index, raw] of readFileSync(file, 'utf8').split('\n').entries()) {
  const line = raw.trim()
  if (!line || (line.startsWith('#') && !line.startsWith('## '))) continue
  if (line.startsWith('## ')) {
    category = line.slice(3).trim()
    continue
  }
  const [name, price, ...rest] = line.split('|').map(part => part.trim())
  if (!category || !name || !/^\d+(\.\d{1,2})?$/.test(price || '')) {
    console.error(`Line ${index + 1} is not "name | price | description" under a "## category": ${line}`)
    process.exit(1)
  }
  dishes.push({ key: `${slug(category)}/${slug(name)}`, name, category, price, detail: rest.join(' | ') })
}
if (new Set(dishes.map(dish => dish.key)).size !== dishes.length) {
  console.error('The same dish appears twice in one category.')
  process.exit(1)
}

// ---- sign in
let cookie = ''
async function call(path, body) {
  const response = await fetch(url + '/api/auth/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const set = response.headers.getSetCookie?.() || []
  if (set.length) cookie = [...cookie.split('; ').filter(Boolean).filter(c => !set.some(s => s.startsWith(c.split('=')[0] + '='))), ...set.map(s => s.split(';')[0])].join('; ')
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(`${path}: ${data.error || response.status}`)
  return data
}
if (flag('demo')) await call('demo-switch', { role: 'owner' })
else {
  const username = option('user', 'owner')
  let password = process.env.APP_PASSWORD
  if (!password) {
    const ask = createInterface({ input: process.stdin, output: process.stderr })
    password = await ask.question(`Password for ${username} at ${url}: `)
    ask.close()
  }
  await call('login', { username, password })
}

// ---- work out what to send
const { workspace } = await call('orders')
const stored = Array.isArray(workspace?.records?.menu) ? workspace.records.menu : []
const brands = Array.isArray(workspace?.settings?.brands) ? workspace.settings.brands : []
const wanted = option('brand')
const brand = wanted ? brands.find(b => b.id === wanted || String(b.name).toLowerCase() === wanted.toLowerCase()) : undefined
if (wanted && !brand) {
  console.error(`No restaurant called "${wanted}" in this place. It has: ${brands.map(b => b.name).join(', ') || 'none (add it in Admin → Settings & Backup first)'}`)
  process.exit(1)
}
// A dish is recognised by its restaurant, category and name. A new dish gets a number as its id, the way the
// Admin screen numbers dishes: the ordering screens work with dish numbers, so an id made of words would break them.
const keyOf = values => `${values.brand || ''}|${slug(values.category || '')}/${slug(values.name || '')}`
const known = new Map(stored.map(entry => [keyOf(entry.values || {}), entry]))
// An earlier version of this tool gave dishes ids made of words; those are taken out and added again with numbers.
const remove = stored.filter(entry => !/^\d+$/.test(entry.id) && entry.id.startsWith(prefix + '-')).map(entry => entry.id)
let nextId = Math.max(Date.now(), ...stored.map(entry => Number(entry.id)).filter(Number.isSafeInteger)) + 1
let after = stored.filter(entry => !remove.includes(entry.id)).at(-1)?.id
const upsert = dishes.map(dish => {
  const found = known.get(`${brand?.id || ''}|${dish.key}`)
  const old = found && !remove.includes(found.id) ? found : undefined
  const values = {
    ...(old?.values || { available: 'Available' }),
    name: dish.name,
    category: dish.category,
    price: dish.price,
    detail: dish.detail,
    ...(brand ? { brand: brand.id } : {}),
  }
  const entry = { id: old?.id || String(nextId++), archived: old?.archived ?? false, values, ...(old ? {} : after ? { after } : {}) }
  if (!old) after = entry.id
  return { entry, isNew: !old }
})
// A dish that has a photo comes back with the photo's address in its place; the server puts the saved photo back.

const fresh = upsert.filter(item => item.isNew).length
const ids = new Set(upsert.map(item => item.entry.id))
const categories = [...new Set(dishes.map(dish => dish.category))]
console.log(`${dishes.length} dishes in ${categories.length} categories${brand ? ' for ' + brand.name : ''}: ${fresh} new, ${dishes.length - fresh} already there (updated).`)
if (flag('dry')) process.exit(0)
await call('workspace/changes', { records: { menu: { upsert: upsert.map(item => item.entry), remove } } })
const check = await call('orders')
const now = (check.workspace?.records?.menu || []).filter(entry => ids.has(entry.id) && !entry.archived).length
console.log(`Saved. The menu now holds ${now} of these ${dishes.length} dishes (${(check.workspace?.records?.menu || []).length} dishes in all).`)
