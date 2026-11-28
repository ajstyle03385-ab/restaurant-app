// Windows desktop app: runs the restaurant server on this PC and shows it in a window.
// Tablets and phones on the same network open the address shown under "Restaurant → Connect tablets".
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, shell } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const backendDir = app.isPackaged ? join(process.resourcesPath, 'backend') : join(here, '..', 'backend')
const frontendDist = app.isPackaged ? join(process.resourcesPath, 'frontend-dist') : join(here, '..', 'frontend', 'dist')
const iconPath = join(here, 'build', 'icon.png')
const backendModule = name => import(pathToFileURL(join(backendDir, 'dist', name)).href)

let mainWindow
let tray
let quitting = false
let port = 3001
let hideNoticeShown = false

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showMainWindow)
  app.whenReady().then(start).catch(fail)
}

function fail(error) {
  dialog.showErrorBox('Restaurant Manager could not start', String(error?.stack || error))
  quitting = true
  app.quit()
}

/** Settings that must survive restarts: the cookie-signing secret and the port tablets connect to. */
function loadConfig() {
  const file = join(app.getPath('userData'), 'config.json')
  let config = {}
  try {
    config = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // First run, or an unreadable file: start with fresh settings.
  }
  let changed = false
  if (typeof config.sessionSecret !== 'string' || config.sessionSecret.length < 32) {
    config.sessionSecret = randomBytes(32).toString('hex')
    changed = true
  }
  if (!Number.isInteger(config.port)) {
    config.port = 3001
    changed = true
  }
  if (changed) writeFileSync(file, JSON.stringify(config, null, 2))
  return config
}

function portFree(candidate) {
  return new Promise(resolve => {
    const probe = createServer()
    probe.once('error', () => resolve(false))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(candidate, '0.0.0.0')
  })
}

async function choosePort(preferred) {
  for (let candidate = preferred; candidate < preferred + 20; candidate++) {
    if (await portFree(candidate)) return candidate
  }
  throw new Error('No free network port found near ' + preferred + '. Close other copies of this app and try again.')
}

function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter(item => item && item.family === 'IPv4' && !item.internal)
    .map(item => 'http://' + item.address + ':' + port)
}

async function start() {
  if (!existsSync(join(backendDir, 'dist', 'server.js')) || !existsSync(join(frontendDist, 'index.html'))) {
    throw new Error('The app files are missing. Build the backend and frontend first (npm run build in each).')
  }
  const config = loadConfig()
  port = await choosePort(config.port)

  // All restaurant data lives in one folder under the Windows user profile, so reinstalling or updating
  // the app never touches it.
  const dataDir = join(app.getPath('userData'), 'data')
  mkdirSync(dataDir, { recursive: true })
  // Never inherit demo or hosted settings from the machine's environment.
  for (const key of ['DATABASE_URL', 'LOCAL_DEMO_AUTH', 'HOSTED_DEMO', 'DEMO_ACCESS_CODE', 'DEMO_PASSWORD_HASH', 'TRUST_PROXY', 'STAFF_USERNAME', 'STAFF_NAME', 'STAFF_PASSWORD']) delete process.env[key]
  // Tablets reach this PC over plain http on the local network; "production" would force https-only cookies.
  if (process.env.NODE_ENV === 'production') delete process.env.NODE_ENV
  Object.assign(process.env, {
    HOST: '0.0.0.0',
    PORT: String(port),
    FRONTEND_ORIGIN: 'http://127.0.0.1:' + port,
    FRONTEND_DIST: frontendDist,
    SESSION_SECRET: config.sessionSecret,
    ORDER_DATABASE_PATH: join(dataDir, 'orders.sqlite'),
    STAFF_DATABASE_PATH: join(dataDir, 'staff.sqlite'),
    HR_DATABASE_PATH: join(dataDir, 'hr.sqlite'),
    STORE_DATABASE_PATH: join(dataDir, 'store.sqlite'),
    STORE_UPLOAD_PATH: join(dataDir, 'store-uploads'),
  })

  const setup = await backendModule('first-owner.js')
  if (!setup.ownerExists()) {
    const created = await askForOwner(setup)
    if (!created) {
      quitting = true
      app.quit()
      return
    }
  }

  await backendModule('server.js')
  buildMenu(dataDir)
  buildTray()
  showMainWindow()
}

