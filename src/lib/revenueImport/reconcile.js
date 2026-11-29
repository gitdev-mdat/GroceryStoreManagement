import { BANK_CLASSIFICATION, isValidIsoDate, parseVndAmount } from './domain.js'

function asBigInt(value, allowNegative = false) {
  return parseVndAmount(value, { allowNegative })
}

/** One-pass totals. Bank inflows remain separate from confirmed sales receipts. */
export function aggregateBankTransactions(records = []) {
  const byDate = new Map()
  let bankInflows = 0n
  let debits = 0n
  let verifiedSales = 0n
  let cashDepositsAlreadyRecorded = 0n
  let internalTransfers = 0n
  let loansOrCapital = 0n
  let refunds = 0n
  let otherNonSales = 0n
  let unresolvedCredits = 0n
  let unresolvedTransactions = 0

  for (const record of records) {
    if (record?.record_type !== 'bank' || record?.duplicate_of) continue
    const credit = asBigInt(record.credit_amount)
    const debit = asBigInt(record.debit_amount)
    const isValid = record.validation_status === 'valid'
    const date = isValidIsoDate(record.transaction_date) ? record.transaction_date : null
    const classification = record.classification || BANK_CLASSIFICATION.UNCERTAIN
    const salesEligible = isValid
      && date
      && classification === BANK_CLASSIFICATION.SALES
      && record.classification_confirmed_at
      && credit !== null
      && credit > 0n

    if (credit !== null && credit > 0n) bankInflows += credit
    if (debit !== null && debit > 0n) debits += debit
    if (credit !== null && credit > 0n && salesEligible) verifiedSales += credit
    else if (credit !== null && credit > 0n && isValid) {
      if (classification === BANK_CLASSIFICATION.CASH_ALREADY_RECORDED) cashDepositsAlreadyRecorded += credit
      else if (classification === BANK_CLASSIFICATION.INTERNAL_TRANSFER) internalTransfers += credit
      else if (classification === BANK_CLASSIFICATION.LOAN_OR_CAPITAL) loansOrCapital += credit
      else if (classification === BANK_CLASSIFICATION.REFUND) refunds += credit
      else if (classification === BANK_CLASSIFICATION.OTHER_NON_SALES) otherNonSales += credit
      else unresolvedCredits += credit
    } else if (credit !== null && credit > 0n) {
      unresolvedCredits += credit
    }

    if (!isValid || !date || classification === BANK_CLASSIFICATION.UNCERTAIN
      || (classification === BANK_CLASSIFICATION.SALES && !record.classification_confirmed_at)) unresolvedTransactions++
    if (!date) continue
    if (!byDate.has(date)) {
      byDate.set(date, {
        date,
        bankInflows: 0n,
        verifiedSalesReceipts: 0n,
        cashDepositsAlreadyRecorded: 0n,
        internalTransfers: 0n,
        loansOrCapital: 0n,
        refunds: 0n,
        otherNonSalesReceipts: 0n,
        unresolvedCredits: 0n,
        debitTotal: 0n,
        unresolvedTransactionCount: 0,
      })
    }
    const day = byDate.get(date)
    if (credit !== null && credit > 0n) day.bankInflows += credit
    if (debit !== null && debit > 0n) day.debitTotal += debit
    if (salesEligible) day.verifiedSalesReceipts += credit
    else if (credit !== null && credit > 0n && isValid) {
      if (classification === BANK_CLASSIFICATION.CASH_ALREADY_RECORDED) day.cashDepositsAlreadyRecorded += credit
      else if (classification === BANK_CLASSIFICATION.INTERNAL_TRANSFER) day.internalTransfers += credit
      else if (classification === BANK_CLASSIFICATION.LOAN_OR_CAPITAL) day.loansOrCapital += credit
      else if (classification === BANK_CLASSIFICATION.REFUND) day.refunds += credit
      else if (classification === BANK_CLASSIFICATION.OTHER_NON_SALES) day.otherNonSalesReceipts += credit
      else day.unresolvedCredits += credit
    } else if (credit !== null && credit > 0n) {
      day.unresolvedCredits += credit
    }
    if (!isValid || classification === BANK_CLASSIFICATION.UNCERTAIN
      || (classification === BANK_CLASSIFICATION.SALES && !record.classification_confirmed_at)) day.unresolvedTransactionCount++
  }

  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).map(day => Object.fromEntries(
    Object.entries(day).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]),
  ))
  return {
    bankInflows: bankInflows.toString(),
    debitTotal: debits.toString(),
    verifiedSalesReceipts: verifiedSales.toString(),
    cashDepositsAlreadyRecorded: cashDepositsAlreadyRecorded.toString(),
    internalTransfers: internalTransfers.toString(),
    loansOrCapital: loansOrCapital.toString(),
    refunds: refunds.toString(),
    otherNonSalesReceipts: otherNonSales.toString(),
    unresolvedCredits: unresolvedCredits.toString(),
    unresolvedTransactions,
    days,
  }
}

