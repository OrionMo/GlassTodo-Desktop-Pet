export const SYNC_STATE_VERSION = 1
export const ADVANCED_DELETE_MARKER = 'advanced-date-range-v1'

function taskHash(task) {
  return JSON.stringify(task)
}

function validTimestamp(value, fallback) {
  return Number.isFinite(Date.parse(value || '')) ? value : fallback
}

function isExplicitCloudDelete(row) {
  return Boolean(row?.deleted_at && row?.task_data?.__glassTodoDelete === ADVANCED_DELETE_MARKER)
}

export function createSyncState(userId) {
  return { version: SYNC_STATE_VERSION, userId, records: {}, pending: {} }
}

function isDemoSeedId(value) {
  return String(value || '').startsWith('seed-')
}

export function hasOnlyDemoTasks(tasks) {
  const items = (Array.isArray(tasks) ? tasks : []).filter((task) => task?.id)
  return items.length > 0 && items.every((task) => isDemoSeedId(task.id))
}

export function ignoreDemoOnlyRemoteRows(remoteRows) {
  const rows = Array.isArray(remoteRows) ? remoteRows : []
  const liveRows = rows.filter((row) => !row?.deleted_at && row?.task_data)
  if (liveRows.length === 0 || !liveRows.every((row) => isDemoSeedId(row.id) && isDemoSeedId(row.task_data?.id))) return rows
  return rows.filter((row) => row?.deleted_at || !isDemoSeedId(row?.id))
}

export function shouldProtectLocalSnapshot(tasks, currentState) {
  const local = (Array.isArray(tasks) ? tasks : []).filter((task) => task?.id)
  const state = normalizeSyncState(currentState, currentState?.userId)
  const previousRealIds = Object.entries(state.records)
    .filter(([id, record]) => !isDemoSeedId(id) && !record?.deletedAt)
    .map(([id]) => id)
  if (previousRealIds.length === 0) return false
  if (hasOnlyDemoTasks(local)) return true
  const localIds = new Set(local.map((task) => String(task.id)))
  const missingCount = previousRealIds.filter((id) => !localIds.has(id)).length
  if (local.length === 0 && previousRealIds.length >= 3) return true
  return previousRealIds.length >= 10 && missingCount >= Math.ceil(previousRealIds.length * 0.8)
}

export function normalizeSyncState(value, userId) {
  if (!value || value.version !== SYNC_STATE_VERSION || value.userId !== userId) return createSyncState(userId)
  const pending = value.pending && typeof value.pending === 'object'
    ? Object.fromEntries(Object.entries(value.pending).filter(([, change]) => change?.operation === 'upsert'))
    : {}
  return {
    version: SYNC_STATE_VERSION,
    userId,
    records: value.records && typeof value.records === 'object' ? value.records : {},
    // Older builds inferred deletion when a local ID disappeared. Discard any
    // queued legacy delete so an upgrade cannot erase the durable cloud copy.
    pending,
  }
}

export function captureLocalChanges(tasks, currentState, now = new Date().toISOString()) {
  const state = normalizeSyncState(currentState, currentState?.userId)
  if (shouldProtectLocalSnapshot(tasks, state)) return state
  const records = { ...state.records }
  const pending = { ...state.pending }

  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (!task?.id) continue
    const id = String(task.id)
    const hash = taskHash(task)
    const previous = records[id]

    // A cloud tombstone is authoritative. A stale local copy must not recreate
    // content that was deliberately removed through Advanced cloud management.
    if (previous?.deletedAt && previous?.explicitDelete) continue

    if (!previous || previous.hash !== hash) {
      records[id] = { hash, updatedAt: now, deletedAt: null }
      pending[id] = { operation: 'upsert', task, updatedAt: now }
    }
  }

  // Missing local IDs are never inferred as deletions. Disk cleanup, a partial
  // read, or cleared browser storage must not erase the durable cloud copy.
  return { ...state, records, pending }
}

function validDateLabel(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null
  const [year, month, day] = String(value).split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return String(value)
}

export function liveRowsInTaskDateRange(remoteRows, startDate, endDate) {
  const start = validDateLabel(startDate)
  const end = validDateLabel(endDate)
  if (!start || !end || start > end) return []
  return (Array.isArray(remoteRows) ? remoteRows : []).filter((row) => {
    if (row?.deleted_at || !row?.task_data) return false
    const taskDate = validDateLabel(row.task_data.date)
    return Boolean(taskDate && taskDate >= start && taskDate <= end)
  })
}