/** First run: a small window that creates the owner account. Resolves false when it is closed unfinished. */
function askForOwner(setup) {
  return new Promise(resolve => {
    let done = false
    const win = new BrowserWindow({
      width: 520,
      height: 640,
      resizable: false,
      autoHideMenuBar: true,
      icon: iconPath,
      title: 'Restaurant Manager — first-time setup',
      webPreferences: { preload: join(here, 'preload.cjs') },
    })
    win.setMenu(null)
    ipcMain.handle('setup:create-owner', async (_event, input) => {
      const error = await setup.createFirstOwner({
        username: String(input?.username ?? ''),
        name: String(input?.name ?? ''),
        password: String(input?.password ?? ''),
      })
      if (error) return error
      done = true
      setImmediate(() => win.close())
      return null
    })
    win.on('closed', () => {
      ipcMain.removeHandler('setup:create-owner')
      resolve(done)
    })
    void win.loadFile(join(here, 'setup.html'))
  })
}

function showMainWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  const home = 'http://127.0.0.1:' + port
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    icon: iconPath,
    title: 'Restaurant Manager',
    backgroundColor: '#ffffff',
  })
  mainWindow.maximize()
  // WhatsApp and other outside links open in the normal browser, never inside the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(home) || url === 'about:blank') return { action: 'allow' }
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(home)) return
    event.preventDefault()
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
  })
  // Closing the window keeps the server running, because tablets and kitchen screens depend on it.
  mainWindow.on('close', event => {
    if (quitting) return
    event.preventDefault()
    mainWindow.hide()
    if (!hideNoticeShown) {
      hideNoticeShown = true
      tray?.displayBalloon({
        title: 'Restaurant Manager is still running',
        content: 'Tablets and kitchen screens stay connected. To stop it, right-click this icon and choose Quit.',
      })
    }
  })
  mainWindow.on('closed', () => {
    mainWindow = undefined
  })
  void mainWindow.loadURL(home)
}

function showConnectInfo() {
  const addresses = lanAddresses()
  void dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'Connect tablets and phones',
    message: addresses.length ? 'Open this address in the browser of each tablet or phone:' : 'This PC is not connected to any network.',
    detail: addresses.length
      ? addresses.join('\n') +
        '\n\nThe device must be on the same Wi-Fi or cable network as this PC. Internet is not needed.' +
        '\n\nIf it does not open, allow "Restaurant Manager" in the Windows Firewall question (Private networks).'
      : 'Connect this PC to the restaurant Wi-Fi router or switch on its Mobile hotspot, then open this again.',
  })
}

async function confirmQuit() {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Quit', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Quit Restaurant Manager?',
    message: 'Quit Restaurant Manager?',
    detail: 'Every tablet, kitchen screen and cashier connected to this PC will stop working until the app is opened again.',
  })
  if (response !== 0) return
  quitting = true
  app.quit()
}

function buildMenu(dataDir) {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Restaurant',
        submenu: [
          { label: 'Connect tablets and phones…', click: showConnectInfo },
          { label: 'Open data folder (for backup)', click: () => void shell.openPath(dataDir) },
          {
            label: 'Start automatically with Windows',
            type: 'checkbox',
            checked: app.getLoginItemSettings().openAtLogin,
            enabled: app.isPackaged,
            click: item => app.setLoginItemSettings({ openAtLogin: item.checked }),
          },
          { type: 'separator' },
          { label: 'Quit', click: () => void confirmQuit() },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'togglefullscreen' },
          { type: 'separator' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'resetZoom' },
        ],
      },
    ])
  )
}

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }))
  tray.setToolTip('Restaurant Manager (running)')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Restaurant Manager', click: showMainWindow },
      { label: 'Connect tablets and phones…', click: showConnectInfo },
      { type: 'separator' },
      { label: 'Quit', click: () => void confirmQuit() },
    ])
  )
  tray.on('click', showMainWindow)
}

// The server keeps running in the tray when the window is closed.
app.on('window-all-closed', () => {})
app.on('before-quit', () => {
  quitting = true
})
