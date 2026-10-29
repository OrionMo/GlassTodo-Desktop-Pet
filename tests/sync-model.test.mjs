import assert from 'node:assert/strict'
import test from 'node:test'
import { ADVANCED_DELETE_MARKER, authoritativeRows, captureLocalChanges, clearPending, createSyncState, hasOnlyDemoTasks, ignoreDemoOnlyRemoteRows, liveRowsInTaskDateRange, mergeRemoteRows, normalizeSyncState, pendingRows, prepareInitialMerge, shouldProtectLocalSnapshot } from '../src/sync-model.js'

const NOW = '2026-09-28T10:00:00.000Z'

test('first sync backs a union without replacing local-only tasks', () => {
  const local = [{ id: 'local-1', title: '本机任务' }, { id: 'shared', title: '本机旧标题' }]
  const remote = [{ id: 'shared', task_data: { id: 'shared', title: '云端标题' }, updated_at: NOW, deleted_at: null }, { id: 'remote-1', task_data: { id: 'remote-1', title: '手机任务' }, updated_at: NOW, deleted_at: null }]
  const result = prepareInitialMerge(local, remote, 'user-1', NOW)
  assert.deepEqual(result.tasks.map((task) => task.title), ['本机任务', '云端标题', '手机任务'])
  assert.deepEqual(Object.keys(result.state.pending), ['local-1'])
})

test('fresh demo seeds are never uploaded during first sync', () => {
  const result = prepareInitialMerge([{ id: 'seed-1', title: '示例' }], [], 'user-1', NOW)
  assert.deepEqual(result.tasks, [])
  assert.deepEqual(result.state.pending, {})
})

test('recognizes a demo-only snapshot and ignores demo-only cloud rows', () => {
  const demo = [{ id: 'seed-1', title: '示例一' }, { id: 'seed-2', title: '示例二' }]
  assert.equal(hasOnlyDemoTasks(demo), true)
  assert.equal(hasOnlyDemoTasks([...demo, { id: 'real-1', title: '真实任务' }]), false)
  assert.deepEqual(ignoreDemoOnlyRemoteRows(demo.map((task) => ({ id: task.id, task_data: task, updated_at: NOW, deleted_at: null }))), [])
})

test('protects known cloud data when local storage falls back to demo tasks', () => {
  const state = createSyncState('user-1')
  state.records['real-1'] = { hash: JSON.stringify({ id: 'real-1', title: '真实任务' }), updatedAt: NOW, deletedAt: null }
  assert.equal(shouldProtectLocalSnapshot([{ id: 'seed-1', title: '示例' }], state), true)
  assert.equal(shouldProtectLocalSnapshot([{ id: 'real-1', title: '真实任务' }], state), false)
  const protectedState = captureLocalChanges([{ id: 'seed-1', title: '示例' }], state, '2026-09-28T10:01:00.000Z')
  assert.deepEqual(protectedState.pending, {})
  assert.equal(protectedState.records['real-1'].deletedAt, null)
})

test('protects against an unexpected mass disappearance but allows one ordinary deletion', () => {
  const state = createSyncState('user-1')
  for (let index = 0; index < 10; index += 1) state.records[`real-${index}`] = { hash: '{}', updatedAt: NOW, deletedAt: null }
  assert.equal(shouldProtectLocalSnapshot([{ id: 'real-9', title: '仅剩一条' }], state), true)
  assert.equal(shouldProtectLocalSnapshot(Array.from({ length: 9 }, (_, index) => ({ id: `real-${index}`, title: '保留' })), state), false)
})

test('a missing local task never becomes an inferred cloud deletion', () => {
  const initial = createSyncState('user-1')
  initial.records.a = { hash: JSON.stringify({ id: 'a', title: 'A' }), updatedAt: NOW, deletedAt: null }
  initial.records.b = { hash: JSON.stringify({ id: 'b', title: 'B' }), updatedAt: NOW, deletedAt: null }
  const changed = captureLocalChanges([{ id: 'b', title: 'B' }], initial, '2026-09-28T10:01:00.000Z')
  assert.deepEqual(changed.pending, {})
  assert.equal(changed.records.a.deletedAt, null)
})

test('a stale local copy cannot resurrect an explicitly deleted cloud row', () => {
  const state = createSyncState('user-1')
  state.records.a = { hash: null, updatedAt: NOW, deletedAt: NOW, explicitDelete: true }
  const changed = captureLocalChanges([{ id: 'a', title: '旧副本' }], state, '2026-09-28T10:01:00.000Z')
  assert.deepEqual(changed.pending, {})
  assert.equal(changed.records.a.deletedAt, NOW)
})

test('an upgrade discards legacy pending deletes before they can reach the cloud', () => {
  const state = createSyncState('user-1')
  state.pending.deleted = { operation: 'delete', updatedAt: NOW }
  state.pending.edited = { operation: 'upsert', task: { id: 'edited', title: '保留修改' }, updatedAt: NOW }

  const normalized = normalizeSyncState(state, 'user-1')
  assert.equal(normalized.pending.deleted, undefined)
  assert.deepEqual(pendingRows(normalized, 'user-1'), [{
    user_id: 'user-1',
    id: 'edited',
    task_data: { id: 'edited', title: '保留修改' },
    updated_at: NOW,
    deleted_at: null,
  }])
})

