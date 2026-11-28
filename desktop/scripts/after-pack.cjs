// electron-builder leaves node_modules out of extraResources, so the server's libraries are copied here,
// after the app folder is assembled and before the installer is made.
const { cpSync, existsSync } = require('node:fs')
const { join } = require('node:path')

exports.default = async function afterPack(context) {
  const from = join(__dirname, '..', 'stage', 'backend', 'node_modules')
  const to = join(context.appOutDir, 'resources', 'backend', 'node_modules')
  if (!existsSync(from)) throw new Error('Missing ' + from + '. Run "npm run prepare:app" first.')
  cpSync(from, to, { recursive: true })
  if (!existsSync(join(to, 'express', 'package.json'))) throw new Error('Server libraries were not copied to ' + to)
  console.log('  • copied server libraries  to=' + to)
}
