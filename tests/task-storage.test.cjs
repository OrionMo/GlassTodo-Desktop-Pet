const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { chooseTaskSnapshot } = require('../electron/task-storage.cjs')

const tasks = (count, prefix) => Array.from({ length: count }, (_, index) => ({
  id: `${prefix}-${index}`,
  title: `${prefix} ${index}`,
  completed: false,
}))

test('keeps a larger legacy localStorage list instead of overwriting it with an older disk file', () => {
  const selected = chooseTaskSnapshot(tasks(29, 'local'), { tasks: tasks(11, 'disk'), updatedAt: '2026-09-15T10:00:00.000Z' })
  assert.equal(selected.source, 'local')
  assert.equal(selected.tasks.length, 29)
})

test('restores a larger disk list when localStorage is incomplete', () => {
  const selected = chooseTaskSnapshot(tasks(11, 'local'), { tasks: tasks(29, 'disk'), updatedAt: '2026-09-17T10:00:00.000Z' })
  assert.equal(selected.source, 'disk')
  assert.equal(selected.tasks.length, 29)
})

test('uses timestamps when both stores provide them', () => {
  const selected = chooseTaskSnapshot(
    { tasks: tasks(3, 'local'), updatedAt: '2026-09-17T11:00:00.000Z' },
    { tasks: tasks(4, 'disk'), updatedAt: '2026-09-17T10:00:00.000Z' },
  )
  assert.equal(selected.source, 'local')
  assert.equal(selected.tasks.length, 3)
})

test('keeps localStorage on an untimestamped tie', () => {
  const selected = chooseTaskSnapshot(tasks(2, 'local'), tasks(2, 'disk'))
  assert.equal(selected.source, 'local')
})

test('keeps the sandboxed preload free of local module imports', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.cjs'), 'utf8')
  assert.doesNotMatch(preload, /require\(['"]\.\//)
  assert.match(preload, /tasks:bootstrap-sync/)
})

test('clears stale drag IPC listeners before registering the active handlers', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8')
  for (const channel of ['window:drag-start', 'window:drag-move', 'window:drag-end']) {
    const removal = main.indexOf(`ipcMain.removeAllListeners('${channel}')`)
    const registration = main.indexOf(`ipcMain.on('${channel}'`)
    assert.notEqual(removal, -1)
    assert.notEqual(registration, -1)
    assert.ok(removal < registration)
  }
})

test('wires task reminder requests and reminder-open events through the preload bridge', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.cjs'), 'utf8')
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8')
  assert.match(preload, /task-reminder:show/)
  assert.match(preload, /reminder:opened/)
  assert.match(main, /ipcMain\.handle\('task-reminder:show'/)
  assert.match(main, /webContents\.send\('reminder:opened'/)
})

test('creates a dedicated disk backup before first cloud migration', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.cjs'), 'utf8')
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8')
  assert.match(preload, /tasks:backup/)
  assert.match(main, /tasks-before-cloud-/)
  assert.match(main, /ipcMain\.handle\('tasks:backup'/)
})

test('uses in-app confirmation controls instead of blocking native dialogs', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.jsx'), 'utf8')
  assert.doesNotMatch(app, /window\.confirm/)
  assert.match(app, /review-delete-confirm/)
  assert.match(app, /habit-end-confirm/)
})

test('automatically restores cloud data and removes manual overwrite directions', () => {
  const hook = fs.readFileSync(path.join(__dirname, '..', 'src', 'use-cloud-sync.js'), 'utf8')
  const model = fs.readFileSync(path.join(__dirname, '..', 'src', 'sync-model.js'), 'utf8')
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.jsx'), 'utf8')
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8')
  const preload = fs.readFileSync(path.join(__dirname, '..', 'electron', 'preload.cjs'), 'utf8')
  assert.match(hook, /shouldProtectLocalSnapshot/)
  // Recovery must merge cloud data into the surviving local tasks, never replace them.
  assert.match(hook, /recoverFromCloud\(/)
  assert.doesNotMatch(hook, /prepareInitialMerge\(\[\], remoteRows/)
  assert.match(hook, /forceCloudRestoreRef/)
  assert.match(main, /forceCloudRestoreMode/)
  assert.match(preload, /forceCloudRestore/)
  assert.doesNotMatch(hook, /DESKTOP_RECOVERY_KEY_PREFIX/)
  assert.doesNotMatch(app, /本机数据 → 云端|云端数据 → 本机/)
  assert.match(app, /云端保护已开启/)
  assert.match(app, /按任务日期删除云端数据/)
  assert.match(hook, /previewCloudDeleteRange/)
  assert.match(hook, /deleteCloudDateRange/)
  assert.match(model, /Missing local IDs are never inferred as deletions/)
})
