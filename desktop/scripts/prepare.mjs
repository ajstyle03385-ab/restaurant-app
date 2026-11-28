// Builds the backend and frontend and copies what the installer needs into desktop/stage:
//   stage/backend        compiled server + production-only node_modules
//   stage/frontend-dist  built website
import { execSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(desktop, '..')
const stage = join(desktop, 'stage')
const run = (command, cwd) => {
  console.log('\n> ' + command + '   (' + cwd + ')')
  execSync(command, { cwd, stdio: 'inherit' })
}

for (const part of ['backend', 'frontend']) {
  if (!existsSync(join(root, part, 'node_modules'))) run('npm ci --no-audit --no-fund', join(root, part))
  run('npm run build', join(root, part))
}

rmSync(stage, { recursive: true, force: true })
mkdirSync(join(stage, 'backend'), { recursive: true })
for (const file of ['package.json', 'package-lock.json']) cpSync(join(root, 'backend', file), join(stage, 'backend', file))
cpSync(join(root, 'backend', 'dist'), join(stage, 'backend', 'dist'), {
  recursive: true,
  // Tests are not part of the installed app.
  filter: source => !/\.test\.js$/.test(source),
})
run('npm ci --omit=dev --no-audit --no-fund', join(stage, 'backend'))
cpSync(join(root, 'frontend', 'dist'), join(stage, 'frontend-dist'), { recursive: true })

if (!existsSync(join(desktop, 'build', 'icon.png'))) run('node scripts/make-icon.mjs', desktop)
console.log('\nStage ready: ' + stage)
