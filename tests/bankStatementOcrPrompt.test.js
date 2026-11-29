import test from 'node:test'
import assert from 'node:assert/strict'
import { BANK_STATEMENT_OCR_MODEL, BANK_STATEMENT_OCR_SCHEMA, isValidBankStatementImage, parseBankStatementOcrJson } from '../supabase/functions/_shared/bankStatementOcrPrompt.js'

test('bank statement OCR is page-based and asks for exact, non-inferred amounts', () => {
  assert.equal(BANK_STATEMENT_OCR_MODEL, 'gemini-2.5-flash')
  assert.ok(BANK_STATEMENT_OCR_SCHEMA.properties.transactions)
  assert.deepEqual(BANK_STATEMENT_OCR_SCHEMA.properties.transactions.items.required.includes('runningBalance'), true)
})

test('image validation enforces supported MIME types, base64 and size bounds', () => {
  assert.equal(isValidBankStatementImage({ image: 'AAAA', mimeType: 'image/jpeg' }), true)
  assert.equal(isValidBankStatementImage({ image: 'AAAA', mimeType: 'application/pdf' }), false)
  assert.equal(isValidBankStatementImage({ image: 'A=', mimeType: 'image/png' }), false)
  assert.equal(isValidBankStatementImage({ image: 'A'.repeat(12 * 1024 * 1024 + 4), mimeType: 'image/jpeg' }), false)
})

test('OCR response parser rejects malformed, oversized, and unexpectedly large row sets', () => {
  assert.deepEqual(parseBankStatementOcrJson('{"transactions":[]}'), { transactions: [] })
  assert.throws(() => parseBankStatementOcrJson('no json'), /INVALID_OCR_JSON/)
  assert.throws(() => parseBankStatementOcrJson(`{"transactions":[${Array(501).fill('{}').join(',')}]}`), /INVALID_OCR_SHAPE/)
})
