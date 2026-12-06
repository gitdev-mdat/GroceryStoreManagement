import test from 'node:test'
import assert from 'node:assert/strict'
import { scanOutcome } from '../src/lib/visualLookup/scanState.js'

const g = outcome => ({ outcome })

test('scanner state follows the real request phase', () => {
  assert.equal(scanOutcome('idle'), 'idle')
  assert.equal(scanOutcome('processing'), 'processing')
  assert.equal(scanOutcome('error'), 'failed')
})

test('success only when every package has exactly one match', () => {
  assert.equal(scanOutcome('result', [g('MATCH')]), 'success')
  assert.equal(scanOutcome('result', [g('MATCH'), g('MATCH')]), 'success')
  assert.equal(scanOutcome('result', [g('MATCH'), g('CHOOSE')]), 'needs_confirmation')
  assert.equal(scanOutcome('result', [g('MATCH'), g('NOT_FOUND')]), 'needs_confirmation')
})

test('an ambiguous match is never shown as success', () => {
  assert.equal(scanOutcome('result', [g('CHOOSE')]), 'needs_confirmation')
})

test('nothing found', () => {
  assert.equal(scanOutcome('result', []), 'not_found')
  assert.equal(scanOutcome('result', [g('NOT_FOUND'), g('NOT_FOUND')]), 'not_found')
})
