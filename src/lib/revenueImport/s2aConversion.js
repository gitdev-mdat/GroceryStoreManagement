import { isValidIsoDate, parseVndAmount, normalizeStatementDate, isProtectedReportedS2aDate } from './domain.js'

/** Convert the current positional parser output into archive-only source rows. */
export function mapS2aRowsForArchive(parsedRows = []) {
  const perPage = new Map()
  const records = []
  for (const row of parsedRows) {
    if (!row || row._rejected) continue
    const pageNumber = Number.isInteger(row.pageNumber) && row.pageNumber > 0 ? row.pageNumber : null
    const rowIndex = (perPage.get(pageNumber) || 0) + 1
    perPage.set(pageNumber, rowIndex)
    const taxRate = row.taxRate == null || row.taxRate === '' ? null : Number(String(row.taxRate).replace(',', '.'))
    const displayDate = row.documentDateDisplay || row.saleDateDisplay
    const sourceRow = /^\d+$/.test(String(row.stt ?? '')) ? Number(row.stt) : null
    const amount = parseVndAmount(row.amount)
    records.push({
      record_type: 's2a',
      row_index: rowIndex,
      source_row: sourceRow,
      printed_page_number: pageNumber,
      transaction_date: isValidIsoDate(row.saleDateIso) ? row.saleDateIso : null,
      document_date: normalizeStatementDate(displayDate),
      document_reference: row.voucherNumber || null,
      description: row.description || null,
      category: row.groupName || row.groupCode || null,
      tax_rate: taxRate !== null && Number.isFinite(taxRate) ? taxRate : null,
      amount: amount?.toString() ?? null,
      validation_status: row.status === 'valid' ? 'valid' : 'needs_review',
      uncertain_fields: row.status === 'valid' ? [] : ['sourceRow'],
      raw_fields: {
        parserStatus: row.status || 'needsReview',
        parserReason: row.reason || null,
        rawText: String(row.rawText ?? '').slice(0, 2000),
      },
    })
  }
  return records
}

/** Convert archived S2A rows for internal viewing without touching S1A data. */
export function aggregateArchivedS2a(records = []) {
  const byDate = new Map()
  let excludedRows = 0
  for (const record of records) {
    if (record.record_type !== 's2a') continue
    const amount = parseVndAmount(record.amount)
    if (!isValidIsoDate(record.transaction_date) || amount === null) {
      excludedRows++
      continue
    }
    if (!byDate.has(record.transaction_date)) byDate.set(record.transaction_date, { date: record.transaction_date, amount: 0n, sourceRows: [], needsReview: false })
    const day = byDate.get(record.transaction_date)
    day.amount += amount
    day.sourceRows.push(record.id ?? { page: record.printed_page_number, row: record.row_index })
    if (record.validation_status !== 'valid') day.needsReview = true
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).map(day => ({
    date: day.date,
    originalReportedAmount: day.amount.toString(),
    sourceRows: day.sourceRows,
    status: day.needsReview ? 'needs_review' : 'ready',
    protectedReportedPeriod: isProtectedReportedS2aDate(day.date),
    destination: 'revenue_import_records',
    writesToSalesTickets: false,
  }))
  const total = days.reduce((sum, day) => sum + BigInt(day.originalReportedAmount), 0n)
  return { days, total: total.toString(), excludedRows, writesToSalesTickets: false }
}
