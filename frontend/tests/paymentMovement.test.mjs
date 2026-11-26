import test from 'node:test'
import assert from 'node:assert/strict'
import { canMovePayment } from '../src/paymentMovement.ts'

test('only employees and administrators may move draft or approved payments', () => {
  for (const role of ['initiator', 'treasurer', 'admin']) {
    for (const status of ['draft', 'approved']) {
      assert.equal(canMovePayment(role, 'payment', status), true)
    }
  }
  for (const status of ['approval', 'in-register', 'paid', 'rejected', undefined]) {
    assert.equal(canMovePayment('initiator', 'payment', status), false)
  }
  assert.equal(canMovePayment('manager', 'payment', 'approved'), false)
  assert.equal(canMovePayment('initiator', 'income', 'approved'), false)
})
