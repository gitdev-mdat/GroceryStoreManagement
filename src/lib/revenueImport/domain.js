const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const VN_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
const GROUPED_VND = /^-?\d{1,3}(?:\.\d{3})+$/
const PLAIN_VND = /^-?\d+$/

export const BANK_CLASSIFICATION = Object.freeze({
  SALES: 'sales_receipt',
  INTERNAL_TRANSFER: 'internal_transfer',
  CASH_ALREADY_RECORDED: 'cash_deposit_already_recorded',
  LOAN_OR_CAPITAL: 'loan_or_capital',
  REFUND: 'refund',
  OTHER_NON_SALES: 'other_non_sales',
  UNCERTAIN: 'uncertain',
})

export const IMPORT_PAGE_STATE = Object.freeze({
  PENDING: 'pending',
  PROCESSING: 'processing',
  EXTRACTED: 'extracted',
  VALIDATED: 'validated',
  NEEDS_REVIEW: 'needs_review',
  FAILED: 'failed',
  DUPLICATE_CANDIDATE: 'duplicate_candidate',
  VERIFIED: 'verified',
})

export const PROTECTED_REPORTED_S2A_MONTHS = Object.freeze(['2026-01', '2026-02', '2026-03'])

export function isProtectedReportedS2aDate(value) {
  return typeof value === 'string' && PROTECTED_REPORTED_S2A_MONTHS.includes(value.slice(0, 7))
}

/** Parse exact VND text without locale guessing or floating-point arithmetic. */
export function parseVndAmount(value, { allowNegative = false } = {}) {
  if (value === null || value === undefined || value === '') return null
  let text
  if (typeof value === 'bigint') text = value.toString()
  else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null
    text = String(value)
  } else if (typeof value === 'string') text = value.trim()
  else return null

  if (!(PLAIN_VND.test(text) || GROUPED_VND.test(text))) return null
  if (!allowNegative && text.startsWith('-')) return null
  return BigInt(text.replaceAll('.', ''))
}

export function isValidIsoDate(value) {
  const match = ISO_DATE.exec(String(value ?? ''))
  if (!match) return false
  const [, y, m, d] = match
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return date.getUTCFullYear() === Number(y)
    && date.getUTCMonth() === Number(m) - 1
    && date.getUTCDate() === Number(d)
}

export function normalizeStatementDate(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (isValidIsoDate(text)) return text
  const match = VN_DATE.exec(text)
  if (!match) return null
  const [, d, m, y] = match
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return isValidIsoDate(iso) ? iso : null
}

export function classifyPdfPages(pages = [], { minTextItems = 4, minTextChars = 24 } = {}) {
  const pageKinds = pages.map(page => {
    const text = String(page?.plainText ?? page?.textItems?.map(item => item.text ?? item.str ?? '').join(' ') ?? '').trim()
    const itemCount = Array.isArray(page?.textItems)
      ? page.textItems.filter(item => String(item?.text ?? item?.str ?? '').trim()).length
      : 0
    return text.length >= minTextChars && itemCount >= minTextItems ? 'text' : 'image'
  })
  const textPages = pageKinds.filter(kind => kind === 'text').length
  const imagePages = pageKinds.length - textPages
  return {
    kind: textPages === 0 ? 'image' : imagePages === 0 ? 'text' : 'mixed',
    pageKinds,
    textPages,
    imagePages,
  }
}

function addUncertain(list, name) {
  if (!list.includes(name)) list.push(name)
}

