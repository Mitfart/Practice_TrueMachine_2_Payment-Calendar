import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMoney } from '../src/parseMoney.ts'

test('converts decimal input to exact kopecks', () => {
  for (const [input, expected] of [['0', 0], ['0.01', 1], ['1,2', 120], ['12.34', 1234], ['00012.30', 1230], ['90071992547409.91', Number.MAX_SAFE_INTEGER]]) {
    assert.equal(parseMoney(input, 0), expected)
  }
})

test('rejects invalid, unsafe and too-small values', () => {
  for (const input of ['', '-1', '1.234', '1e3', '.1', '1.', '90071992547409.92']) {
    assert.throws(() => parseMoney(input, 0))
  }
  assert.throws(() => parseMoney('0', 1))
})
