import test from 'node:test'
import assert from 'node:assert/strict'
import { moneyKopecks } from '../src/format.ts'
import { createServer } from 'vite'

test('formats signed safe integer kopecks exactly', () => {
  assert.equal(moneyKopecks(Number.MAX_SAFE_INTEGER), '90 071 992 547 409,91 ₽')
  assert.equal(moneyKopecks(-Number.MAX_SAFE_INTEGER), '-90 071 992 547 409,91 ₽')
  assert.equal(moneyKopecks(-1), '-0,01 ₽')
  assert.equal(moneyKopecks(0), '0,00 ₽')
  for (const value of [NaN, Infinity, 1.1, Number.MAX_SAFE_INTEGER + 1, -Number.MAX_SAFE_INTEGER - 1]) assert.throws(() => moneyKopecks(value))
})

test('API preserves exact kopecks for accounts, movements and calendar', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' })
  const originalFetch = globalThis.fetch
  const originalStorage = globalThis.localStorage
  try {
    globalThis.localStorage = { getItem: () => null }
    globalThis.fetch = async (url) => {
      const path = String(url)
      const data = path.includes('/accounts') ? [{ id: 1, name: 'Счёт', opening_balance_kopecks: Number.MAX_SAFE_INTEGER }]
        : path.includes('/payments') ? [{ id: 1, payment_date: '2026-01-01', account_id: 1, counterparty_id: 1, item_id: 1, amount_kopecks: Number.MAX_SAFE_INTEGER }]
        : path.includes('/incomes') ? []
        : { 1: { days: { '2026-01-01': { income: Number.MAX_SAFE_INTEGER, expense: 1, balance: -Number.MAX_SAFE_INTEGER, is_gap: true } } } }
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
    }
    const { paymentCalendarApi } = await server.ssrLoadModule('/src/apiFacade.ts')
    const [account] = await paymentCalendarApi.getAccounts()
    const flows = await paymentCalendarApi.getFlows()
    const [day] = await paymentCalendarApi.getCalendar('2026-01-01', '2026-01-01', 'all', flows)
    assert.equal(account.openingBalanceKopecks, Number.MAX_SAFE_INTEGER)
    assert.equal(flows[0].amountKopecks, Number.MAX_SAFE_INTEGER)
    assert.equal(day.incomeKopecks, Number.MAX_SAFE_INTEGER)
    assert.equal(day.outcomeKopecks, 1)
    assert.equal(day.endBalanceKopecks, -Number.MAX_SAFE_INTEGER)
    assert.equal(moneyKopecks(day.endBalanceKopecks), '-90 071 992 547 409,91 ₽')
    assert.equal(day.flows[0].id, flows[0].id)
    globalThis.fetch = async () => new Response(JSON.stringify({
      1: { days: { '2026-01-01': { income: 0, expense: 0, balance: Number.MAX_SAFE_INTEGER, is_gap: false } } },
      2: { days: { '2026-01-01': { income: 0, expense: 0, balance: 1, is_gap: false } } },
      3: { days: { '2026-01-01': { income: 0, expense: 0, balance: -1, is_gap: true } } },
    }))
    const [netDay] = await paymentCalendarApi.getCalendar('2026-01-01', '2026-01-01', 'all', [])
    assert.equal(netDay.endBalanceKopecks, Number.MAX_SAFE_INTEGER)
    globalThis.fetch = async () => new Response(JSON.stringify({
      1: { days: { '2026-01-01': { income: Number.MAX_SAFE_INTEGER, expense: 0, balance: 0, is_gap: false } } },
      2: { days: { '2026-01-01': { income: 1, expense: 0, balance: 0, is_gap: false } } },
    }))
    await assert.rejects(paymentCalendarApi.getCalendar('2026-01-01', '2026-01-01', 'all', []), /сумма/i)
    globalThis.fetch = async () => new Response(JSON.stringify([{ id: 1, name: 'Счёт', opening_balance_kopecks: -1 }]))
    const [overdrawn] = await paymentCalendarApi.getAccounts()
    assert.equal(overdrawn.openingBalanceKopecks, -1)
    globalThis.fetch = async () => new Response(JSON.stringify([{ id: 1, name: 'Счёт', opening_balance_kopecks: Number.MAX_SAFE_INTEGER + 1 }]))
    await assert.rejects(paymentCalendarApi.getAccounts(), /сумма/i)
    globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).includes('/payments') ? [{ id: 1, payment_date: '2026-01-01', account_id: 1, counterparty_id: 1, item_id: 1, amount_kopecks: Number.MAX_SAFE_INTEGER + 1 }] : []))
    await assert.rejects(paymentCalendarApi.getFlows(), /сумма/i)
  } finally {
    globalThis.fetch = originalFetch
    globalThis.localStorage = originalStorage
    await server.close()
  }
})