/** Validate untrusted OCR output and preserve uncertain values as unresolved. */
export function normalizeBankOcrPage(raw, { printedPageNumber = null } = {}) {
  const rows = Array.isArray(raw?.transactions) ? raw.transactions : []
  const pageNumber = Number.isInteger(printedPageNumber) && printedPageNumber > 0
    ? printedPageNumber
    : Number.isInteger(raw?.printedPageNumber) && raw.printedPageNumber > 0
      ? raw.printedPageNumber
      : null

  const records = rows.slice(0, 500).map((row, index) => {
    const uncertainFields = Array.isArray(row?.uncertainFields)
      ? row.uncertainFields.filter(field => typeof field === 'string').slice(0, 16)
      : []
    const transactionDate = normalizeStatementDate(row?.transactionDate ?? row?.date)
    const debit = parseVndAmount(row?.debit)
    const credit = parseVndAmount(row?.credit)
    const balance = parseVndAmount(row?.runningBalance, { allowNegative: true })
    const description = typeof row?.description === 'string' ? row.description.trim().slice(0, 2000) : ''

    if (!transactionDate) addUncertain(uncertainFields, 'transactionDate')
    if ((row?.debit != null && row?.debit !== '' && debit === null)
      || (row?.credit != null && row?.credit !== '' && credit === null)) {
      addUncertain(uncertainFields, 'amount')
    }
    const hasDebit = debit !== null && debit > 0n
    const hasCredit = credit !== null && credit > 0n
    if (!hasDebit && !hasCredit) addUncertain(uncertainFields, 'debitOrCredit')
    if (hasDebit && hasCredit) addUncertain(uncertainFields, 'debitOrCredit')
    if (balance === null) addUncertain(uncertainFields, 'runningBalance')
    if (!description) addUncertain(uncertainFields, 'description')

    const sourceRow = Number.isInteger(row?.sourceRow) && row.sourceRow > 0 ? row.sourceRow : null
    const reference = typeof row?.reference === 'string' ? row.reference.trim().slice(0, 160) || null : null
    const validationStatus = uncertainFields.length === 0 ? 'valid' : 'needs_review'
    return {
      record_type: 'bank',
      row_index: index + 1,
      source_row: sourceRow,
      transaction_date: transactionDate,
      description,
      debit_amount: debit?.toString() ?? null,
      credit_amount: credit?.toString() ?? null,
      running_balance: balance?.toString() ?? null,
      reference,
      printed_page_number: pageNumber,
      classification: BANK_CLASSIFICATION.UNCERTAIN,
      validation_status: validationStatus,
      uncertain_fields: uncertainFields,
    }
  })

  return {
    printedPageNumber: pageNumber,
    records,
    state: records.length && records.every(row => row.validation_status === 'valid') ? 'validated' : 'needs_review',
    truncated: rows.length > records.length,
  }
}

export function summarizePageCoverage(pages = [], expectedPageCount = null) {
  const pageNumbers = pages
    .map(page => Number(page?.printed_page_number ?? page?.printedPageNumber))
    .filter(page => Number.isInteger(page) && page > 0)
    .sort((a, b) => a - b)
  const seen = new Set()
  const duplicates = []
  for (const number of pageNumbers) {
    if (seen.has(number)) duplicates.push(number)
    else seen.add(number)
  }
  const hasExpectedCount = Number.isInteger(expectedPageCount) && expectedPageCount > 0
  const missing = hasExpectedCount
    ? Array.from({ length: expectedPageCount }, (_, index) => index + 1).filter(number => !seen.has(number))
    : null
  return {
    expectedPageCount: hasExpectedCount ? expectedPageCount : null,
    observedPrintedPages: [...seen],
    missingPageNumbers: missing,
    duplicatePageNumbers: [...new Set(duplicates)],
    unnumberedPageCount: pages.length - pageNumbers.length,
    coverageKnown: hasExpectedCount,
    complete: hasExpectedCount && missing.length === 0 && duplicates.length === 0 && pages.length === seen.size,
  }
}

export function comparePerceptualHashes(left, right, maxDistance = 8) {
  if (typeof left !== 'string' || typeof right !== 'string' || !/^[0-9a-f]+$/i.test(left) || !/^[0-9a-f]+$/i.test(right)) return false
  if (left.length !== right.length || !Number.isInteger(maxDistance) || maxDistance < 0) return false
  let bits = BigInt(`0x${left}`) ^ BigInt(`0x${right}`)
  let distance = 0
  while (bits) {
    distance += Number(bits & 1n)
    if (distance > maxDistance) return false
    bits >>= 1n
  }
  return true
}

function cleanForMatch(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ').trim()
}

/** Return candidate pairs only; no duplicate is removed automatically. */
export function findTransactionDuplicateCandidates(records = []) {
  const buckets = new Map()
  const candidates = []
  for (const record of records) {
    const date = record?.transaction_date ?? record?.transactionDate
    const debit = parseVndAmount(record?.debit_amount ?? record?.debit)?.toString()
    const credit = parseVndAmount(record?.credit_amount ?? record?.credit)?.toString()
    const balance = parseVndAmount(record?.running_balance ?? record?.runningBalance, { allowNegative: true })?.toString()
    const description = cleanForMatch(record?.description)
    const reference = cleanForMatch(record?.reference)
    if (!isValidIsoDate(date) || (debit == null && credit == null) || balance == null || (!description && !reference)) continue
    const key = JSON.stringify([date, debit, credit, balance])
    const matches = buckets.get(key) || []
    for (const prior of matches) {
      const sameReference = reference && prior.reference && reference === prior.reference
      const sameDescription = description && prior.description && description === prior.description
      if (sameReference || sameDescription) candidates.push({ first: prior.id ?? prior.row_index, second: record.id ?? record.row_index, reason: 'matching date, amount, balance and text/reference' })
    }
    matches.push({ id: record.id, row_index: record.row_index, reference, description })
    buckets.set(key, matches)
  }
  return candidates
}

export async function sha256Hex(input) {
  const data = input instanceof ArrayBuffer
    ? input
    : ArrayBuffer.isView(input)
      ? input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength)
      : await input.arrayBuffer()
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}
