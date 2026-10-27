import assert from 'node:assert/strict'
import test from 'node:test'
import { authoritativeRows, captureLocalChanges, clearPending, createSyncState, hasOnlyDemoTasks, ignoreDemoOnlyRemoteRows, mergeRemoteRows, pendingRows, prepareInitialMerge, shouldProtectLocalSnapshot } from '../src/sync-model.js'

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

test('a local deletion becomes a tombstone instead of erasing the full list', () => {
  const initial = createSyncState('user-1')
  initial.records.a = { hash: JSON.stringify({ id: 'a', title: 'A' }), updatedAt: NOW, deletedAt: null }
  initial.records.b = { hash: JSON.stringify({ id: 'b', title: 'B' }), updatedAt: NOW, deletedAt: null }
  const changed = captureLocalChanges([{ id: 'b', title: 'B' }], initial, '2026-09-28T10:01:00.000Z')
  assert.equal(changed.pending.a.operation, 'delete')
  assert.equal(changed.pending.b, undefined)
  assert.equal(pendingRows(changed, 'user-1')[0].task_data, null)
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

test('authoritative upload includes local tasks and tombstones remote-only tasks', () => {
  const rows = authoritativeRows(
    [{ id: 'local', title: '电脑数据' }],
    [{ id: 'local', task_data: { id: 'local', title: '旧数据' } }, { id: 'remote-only', task_data: { id: 'remote-only', title: '旧任务' } }],
    'user-1',
    NOW,
  )
  assert.deepEqual(rows, [
    { user_id: 'user-1', id: 'local', task_data: { id: 'local', title: '电脑数据' }, updated_at: NOW, deleted_at: null },
    { user_id: 'user-1', id: 'remote-only', task_data: null, updated_at: NOW, deleted_at: NOW },
  ])
})

test('remote tombstones remove only the matching task', () => {
  let state = createSyncState('user-1')
  state.records.a = { hash: JSON.stringify({ id: 'a', title: 'A' }), updatedAt: NOW, deletedAt: null }
  state.records.b = { hash: JSON.stringify({ id: 'b', title: 'B' }), updatedAt: NOW, deletedAt: null }
  const result = mergeRemoteRows([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], state, [{ id: 'a', task_data: null, updated_at: '2026-09-28T10:03:00.000Z', deleted_at: '2026-09-28T10:03:00.000Z' }])
  assert.deepEqual(result.tasks, [{ id: 'b', title: 'B' }])
})

test('clearing uploaded mutations preserves later pending changes', () => {
  const state = createSyncState('user-1')
  state.pending = { a: { operation: 'upsert' }, b: { operation: 'delete' } }
  assert.deepEqual(Object.keys(clearPending(state, ['a']).pending), ['b'])
})
