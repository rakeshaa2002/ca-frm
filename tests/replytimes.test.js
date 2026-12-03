import test from 'node:test'
import assert from 'node:assert/strict'
import { replyTimes } from '../src/domain/comms.js'

const msg = (at, direction, more = {}) => ({ at, direction, status: 'sent', ...more })

test('reply time runs from the first unanswered client message to our reply', () => {
  assert.deepEqual(replyTimes([msg(10, 'in'), msg(20, 'in'), msg(50, 'out'), msg(60, 'in'), msg(70, 'out')]), [40, 10])
})

test('automatic and failed messages are not replies, and an open wait is not counted', () => {
  assert.deepEqual(replyTimes([msg(10, 'in'), msg(20, 'out', { auto: true }), msg(30, 'out', { status: 'failed' }), msg(45, 'out'), msg(60, 'in')]), [35])
})
