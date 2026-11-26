import test from 'node:test'
import assert from 'node:assert/strict'
import { createHttpAdapter, createAuthSession, logoutSession, watchSessionChanges, createTokenStore } from '../src/httpAdapter.ts'

test('each tab sends its own token and never clears another tab’s newer token', () => {
  let shared = 'A'
  const store = createTokenStore(() => shared, (value) => { shared = value }, () => { shared = null })
  assert.equal(store.get(), 'A')
  shared = 'B'
  assert.equal(store.get(), 'A')
  store.clear()
  assert.equal(shared, 'B')
  assert.equal(store.get(), null)
  store.set('C')
  assert.equal(shared, 'C')
  store.invalidate()
  assert.equal(store.get(), null)
  assert.equal(shared, 'C')
})

test('session storage changes invalidate local state and unsubscribe cleanly', () => {
  const target = new EventTarget()
  const storage = {}
  let changes = 0
  const stop = watchSessionChanges(target, storage, 'token', () => { changes++ })
  const emit = (key, area) => { const event = new Event('storage'); Object.assign(event, { key, storageArea: area }); target.dispatchEvent(event) }
  emit('unrelated', storage)
  emit('token', {})
  assert.equal(changes, 0)
  emit('token', storage)
  emit(null, storage)
  assert.equal(changes, 2)
  stop()
  emit('token', storage)
  assert.equal(changes, 2)
})

test('late authentication cannot overwrite a newer login or restore a logged-out token', async () => {
  let token = null; let finishA; let finishC
  const auth = createAuthSession((value) => { token = value })
  const a = auth.login(() => new Promise((resolve) => { finishA = resolve }))
  await auth.login(async () => ({ token: 'B' }))
  finishA({ token: 'A' })
  await assert.rejects(a)
  assert.equal(token, 'B')
  const c = auth.login(() => new Promise((resolve) => { finishC = resolve }))
  auth.invalidate()
  token = null
  finishC({ token: 'C' })
  await assert.rejects(c)
  assert.equal(token, null)
})

test('logout clears local credentials even when the server fails', async () => {
  let current = 'A'
  const logout = logoutSession(() => current, () => { current = null }, async () => { throw Error('offline') }, () => {})
  assert.equal(current, null)
  await assert.rejects(logout, /offline/)
  assert.equal(current, null)
})

test('late logout cannot delete credentials from a new login', async () => {
  let current = 'A'; let finish
  const logout = logoutSession(() => current, () => { current = null }, () => new Promise((resolve) => { finish = resolve }), () => {})
  assert.equal(current, null)
  current = 'B'
  finish()
  await logout
  assert.equal(current, 'B')
})

test('downloads a blob using the same authenticated transport', async () => {
  let headers
  const api = createHttpAdapter('/api', () => 'token', () => {}, async (_url, init) => {
    headers = init.headers
    return new Response('date,amount\n', { status: 200, headers: { 'Content-Type': 'text/csv' } })
  })
  const blob = await api.blob('/registries/1/export')
  assert.equal(await blob.text(), 'date,amount\n')
  assert.equal(headers.get('Authorization'), 'Bearer token')
})

test('sends JSON requests with bearer token and returns parsed response', async () => {
  let request
  const online = []
  const api = createHttpAdapter('/api', () => 'secret', (value) => online.push(value), async (url, init) => {
    request = { url, init }
    return new Response(JSON.stringify({ id: 42 }), { status: 200 })
  })

  assert.deepEqual(await api('/accounts', { method: 'POST', body: '{"name":"Cash"}' }), { id: 42 })
  assert.equal(request.url, '/api/accounts')
  assert.equal(request.init.headers.get('Accept'), 'application/json')
  assert.equal(request.init.headers.get('Content-Type'), 'application/json')
  assert.equal(request.init.headers.get('Authorization'), 'Bearer secret')
  assert.equal(request.init.body, '{"name":"Cash"}')
  assert.deepEqual(online, [true])
})

test('preserves validation messages and masks other server failures', async () => {
  for (const [status, body, message] of [
    [422, { message: 'Некорректные данные' }, 'Некорректные данные'],
    [422, { message: 123 }, 'Ошибка сервера'],
    [500, { message: 'private' }, 'Ошибка сервера'],
  ]) {
    const online = []
    const api = createHttpAdapter('/api', () => null, (value) => online.push(value), async () =>
      new Response(JSON.stringify(body), { status }))
    await assert.rejects(api('/test'), { message })
    assert.deepEqual(online, [])
  }
  const api = createHttpAdapter('/api', () => null, () => {}, async () => new Response('not json', { status: 422 }))
  await assert.rejects(api('/test'), { message: 'Ошибка сервера' })
})

test('propagates network errors and marks the backend offline', async () => {
  const failure = new TypeError('network failed')
  const online = []
  const api = createHttpAdapter('/api', () => null, (value) => online.push(value), async () => { throw failure })
  await assert.rejects(api('/test'), (error) => error === failure)
  assert.deepEqual(online, [false])
})

test('handles empty success and leaves multipart content type to fetch', async () => {
  let headers
  const online = []
  const api = createHttpAdapter('/api', () => null, (value) => online.push(value), async (_url, init) => {
    headers = init.headers
    return new Response(null, { status: 204 })
  })
  assert.equal(await api('/upload', { method: 'POST', body: new FormData(), headers: { 'X-Custom': 'yes' } }), undefined)
  assert.equal(headers.get('Content-Type'), null)
  assert.equal(headers.get('Authorization'), null)
  assert.equal(headers.get('X-Custom'), 'yes')
  assert.deepEqual(online, [true])
})
