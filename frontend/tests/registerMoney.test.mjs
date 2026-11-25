import test from 'node:test'
import assert from 'node:assert/strict'
import { sumKopecks, formatKopecks } from '../src/registerMoney.ts'

test('formats exact kopecks at the safe integer limit', () => {
  const formatted = formatKopecks(9007199254740991)
  assert.match(formatted, /,91\s*₽$/u)
  assert.equal(formatKopecks(30), '0,30 ₽')
})

test('sums and validates API minor units', () => {
  assert.equal(sumKopecks([10, 20, 1234]), 1264)
  assert.equal(sumKopecks([]), 0)
  assert.equal(sumKopecks([Number.MAX_SAFE_INTEGER]), Number.MAX_SAFE_INTEGER)
  for (const values of [[1.1], [NaN], [Infinity], [-1], [Number.MAX_SAFE_INTEGER + 1], [Number.MAX_SAFE_INTEGER, 1]]) {
    assert.throws(() => sumKopecks(values), /сумма/i)
  }
})