test('advanced cloud deletion selects only live tasks inside the inclusive task-date range', () => {
  const rows = [
    { id: 'before', task_data: { id: 'before', title: '之前', date: '2026-10-01' }, deleted_at: null },
    { id: 'start', task_data: { id: 'start', title: '开始', date: '2026-10-02' }, deleted_at: null },
    { id: 'end', task_data: { id: 'end', title: '结束', date: '2026-10-03' }, deleted_at: null },
    { id: 'no-date', task_data: { id: 'no-date', title: '无日期' }, deleted_at: null },
    { id: 'deleted', task_data: null, deleted_at: NOW },
  ]
  assert.deepEqual(liveRowsInTaskDateRange(rows, '2026-10-02', '2026-10-03').map((row) => row.id), ['start', 'end'])
  assert.deepEqual(liveRowsInTaskDateRange(rows, '2026-10-04', '2026-10-03'), [])
})

test('newer pending local edits are not overwritten by an older remote row', () => {
  let state = captureLocalChanges([{ id: 'a', title: '本机新标题' }], createSyncState('user-1'), '2026-09-28T10:02:00.000Z')
  const result = mergeRemoteRows([{ id: 'a', title: '本机新标题' }], state, [{ id: 'a', task_data: { id: 'a', title: '云端旧标题' }, updated_at: NOW, deleted_at: null }])
  assert.equal(result.tasks[0].title, '本机新标题')
  assert.equal(result.state.pending.a.operation, 'upsert')
})

test('a stale clean device record never blocks the cloud copy', () => {
  const state = createSyncState('user-1')
  state.records.a = { hash: JSON.stringify({ id: 'a', title: '手机旧标题' }), updatedAt: '2026-09-28T11:00:00.000Z', deletedAt: null }
  const result = mergeRemoteRows([{ id: 'a', title: '手机旧标题' }], state, [{ id: 'a', task_data: { id: 'a', title: '电脑新标题' }, updated_at: NOW, deleted_at: null }])
  assert.equal(result.tasks[0].title, '电脑新标题')
})

test('authoritative upload never tombstones remote-only tasks', () => {
  const rows = authoritativeRows(
    [{ id: 'local', title: '电脑数据' }],
    [{ id: 'local', task_data: { id: 'local', title: '旧数据' } }, { id: 'remote-only', task_data: { id: 'remote-only', title: '旧任务' } }],
    'user-1',
    NOW,
  )
  assert.deepEqual(rows, [
    { user_id: 'user-1', id: 'local', task_data: { id: 'local', title: '电脑数据' }, updated_at: NOW, deleted_at: null },
  ])
})

test('only explicit advanced-delete tombstones remove the matching task', () => {
  let state = createSyncState('user-1')
  state.records.a = { hash: JSON.stringify({ id: 'a', title: 'A' }), updatedAt: NOW, deletedAt: null }
  state.records.b = { hash: JSON.stringify({ id: 'b', title: 'B' }), updatedAt: NOW, deletedAt: null }
  const result = mergeRemoteRows([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], state, [{ id: 'a', task_data: { __glassTodoDelete: ADVANCED_DELETE_MARKER }, updated_at: '2026-09-28T10:03:00.000Z', deleted_at: '2026-09-28T10:03:00.000Z' }])
  assert.deepEqual(result.tasks, [{ id: 'b', title: 'B' }])
  assert.equal(result.state.records.a.explicitDelete, true)
})

test('legacy cloud tombstones cannot remove a local task and are replaced by its content', () => {
  const state = createSyncState('user-1')
  state.records.a = { hash: JSON.stringify({ id: 'a', title: 'A' }), updatedAt: NOW, deletedAt: null }
  const result = mergeRemoteRows([{ id: 'a', title: 'A' }], state, [{ id: 'a', task_data: null, updated_at: '2026-09-28T10:03:00.000Z', deleted_at: '2026-09-28T10:03:00.000Z' }], '2026-09-28T10:04:00.000Z')

  assert.deepEqual(result.tasks, [{ id: 'a', title: 'A' }])
  assert.equal(result.state.records.a.deletedAt, null)
  assert.equal(result.state.pending.a.operation, 'upsert')
})

test('first sync also preserves local content against a legacy tombstone', () => {
  const result = prepareInitialMerge(
    [{ id: 'a', title: '本机保留' }],
    [{ id: 'a', task_data: null, updated_at: NOW, deleted_at: NOW }],
    'user-1',
    '2026-09-28T10:04:00.000Z',
  )

  assert.deepEqual(result.tasks, [{ id: 'a', title: '本机保留' }])
  assert.equal(result.state.pending.a.operation, 'upsert')
})

test('clearing uploaded mutations preserves later pending changes', () => {
  const state = createSyncState('user-1')
  state.pending = { a: { operation: 'upsert' }, b: { operation: 'delete' } }
  assert.deepEqual(Object.keys(clearPending(state, ['a']).pending), ['b'])
})