export function prepareInitialMerge(localTasks, remoteRows, userId, now = new Date().toISOString()) {
  const rows = Array.isArray(remoteRows) ? remoteRows : []
  const remoteById = new Map(rows.map((row) => [String(row.id), row]))
  const local = Array.isArray(localTasks) ? localTasks : []
  const meaningfulLocal = hasOnlyDemoTasks(local) ? [] : local
  const merged = []
  const included = new Set()
  const state = createSyncState(userId)

  for (const row of rows) {
    const id = String(row.id)
    const updatedAt = validTimestamp(row.updated_at, now)
    state.records[id] = row.deleted_at
      ? { hash: null, updatedAt, deletedAt: row.deleted_at, explicitDelete: isExplicitCloudDelete(row) }
      : { hash: taskHash(row.task_data), updatedAt, deletedAt: null }
  }

  for (const task of meaningfulLocal) {
    if (!task?.id) continue
    const id = String(task.id)
    const remote = remoteById.get(id)
    included.add(id)
    if (remote) {
      if (!remote.deleted_at && remote.task_data) {
        merged.push(remote.task_data)
      } else if (!isExplicitCloudDelete(remote)) {
        merged.push(task)
        state.records[id] = { hash: taskHash(task), updatedAt: now, deletedAt: null }
        state.pending[id] = { operation: 'upsert', task, updatedAt: now }
      }
      continue
    }
    merged.push(task)
    state.records[id] = { hash: taskHash(task), updatedAt: now, deletedAt: null }
    state.pending[id] = { operation: 'upsert', task, updatedAt: now }
  }

  for (const row of rows) {
    const id = String(row.id)
    if (included.has(id) || row.deleted_at || !row.task_data) continue
    merged.push(row.task_data)
  }

  return { tasks: merged, state }
}

export function mergeRemoteRows(localTasks, currentState, remoteRows, now = new Date().toISOString()) {
  const tasksById = new Map((Array.isArray(localTasks) ? localTasks : []).filter((task) => task?.id).map((task) => [String(task.id), task]))
  const order = (Array.isArray(localTasks) ? localTasks : []).map((task) => String(task?.id || '')).filter(Boolean)
  const state = normalizeSyncState(currentState, currentState?.userId)
  const records = { ...state.records }
  const pending = { ...state.pending }

  for (const row of Array.isArray(remoteRows) ? remoteRows : []) {
    const id = String(row.id)
    const remoteUpdatedAt = validTimestamp(row.updated_at, now)
    const localPending = pending[id]
    if (localPending && Date.parse(localPending.updatedAt) > Date.parse(remoteUpdatedAt)) continue

    delete pending[id]
    if (row.deleted_at) {
      if (isExplicitCloudDelete(row)) {
        tasksById.delete(id)
        records[id] = { hash: null, updatedAt: remoteUpdatedAt, deletedAt: row.deleted_at, explicitDelete: true }
      } else {
        const localTask = tasksById.get(id)
        records[id] = localTask
          ? { hash: taskHash(localTask), updatedAt: now, deletedAt: null }
          : { hash: null, updatedAt: remoteUpdatedAt, deletedAt: row.deleted_at, explicitDelete: false }
        if (localTask) pending[id] = { operation: 'upsert', task: localTask, updatedAt: now }
      }
      continue
    }
    if (!row.task_data) continue
    tasksById.set(id, row.task_data)
    if (!order.includes(id)) order.push(id)
    records[id] = { hash: taskHash(row.task_data), updatedAt: remoteUpdatedAt, deletedAt: null }
  }

  return {
    tasks: order.filter((id) => tasksById.has(id)).map((id) => tasksById.get(id)),
    state: { ...state, records, pending },
  }
}

export function authoritativeRows(localTasks, remoteRows, userId, now = new Date().toISOString()) {
  const local = (Array.isArray(localTasks) ? localTasks : []).filter((task) => task?.id)
  return local.map((task) => ({
    user_id: userId,
    id: String(task.id),
    task_data: task,
    updated_at: now,
    deleted_at: null,
  }))
}

export function pendingRows(state, userId) {
  return Object.entries(state?.pending || {}).filter(([, change]) => change?.operation === 'upsert').map(([id, change]) => ({
    user_id: userId,
    id,
    task_data: change.task,
    updated_at: change.updatedAt,
    deleted_at: null,
  }))
}

export function clearPending(state, uploadedChanges) {
  const pending = { ...(state?.pending || {}) }
  for (const change of uploadedChanges) {
    const id = typeof change === 'string' ? change : change.id
    const uploadedAt = typeof change === 'string' ? null : change.updatedAt
    if (!uploadedAt || pending[id]?.updatedAt === uploadedAt) delete pending[id]
  }
  return { ...state, pending }
}
