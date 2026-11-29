import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BANK_CLASSIFICATION,
  classifyPdfPages,
  comparePerceptualHashes,
  findTransactionDuplicateCandidates,
  normalizeBankOcrPage,
  normalizeStatementDate,
  parseVndAmount,
  sha256Hex,
  summarizePageCoverage,
} from '../src/lib/revenueImport/domain.js'
import { aggregateBankTransactions, mapWithConcurrency, reconcileDailyRevenue, reconcileRunningBalances } from '../src/lib/revenueImport/reconcile.js'
import { aggregateArchivedS2a, mapS2aRowsForArchive } from '../src/lib/revenueImport/s2aConversion.js'
import { deriveRevenueImportSessionStatus, saveRevenueImportRecords } from '../src/lib/revenueImport/service.js'

test('VND parsing is exact and rejects ambiguous separators and unsafe numbers', () => {
  assert.equal(parseVndAmount('1.234.567').toString(), '1234567')
  assert.equal(parseVndAmount('1234567').toString(), '1234567')
  assert.equal(parseVndAmount('-1.234', { allowNegative: true }).toString(), '-1234')
  assert.equal(parseVndAmount('12,345'), null)
  assert.equal(parseVndAmount('1.234,5'), null)
  assert.equal(parseVndAmount(9007199254740992), null)
})

test('statement dates are parsed strictly and calendar checked', () => {
  assert.equal(normalizeStatementDate('7/3/2026'), '2026-03-07')
  assert.equal(normalizeStatementDate('2026-03-07'), '2026-03-07')
  assert.equal(normalizeStatementDate('31/02/2026'), null)
  assert.equal(normalizeStatementDate('03/07/26'), null)
})

test('PDF pages are classified individually as text, image, or mixed', () => {
  const result = classifyPdfPages([
    { textItems: [{ text: 'Ngày giao dịch' }, { text: 'Số tiền' }, { text: 'Số dư' }, { text: 'Tham chiếu' }], plainText: 'Ngày giao dịch số tiền số dư tham chiếu sao kê' },
    { textItems: [], plainText: '' },
  ])
  assert.equal(result.kind, 'mixed')
  assert.deepEqual(result.pageKinds, ['text', 'image'])
})

test('OCR output is untrusted: missing/invalid values stay null and require review', () => {
  const normalized = normalizeBankOcrPage({ transactions: [
    { transactionDate: '03/03/2026', description: 'Chuyen tien', debit: '0', credit: '1.234.000', runningBalance: '8.234.000', reference: 'REF-1', sourceRow: 12, uncertainFields: [] },
    { transactionDate: '31/02/2026', description: 'Khong ro', debit: '5,000', credit: null, runningBalance: null, uncertainFields: [] },
    { transactionDate: '04/03/2026', description: 'Hai cot', debit: '100', credit: '100', runningBalance: '8.234.100', uncertainFields: [] },
  ] }, { printedPageNumber: 4 })
  assert.equal(normalized.records[0].validation_status, 'valid')
  assert.equal(normalized.records[0].credit_amount, '1234000')
  assert.equal(normalized.records[0].printed_page_number, 4)
  assert.equal(normalized.records[1].transaction_date, null)
  assert.equal(normalized.records[1].credit_amount, null)
  assert.ok(normalized.records[1].uncertain_fields.includes('transactionDate'))
  assert.ok(normalized.records[1].uncertain_fields.includes('amount'))
  assert.equal(normalized.records[2].validation_status, 'needs_review')
  assert.ok(normalized.records[2].uncertain_fields.includes('debitOrCredit'))
})

test('page coverage requires explicit expected count and reports overlaps and gaps', () => {
  const pages = [
    { printed_page_number: 1 },
    { printed_page_number: 3 },
    { printed_page_number: 3 },
    { printed_page_number: null },
  ]
  const known = summarizePageCoverage(pages, 4)
  assert.deepEqual(known.missingPageNumbers, [2, 4])
  assert.deepEqual(known.duplicatePageNumbers, [3])
  assert.equal(known.unnumberedPageCount, 1)
  assert.equal(known.complete, false)
  const unknown = summarizePageCoverage([{ printed_page_number: 1 }, { printed_page_number: 2 }])
  assert.equal(unknown.coverageKnown, false)
  assert.equal(unknown.complete, false)
  assert.equal(unknown.missingPageNumbers, null)
})

test('session status reflects failed uploads and requires explicit complete coverage', () => {
  assert.equal(deriveRevenueImportSessionStatus([], []), 'draft')
  assert.equal(deriveRevenueImportSessionStatus([{ state: 'failed' }], []), 'failed')
  assert.equal(deriveRevenueImportSessionStatus([{ state: 'uploaded' }], []), 'uploading')
  assert.equal(deriveRevenueImportSessionStatus([], [{ printed_page_number: 1, state: 'verified' }]), 'ready')
  assert.equal(deriveRevenueImportSessionStatus(
    [],
    [{ printed_page_number: 1, state: 'verified' }, { printed_page_number: 2, state: 'verified' }],
    2,
  ), 'completed')
  assert.equal(deriveRevenueImportSessionStatus(
    [],
    [{ printed_page_number: 1, state: 'verified' }, { printed_page_number: 3, state: 'verified' }],
    3,
  ), 'ready')
})

