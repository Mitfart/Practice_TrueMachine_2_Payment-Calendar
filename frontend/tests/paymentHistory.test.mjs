import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('loads a payment history through the authenticated HTTP seam', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' })
  const originalFetch = globalThis.fetch
  const originalStorage = globalThis.localStorage
  try {
    globalThis.localStorage = { getItem: () => 'test-token' }
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), '/api/payments/42/history')
      assert.equal(init.headers.get('Authorization'), 'Bearer test-token')
      return new Response(JSON.stringify([{ id: 7, payment_id: 42, company_id: 1, actor_id: 3, event: 'moved', before: { payment_date: '2026-06-10' }, after: { payment_date: '2026-06-11', amount_kopecks: '9007199254740993' }, comment: null, created_at: '2026-06-01T10:00:00Z' }]))
    }
    const { paymentCalendarApi } = await server.ssrLoadModule('/src/apiFacade.ts')
    const history = await paymentCalendarApi.getPaymentHistory('42')
    assert.equal(history[0].event, 'moved')
    assert.equal(history[0].actor_id, 3)
    assert.equal(history[0].after.payment_date, '2026-06-11')
    assert.equal(history[0].after.amount_kopecks, '9007199254740993')
  } finally {
    globalThis.fetch = originalFetch
    globalThis.localStorage = originalStorage
    await server.close()
  }
})