/** Compare independent evidence; this report never proposes a ledger write. */
export function reconcileDailyRevenue({
  bankVerifiedSalesReceipts = 0,
  existingS1aTotal = null,
  reportedS2aTotal = null,
  independentlySupportedCash = null,
} = {}) {
  const bank = asBigInt(bankVerifiedSalesReceipts) ?? 0n
  function optionalAmount(value) {
    if (value === null || value === undefined || value === '') return null
    return asBigInt(value)
  }

  const s1a = optionalAmount(existingS1aTotal)
  const s2a = optionalAmount(reportedS2aTotal)
  const cash = optionalAmount(independentlySupportedCash)
  const s1aDifference = s1a === null ? null : (s1a - bank).toString()
  const s2aDifference = s2a === null ? null : (s2a - bank).toString()
  const status = s1a === null
    ? 'NO_S1A_ENTRY'
    : bank > s1a
      ? 'BANK_SALES_EXCEED_RECORDED_TOTAL'
      : bank === s1a
        ? 'BANK_SALES_EQUAL_RECORDED_TOTAL'
        : 'BANK_SALES_BELOW_RECORDED_TOTAL'

  return {
    status,
    bankVerifiedSalesReceipts: bank.toString(),
    existingS1aTotal: s1a?.toString() ?? null,
    reportedS2aTotal: s2a?.toString() ?? null,
    independentlySupportedCash: cash?.toString() ?? null,
    s1aMinusBankSales: s1aDifference,
    s2aMinusBankSales: s2aDifference,
    cashEvidenceStatus: cash === null ? 'UNKNOWN' : 'SUPPORTED_SEPARATELY',
    requiresOwnerReview: status === 'BANK_SALES_EXCEED_RECORDED_TOTAL'
      || (s1a !== null && s2a !== null && s1a !== s2a),
    writesToSalesTickets: false,
  }
}

function sourceOrder(record) {
  return {
    page: Number(record.printed_page_number ?? record.printedPageNumber),
    row: Number(record.source_row ?? record.sourceRow ?? record.row_index ?? record.rowIndex),
  }
}

function validMovement(record) {
  const debit = asBigInt(record.debit_amount ?? record.debit)
  const credit = asBigInt(record.credit_amount ?? record.credit)
  const balance = asBigInt(record.running_balance ?? record.runningBalance, true)
  if (balance === null || (debit === null && credit === null)) return null
  return { debit: debit ?? 0n, credit: credit ?? 0n, balance }
}

/** Check only adjacent verified rows/pages. Gaps are reported, never bridged. */
export function reconcileRunningBalances(records = [], { verifiedPageNumbers = [], openingBalance = null } = {}) {
  const sorted = [...records].sort((a, b) => {
    const left = sourceOrder(a)
    const right = sourceOrder(b)
    return left.page - right.page || left.row - right.row
  })
  const verified = new Set(verifiedPageNumbers)
  const checks = []
  let previous = null

  for (const current of sorted) {
    const currentPosition = sourceOrder(current)
    const currentMovement = validMovement(current)
    if (!previous) {
      const firstPage = Number.isFinite(currentPosition.page) ? currentPosition.page : null
      if (openingBalance !== null && currentMovement && (firstPage === 1 || (verified.has(firstPage) && verified.size === 1))) {
        const opening = asBigInt(openingBalance, true)
        if (opening !== null) {
          const expected = opening + currentMovement.credit - currentMovement.debit
          checks.push({
            previous: null,
            current: current.id ?? current.row_index ?? current.rowIndex ?? null,
            status: expected === currentMovement.balance ? 'matched' : 'mismatch',
            expectedBalance: expected.toString(),
            actualBalance: currentMovement.balance.toString(),
            reason: 'explicit opening balance',
          })
        }
      }
      previous = { record: current, position: currentPosition, movement: currentMovement }
      continue
    }

    const pageStep = currentPosition.page - previous.position.page
    const rowStep = currentPosition.row - previous.position.row
    const samePageAdjacent = pageStep === 0 && rowStep === 1
    const neighboringPagesVerified = pageStep === 1
      && verified.has(previous.position.page)
      && verified.has(currentPosition.page)
    let status = 'skipped'
    let reason = 'NONCONSECUTIVE_ROWS'
    let expectedBalance = null
    let actualBalance = currentMovement?.balance.toString() ?? null

    if (samePageAdjacent || neighboringPagesVerified) {
      if (!previous.movement || !currentMovement) {
        reason = 'MISSING_AMOUNT_OR_BALANCE'
      } else {
        expectedBalance = (previous.movement.balance + currentMovement.credit - currentMovement.debit).toString()
        status = expectedBalance === currentMovement.balance.toString() ? 'matched' : 'mismatch'
        reason = samePageAdjacent ? 'adjacent rows on page' : 'adjacent verified pages'
      }
    } else if (pageStep > 1) {
      reason = 'MISSING_INTERMEDIATE_PAGE'
    } else if (pageStep === 1) {
      reason = 'PAGE_BOUNDARY_NOT_VERIFIED'
    } else if (pageStep < 0) {
      reason = 'PAGE_NUMBER_UNRESOLVED'
    }

    checks.push({
      previous: previous.record.id ?? previous.record.row_index ?? previous.record.rowIndex ?? null,
      current: current.id ?? current.row_index ?? current.rowIndex ?? null,
      status,
      expectedBalance,
      actualBalance,
      reason,
    })
    previous = { record: current, position: currentPosition, movement: currentMovement }
  }

  return {
    checks,
    mismatchCount: checks.filter(check => check.status === 'mismatch').length,
    skippedCount: checks.filter(check => check.status === 'skipped').length,
  }
}

export async function mapWithConcurrency(items, concurrency, worker, { signal } = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new RangeError('concurrency must be between 1 and 8')
  const result = new Array(items.length)
  let nextIndex = 0
  async function runWorker() {
    while (true) {
      if (signal?.aborted) throw new DOMException('Processing cancelled', 'AbortError')
      const index = nextIndex++
      if (index >= items.length) return
      result[index] = await worker(items[index], index, signal)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runWorker))
  return result
}
