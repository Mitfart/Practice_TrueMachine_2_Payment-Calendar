import test from 'node:test'
import assert from 'node:assert/strict'
import { createCalendarLoader, createCalendarReload, createSessionRequests } from '../src/calendarLoader.ts'

const deferred = () => { let resolve; let reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const options = { period: '2026-11', periodMode: 'month', customStart: '', customEnd: '', accountId: 'all', isAdmin: false }
const fixture = (getFlows) => {
  const events = []
  const calls = []
  const api = {
    getAccounts: async () => ['accounts'], getCounterparties: async () => ['counterparties'], getCategories: async () => ['categories'], getUsers: async () => ['users'], getFlows,
    getCalendar: async (...args) => { calls.push(args); return ['days'] },
  }
  const loader = createCalendarLoader(api, { clear: () => events.push('clear'), loaded: (data) => events.push(data), invalid: () => events.push('invalid'), failed: () => events.push('failed') })
  return { loader, calls, events }
}

test('session switch clears data and ignores a previous registry response', async () => {
  const pending = deferred(); const events = []
  const session = createSessionRequests(() => pending.promise, { clear: () => events.push('clear'), loaded: (items) => events.push(items), failed: () => events.push('failed') })
  session.change()
  const request = session.loadRegisters()
  session.change()
  pending.resolve(['user A'])
  await request
  assert.deepEqual(events, ['clear', 'clear'])
})

test('a late mutation cannot reload or publish after a session change', async () => {
  const mutation = deferred(); const events = []
  const session = createSessionRequests(async () => [], { clear: () => {}, loaded: () => {}, failed: () => {} })
  session.change()
  const isCurrent = session.capture()
  const done = mutation.promise.then(() => { if (isCurrent()) events.push('reload') }, () => { if (isCurrent()) events.push('error') })
  session.change()
  mutation.resolve()
  await done
  assert.deepEqual(events, [])
})

test('only the newest registry request can publish, including errors', async () => {
  const old = deferred(); const current = deferred(); const events = []
  let count = 0
  const session = createSessionRequests(() => (++count === 1 ? old.promise : current.promise), { clear: () => {}, loaded: (items) => events.push(items), failed: () => events.push('failed') })
  const first = session.loadRegisters(); const second = session.loadRegisters()
  current.resolve(['new'])
  await second
  old.reject(Error('old failure'))
  await first
  assert.deepEqual(events, [['new']])
})

test('a mutation completing after filters change reloads the current selection', async () => {
  const mutation = deferred()
  const { loader, calls, events } = fixture(async () => [])
  const reload = createCalendarReload(loader, options)
  const completed = mutation.promise.then(() => reload.load())
  reload.update({ ...options, period: '2026-12', accountId: '7' })
  await reload.load()
  mutation.resolve()
  await completed
  assert.deepEqual(calls, [
    ['2026-12-01', '2026-12-31', '7', []],
    ['2026-12-01', '2026-12-31', '7', []],
  ])
  assert.equal(events.at(-1).days[0], 'days')
})

test('loads the calendar after flows and publishes one complete snapshot', async () => {
  const flows = deferred()
  const { loader, calls, events } = fixture(() => flows.promise)
  const loading = loader.load(options)
  assert.deepEqual(calls, [])
  flows.resolve(['flows'])
  await loading
  assert.deepEqual(calls, [['2026-11-01', '2026-11-30', 'all', ['flows']]])
  assert.deepEqual(events, ['clear', { accounts: ['accounts'], counterparties: ['counterparties'], categories: ['categories'], users: [], flows: ['flows'], days: ['days'] }])
})

test('only the latest request can publish a result or error', async () => {
  const old = deferred(); const current = deferred()
  let count = 0
  const { loader, events } = fixture(() => (++count === 1 ? old.promise : current.promise))
  const first = loader.load(options)
  const second = loader.load({ ...options, isAdmin: true })
  current.resolve(['new'])
  await second
  old.reject(Error('old failure'))
  await first
  assert.equal(events.length, 3)
  assert.deepEqual(events[2].flows, ['new'])
  assert.deepEqual(events[2].users, ['users'])
})

test('a late successful response cannot replace the latest snapshot', async () => {
  const old = deferred(); const current = deferred()
  let count = 0
  const { loader, events } = fixture(() => (++count === 1 ? old.promise : current.promise))
  const first = loader.load(options)
  const second = loader.load(options)
  current.resolve(['new'])
  await second
  old.resolve(['old'])
  await first
  assert.equal(events.length, 3)
  assert.deepEqual(events[2].flows, ['new'])
})

test('invalid period and invalidation prevent an earlier response from publishing', async () => {
  const pending = deferred()
  const { loader, events, calls } = fixture(() => pending.promise)
  const first = loader.load(options)
  await loader.load({ ...options, period: 'invalid' })
  pending.resolve(['old'])
  await first
  assert.deepEqual(events, ['clear', 'invalid'])
  assert.deepEqual(calls, [])
  const other = deferred()
  const next = fixture(() => other.promise)
  const running = next.loader.load(options)
  next.loader.invalidate()
  other.resolve(['old'])
  await running
  assert.deepEqual(next.events, ['clear'])
})

test('current errors are reported and no partial snapshot is published', async () => {
  const { loader, events } = fixture(async () => { throw Error('network') })
  await loader.load(options)
  assert.deepEqual(events, ['clear', 'failed'])
})

test('week can start on a selected date and cross a month boundary', async () => {
  const { loader, calls } = fixture(async () => [])
  await loader.load({ ...options, period: '', periodMode: 'week', weekStart: '2026-12-29' })
  assert.deepEqual(calls, [['2026-12-29', '2027-01-04', 'all', []]])
})

test('custom and weekly ranges are passed through as before', async () => {
  const { loader, calls, events } = fixture(async () => [])
  await loader.load({ ...options, periodMode: 'week', period: '2026-12' })
  await loader.load({ ...options, periodMode: 'custom', customStart: '2027-01-02', customEnd: '2027-01-04', accountId: '7' })
  await loader.load({ ...options, periodMode: 'custom', customStart: '2027-02-02', customEnd: '2027-01-01' })
  assert.deepEqual(calls, [['2026-12-01', '2026-12-07', 'all', []], ['2027-01-02', '2027-01-04', '7', []]])
  assert.equal(events.at(-1), 'invalid')
})