test('page image similarity is a review hint, not an automatic discard', () => {
  assert.equal(comparePerceptualHashes('ffffffffffffffff', 'fffffffffffffff7', 1), true)
  assert.equal(comparePerceptualHashes('0000000000000000', 'ffffffffffffffff', 8), false)
  assert.equal(comparePerceptualHashes('invalid', 'invalid'), false)
})

test('transaction duplicate candidates require matching strong row evidence', () => {
  const rows = [
    { id: 'a', transaction_date: '2026-03-03', debit_amount: '0', credit_amount: '50000', running_balance: '250000', reference: 'REF 8', description: 'Chuyen tien ban le' },
    { id: 'b', transaction_date: '2026-03-03', debit_amount: '0', credit_amount: '50000', running_balance: '250000', reference: 'REF 8', description: 'Chuyen tien ban le' },
    { id: 'c', transaction_date: '2026-03-03', debit_amount: '0', credit_amount: '50000', running_balance: '300000', reference: 'REF 9', description: 'Chuyen tien ban le' },
    { id: 'd', transaction_date: '2026-03-03', debit_amount: '0', credit_amount: '50000', running_balance: '250000', reference: 'REF 99', description: 'Nguoi gui khac' },
  ]
  const candidates = findTransactionDuplicateCandidates(rows)
  assert.deepEqual(candidates.map(pair => [pair.first, pair.second]), [['a', 'b']])
  assert.equal(rows.length, 4)
})

test('bank page retry reads back persisted duplicate-review state without duplicating the same logical row', async () => {
  const persisted = [{
    id: 'stored-row',
    page_id: 'page-1',
    row_index: 1,
    record_type: 'bank',
    validation_status: 'needs_review',
    possible_duplicate_of: 'prior-row',
    transaction_date: '2026-03-03',
    debit_amount: '0',
    credit_amount: '50000',
    running_balance: '250000',
    reference: 'REF-8',
    description: 'Chuyen tien ban le',
  }]
  let insertedRows = null
  const client = {
    from(table) {
      assert.equal(table, 'revenue_import_records')
      return {
        select() { return this },
        eq() { return this },
        order() { return this },
        range() { return Promise.resolve({ data: persisted, error: null }) },
        upsert(rows, options) {
          insertedRows = rows
          assert.deepEqual(options, { onConflict: 'page_id,row_index', ignoreDuplicates: true })
          return { select: async () => ({ data: [], error: null }) }
        },
        then(resolve, reject) {
          return Promise.resolve({ data: persisted, error: null }).then(resolve, reject)
        },
      }
    },
  }

  const result = await saveRevenueImportRecords(client, {
    ownerId: 'owner-1',
    sessionId: 'session-1',
    pageId: 'page-1',
    records: [{
      id: 'retry-generated-row',
      record_type: 'bank',
      row_index: 1,
      transaction_date: '2026-03-03',
      description: 'Chuyen tien ban le',
      debit_amount: '0',
      credit_amount: '50000',
      running_balance: '250000',
      reference: 'REF-8',
      validation_status: 'valid',
    }],
  })

  assert.equal(insertedRows[0].possible_duplicate_of, null)
  assert.equal(result.inserted, 0)
  assert.equal(result.records[0].possible_duplicate_of, 'prior-row')
  assert.equal(result.records[0].validation_status, 'needs_review')
})

