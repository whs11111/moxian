const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron')
const { randomUUID } = require('node:crypto')
const { open, rename, unlink } = require('node:fs/promises')
const { basename, dirname, extname, join } = require('node:path')

const fileTypes = [{ name: '墨线工程', extensions: ['moxian'] }, { name: 'JSON 文件', extensions: ['json'] }]
const maxFileBytes = 16 * 1024 * 1024
const maxImageBytes = 80 * 1024 * 1024
const imageTypes = new Map([['png', 'PNG 图像'], ['svg', 'SVG 矢量图']])
let window
let closeApproved = false
let editorReady = false
const writablePaths = new Set()

function isEditor(event) {
  return event.sender === window?.webContents && event.senderFrame === window.webContents.mainFrame
}

async function writeAtomically(path, bytes) {
  const temporaryPath = join(dirname(path), `.${randomUUID()}.moxian.tmp`)
  const file = await open(temporaryPath, 'wx')
  try {
    await file.writeFile(bytes).finally(() => file.close())
    await rename(temporaryPath, path)
  } finally {
    await unlink(temporaryPath).catch(() => {})
  }
}

ipcMain.handle('project:open', async (event) => {
  if (!isEditor(event)) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: '打开工程',
    properties: ['openFile'],
    filters: fileTypes,
  })
  if (canceled) return null
  const path = filePaths[0]
  const file = await open(path, 'r')
  try {
    const stats = await file.stat()
    if (!stats.isFile() || stats.size > maxFileBytes) throw new Error('工程文件过大或无法读取。')
    const content = await file.readFile({ encoding: 'utf8' })
    if (Buffer.byteLength(content) > maxFileBytes) throw new Error('工程文件超过 16 MB。')
    writablePaths.add(path)
    return { path, name: basename(path), content }
  } finally {
    await file.close()
  }
})

ipcMain.handle('project:save', async (event, content, path, saveAs) => {
  if (!isEditor(event)) return null
  if (typeof content !== 'string' || Buffer.byteLength(content) > maxFileBytes) {
    throw new Error('工程文件超过 16 MB。')
  }
  if (saveAs || !writablePaths.has(path)) {
    const choice = await dialog.showSaveDialog(window, {
      title: '保存工程',
      defaultPath: path || '未命名图稿.moxian',
      filters: fileTypes,
      properties: ['showOverwriteConfirmation'],
    })
    if (choice.canceled || !choice.filePath) return null
    path = choice.filePath
    if (!extname(path)) path += '.moxian'
  }
  await writeAtomically(path, content)
  writablePaths.add(path)
  return { path, name: basename(path) }
})

ipcMain.handle('project:export-image', async (event, format, bytes, projectName) => {
  if (!isEditor(event)) return null
  const type = imageTypes.get(format)
  if (!type || !(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > maxImageBytes) {
    throw new Error('导出的图像格式或大小无效。')
  }
  const name = typeof projectName === 'string' ? basename(projectName).replace(/\.(moxian|json)$/i, '') : ''
  const extension = `.${format}`
  const choice = await dialog.showSaveDialog(window, {
    title: `导出 ${format.toUpperCase()}`,
    defaultPath: (name || '未命名图稿') + extension,
    filters: [{ name: type, extensions: [format] }],
    properties: ['showOverwriteConfirmation'],
  })
  if (choice.canceled || !choice.filePath) return null
  if (extname(choice.filePath).toLowerCase() !== extension) {
    throw new Error(`请输入以 ${extension} 结尾的文件名。`)
  }
  await writeAtomically(choice.filePath, bytes)
  return { path: choice.filePath, name: basename(choice.filePath) }
})

ipcMain.handle('project:confirm-changes', async (event) => {
  if (!isEditor(event)) return 'cancel'
  const { response } = await dialog.showMessageBox(window, {
    type: 'question',
    title: '保存更改',
    message: '要保存当前图稿的更改吗？',
    buttons: ['保存', '不保存', '取消'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  })
  return ['save', 'discard', 'cancel'][response]
})

ipcMain.on('window:close', (event) => {
  if (!isEditor(event)) return
  closeApproved = true
  window.close()
})

ipcMain.on('window:ready', (event) => {
  if (isEditor(event)) editorReady = true
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 560,
    show: false,
    backgroundColor: '#e4ebe7',
    icon: join(__dirname, '../assets/icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#182823', symbolColor: '#e1ebe4', height: 50 },
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.once('ready-to-show', () => window.show())
  window.on('close', (event) => {
    if (!editorReady || closeApproved || window.webContents.isCrashed()) return
    event.preventDefault()
    window.webContents.send('window:request-close')
  })
  window.loadFile(join(__dirname, '../dist/index.html'))
})

app.on('window-all-closed', () => app.quit())