test('SHA-256 uses the browser-compatible Web Crypto API', async () => {
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('running balances validate adjacent transactions and never bridge a missing page', () => {
  const result = reconcileRunningBalances([
    { id: 'p3-row1', printed_page_number: 3, row_index: 1, debit_amount: '0', credit_amount: '100', running_balance: '140' },
    { id: 'p1-row1', printed_page_number: 1, row_index: 1, debit_amount: '0', credit_amount: '100', running_balance: '100' },
    { id: 'p1-row2', printed_page_number: 1, row_index: 2, debit_amount: '0', credit_amount: '50', running_balance: '160' },
  ], { verifiedPageNumbers: [1, 3] })
  assert.equal(result.checks[0].status, 'mismatch')
  assert.equal(result.checks[0].expectedBalance, '150')
  assert.equal(result.checks[1].status, 'skipped')
  assert.equal(result.checks[1].reason, 'MISSING_INTERMEDIATE_PAGE')
  assert.equal(result.mismatchCount, 1)
})

test('opening balance is checked only when printed and explicitly supplied', () => {
  const rows = [{ id: 'r1', printed_page_number: 1, row_index: 1, debit_amount: '0', credit_amount: '50', running_balance: '150' }]
  assert.equal(reconcileRunningBalances(rows).checks.length, 0)
  const checked = reconcileRunningBalances(rows, { openingBalance: '100' })
  assert.equal(checked.checks[0].status, 'matched')
  assert.equal(checked.checks[0].expectedBalance, '150')
})

test('daily bank totals separate sales, already-recorded cash deposits and other classifications', () => {
  const make = (id, credit, classification, extra = {}) => ({
    id,
    record_type: 'bank',
    transaction_date: '2026-03-03',
    debit_amount: '0',
    credit_amount: String(credit),
    running_balance: '250000',
    validation_status: 'valid',
    classification,
    ...extra,
  })
  const totals = aggregateBankTransactions([
    make('sales', 100, BANK_CLASSIFICATION.SALES, { classification_confirmed_at: '2026-03-04T00:00:00Z' }),
    make('cash', 50, BANK_CLASSIFICATION.CASH_ALREADY_RECORDED),
    make('transfer', 30, BANK_CLASSIFICATION.INTERNAL_TRANSFER),
    make('capital', 20, BANK_CLASSIFICATION.LOAN_OR_CAPITAL),
    make('refund', 10, BANK_CLASSIFICATION.REFUND),
    make('other', 5, BANK_CLASSIFICATION.OTHER_NON_SALES),
    make('uncertain', 40, BANK_CLASSIFICATION.UNCERTAIN),
    make('duplicate', 100, BANK_CLASSIFICATION.SALES, { duplicate_of: 'sales', classification_confirmed_at: '2026-03-04T00:00:00Z' }),
  ])
  assert.equal(totals.bankInflows, '255')
  assert.equal(totals.debitTotal, '0')
  assert.equal(totals.verifiedSalesReceipts, '100')
  assert.equal(totals.cashDepositsAlreadyRecorded, '50')
  assert.equal(totals.internalTransfers, '30')
  assert.equal(totals.loansOrCapital, '20')
  assert.equal(totals.refunds, '10')
  assert.equal(totals.otherNonSalesReceipts, '5')
  assert.equal(totals.unresolvedCredits, '40')
  assert.equal(totals.days[0].verifiedSalesReceipts, '100')
})

test('S1A and reported S2A totals are compared independently without producing a write', () => {
  const result = reconcileDailyRevenue({
    bankVerifiedSalesReceipts: '600',
    existingS1aTotal: '500',
    reportedS2aTotal: '700',
  })
  assert.equal(result.status, 'BANK_SALES_EXCEED_RECORDED_TOTAL')
  assert.equal(result.s1aMinusBankSales, '-100')
  assert.equal(result.s2aMinusBankSales, '100')
  assert.equal(result.independentlySupportedCash, null)
  assert.equal(result.writesToSalesTickets, false)
  assert.equal(result.requiresOwnerReview, true)
})

test('concurrent page workers are bounded while results preserve source order', async () => {
  let active = 0
  let maxActive = 0
  const output = await mapWithConcurrency([4, 3, 2, 1], 2, async (value, index) => {
    active++
    maxActive = Math.max(maxActive, active)
    await new Promise(resolve => setTimeout(resolve, value))
    active--
    return { index, value }
  })
  assert.equal(maxActive, 2)
  assert.deepEqual(output, [
    { index: 0, value: 4 }, { index: 1, value: 3 }, { index: 2, value: 2 }, { index: 3, value: 1 },
  ])
  await assert.rejects(mapWithConcurrency([], 0, async () => {}), /concurrency/)
})

test('S2A archive conversion preserves source rows and returns a separate protected view', () => {
  const mapped = mapS2aRowsForArchive([
    { pageNumber: 2, stt: '10', saleDateIso: '2026-03-01', saleDateDisplay: '01/03/2026', documentDateDisplay: '02/03/2026', voucherNumber: '10/BL', description: 'Bán lẻ 1', taxRate: null, amount: 100000, status: 'valid', rawText: 'source row 10' },
    { pageNumber: 2, stt: null, saleDateIso: '2026-03-01', saleDateDisplay: '01/03/2026', documentDateDisplay: '02/03/2026', voucherNumber: '11/BL', description: 'Bán lẻ 2', taxRate: '1', amount: 50000, status: 'needsReview', rawText: 'source row 11' },
    { _rejected: true },
  ])
  assert.equal(mapped.length, 2)
  assert.equal(mapped[0].row_index, 1)
  assert.equal(mapped[0].source_row, 10)
  assert.equal(mapped[0].tax_rate, null)
  const summary = aggregateArchivedS2a(mapped)
  assert.equal(summary.total, '150000')
  assert.equal(summary.days[0].status, 'needs_review')
  assert.equal(summary.days[0].protectedReportedPeriod, true)
  assert.equal(summary.writesToSalesTickets, false)
})
