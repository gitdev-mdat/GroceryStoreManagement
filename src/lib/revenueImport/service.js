import { BANK_CLASSIFICATION, IMPORT_PAGE_STATE, findTransactionDuplicateCandidates, normalizeBankOcrPage, sha256Hex, summarizePageCoverage } from './domain.js'
import { aggregateBankTransactions, reconcileDailyRevenue } from './reconcile.js'
import { mapS2aRowsForArchive } from './s2aConversion.js'

export const REVENUE_IMPORT_BUCKET = 'revenue-import-private'
export const MAX_REVENUE_IMPORT_FILE_BYTES = 20 * 1024 * 1024

const PAGE_TRANSITIONS = Object.freeze({
  pending: new Set(['processing', 'extracted', 'failed', 'needs_review']),
  processing: new Set(['extracted', 'validated', 'needs_review', 'failed']),
  extracted: new Set(['validated', 'needs_review', 'failed']),
  validated: new Set(['verified', 'needs_review', 'failed']),
  needs_review: new Set(['processing', 'validated', 'verified', 'failed']),
  failed: new Set(['processing']),
  duplicate_candidate: new Set(['processing', 'needs_review', 'verified']),
  verified: new Set(),
})

function fail(message, code = 'REVENUE_IMPORT_ERROR') {
  const error = new Error(message)
  error.code = code
  return error
}

async function currentUserId(client) {
  const { data, error } = await client.auth.getUser()
  if (error || !data?.user?.id) throw fail('Cần đăng nhập để nhập chứng từ.', 'AUTH_REQUIRED')
  return data.user.id
}

function assertPdf(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new TypeError('Thiếu tệp PDF hợp lệ.')
  if (file.size <= 0 || file.size > MAX_REVENUE_IMPORT_FILE_BYTES) throw fail('Tệp PDF phải có dung lượng từ 1 byte đến 20 MB.', 'FILE_SIZE_INVALID')
  if (file.type && file.type !== 'application/pdf') throw fail('Chỉ nhận tệp PDF.', 'FILE_TYPE_INVALID')
}

/** Create a resumable, owner-scoped import session. */
export async function createRevenueImportSession(client, input) {
  if (!['s2a', 'bank_statement'].includes(input?.importType)) throw new TypeError('importType must be s2a or bank_statement')
  const ownerId = await currentUserId(client)
  const payload = {
    owner_id: ownerId,
    import_type: input.importType,
    label: String(input.label ?? '').trim().slice(0, 120),
    statement_identity: String(input.statementIdentity ?? '').trim().slice(0, 160) || null,
    statement_period_start: input.statementPeriodStart || null,
    statement_period_end: input.statementPeriodEnd || null,
    statement_report_date: input.statementReportDate || null,
    expected_page_count: Number.isInteger(input.expectedPageCount) && input.expectedPageCount > 0 ? input.expectedPageCount : null,
    source_account_reference: String(input.sourceAccountReference ?? '').trim().slice(0, 160) || null,
    status: 'draft',
  }
  const { data, error } = await client.from('revenue_import_sessions').insert(payload).select('*').single()
  if (error) throw error
  return data
}

/**
 * Store the original PDF privately. An exact file already seen by this owner
 * returns its existing session instead of silently creating a second import.
 */
export async function addRevenueImportPdf(client, { sessionId, file }) {
  assertPdf(file)
  const ownerId = await currentUserId(client)
  const digest = await sha256Hex(file)
  const { data: prior, error: priorError } = await client
    .from('revenue_import_files')
    .select('id,session_id,state,display_name,storage_path,created_at')
    .eq('owner_id', ownerId)
    .eq('file_sha256', digest)
    .maybeSingle()
  if (priorError) throw priorError
  if (prior) {
    if (prior.session_id !== sessionId || !['uploading', 'failed'].includes(prior.state)) {
      return { status: 'duplicate_file', file: prior, originalSessionId: prior.session_id }
    }
    const { error: retryUploadError } = await client.storage.from(REVENUE_IMPORT_BUCKET).upload(prior.storage_path, file, {
      contentType: 'application/pdf',
      upsert: true,
    })
    if (retryUploadError) {
      await client.from('revenue_import_files').update({ state: 'failed' }).eq('id', prior.id)
      await refreshRevenueImportSessionStatus(client, sessionId)
      throw retryUploadError
    }
    const { data, error } = await client.from('revenue_import_files')
      .update({ state: 'uploaded' }).eq('id', prior.id).select('*').single()
    if (error) throw error
    await refreshRevenueImportSessionStatus(client, sessionId)
    return { status: 'resumed_upload', file: data }
  }

  const fileId = globalThis.crypto.randomUUID()
  const storagePath = `${ownerId}/${sessionId}/${fileId}.pdf`
  const { data: metadata, error: insertError } = await client
    .from('revenue_import_files')
    .insert({
      id: fileId,
      owner_id: ownerId,
      session_id: sessionId,
      display_name: String(file.name ?? 'chung-tu.pdf').slice(0, 255),
      storage_path: storagePath,
      file_sha256: digest,
      mime_type: 'application/pdf',
      byte_size: file.size,
      state: 'uploading',
    })
    .select('*')
    .single()

  if (insertError) {
    if (insertError.code === '23505') {
      const { data: duplicate } = await client.from('revenue_import_files')
        .select('id,session_id,state,display_name,storage_path,created_at').eq('owner_id', ownerId).eq('file_sha256', digest).maybeSingle()
      if (duplicate) return { status: 'duplicate_file', file: duplicate, originalSessionId: duplicate.session_id }
    }
    throw insertError
  }

  const { error: uploadError } = await client.storage.from(REVENUE_IMPORT_BUCKET).upload(storagePath, file, {
    contentType: 'application/pdf',
    upsert: true,
  })
  if (uploadError) {
    await client.from('revenue_import_files').update({ state: 'failed' }).eq('id', fileId)
    await refreshRevenueImportSessionStatus(client, sessionId)
    throw uploadError
  }

  const { data, error } = await client.from('revenue_import_files')
    .update({ state: 'uploaded' }).eq('id', fileId).select('*').single()
  if (error) throw error
  await refreshRevenueImportSessionStatus(client, sessionId)
  return { status: 'uploaded', file: data }
}

export async function createRevenueImportPageRows(client, { ownerId, sessionId, fileId, pageCount, sourceKind = 'unknown' }) {
  if (!Number.isInteger(pageCount) || pageCount < 1) throw new RangeError('pageCount must be a positive integer')
  const rows = Array.from({ length: pageCount }, (_, index) => ({
    owner_id: ownerId,
    session_id: sessionId,
    file_id: fileId,
    pdf_page_index: index + 1,
    source_kind: sourceKind,
    state: 'pending',
  }))
  const { data, error } = await client.from('revenue_import_pages')
    .upsert(rows, { onConflict: 'file_id,pdf_page_index', ignoreDuplicates: true })
    .select('id,file_id,pdf_page_index,state')
  if (error) throw error
  const { data: allPages, error: pageReadError } = await client.from('revenue_import_pages')
    .select('id,file_id,pdf_page_index,state').eq('file_id', fileId).order('pdf_page_index')
  if (pageReadError) throw pageReadError
  const { error: fileUpdateError } = await client.from('revenue_import_files')
    .update({ page_count: pageCount, state: 'uploaded' }).eq('id', fileId)
  if (fileUpdateError) throw fileUpdateError
  await refreshRevenueImportSessionStatus(client, sessionId)
  return allPages || data || []
}

export function deriveRevenueImportSessionStatus(files = [], pages = [], expectedPageCount = null) {
  if (files.some(file => file.state === 'uploading')) return 'uploading'
  if (pages.length === 0) {
    if (files.length > 0 && files.every(file => file.state === 'failed')) return 'failed'
    return files.length > 0 ? 'uploading' : 'draft'
  }

  const states = pages.map(page => page.state)
  if (states.every(state => state === 'failed')) return 'failed'
  if (files.some(file => file.state === 'failed')
    || states.some(state => ['needs_review', 'duplicate_candidate', 'failed'].includes(state))) return 'needs_review'
  if (states.some(state => ['pending', 'processing', 'extracted'].includes(state))) return 'processing'
  if (states.every(state => state === 'verified')) {
    const coverage = summarizePageCoverage(pages, expectedPageCount)
    return coverage.complete ? 'completed' : 'ready'
  }
  if (states.every(state => ['validated', 'verified'].includes(state))) return 'ready'
  return 'processing'
}

export async function refreshRevenueImportSessionStatus(client, sessionId) {
  const [sessionResult, filesResult, pagesResult] = await Promise.all([
    client.from('revenue_import_sessions').select('id,expected_page_count').eq('id', sessionId).single(),
    client.from('revenue_import_files').select('id,state').eq('session_id', sessionId),
    client.from('revenue_import_pages').select('state,printed_page_number').eq('session_id', sessionId),
  ])
  for (const result of [sessionResult, filesResult, pagesResult]) if (result.error) throw result.error
  const files = filesResult.data || []
  const pages = pagesResult.data || []
  const status = deriveRevenueImportSessionStatus(files, pages, sessionResult.data.expected_page_count)
  const { data, error } = await client.from('revenue_import_sessions')
    .update({ status, last_checkpoint_at: new Date().toISOString() }).eq('id', sessionId).select('*').single()
  if (error) throw error
  return data
}

/** Compare-and-set page checkpoint; verified pages are immutable. */
export async function checkpointRevenueImportPage(client, pageId, next) {
  const { data: current, error: readError } = await client.from('revenue_import_pages')
    .select('id,state,retry_count,updated_at').eq('id', pageId).single()
  if (readError) throw readError
  if (current.state === IMPORT_PAGE_STATE.VERIFIED) throw fail('Trang đã xác minh và không thể ghi đè.', 'PAGE_VERIFIED')
  if (!PAGE_TRANSITIONS[current.state]?.has(next.state)) {
    throw fail(`Không thể chuyển trang từ ${current.state} sang ${next.state}.`, 'PAGE_TRANSITION_INVALID')
  }

  const retry = next.state === IMPORT_PAGE_STATE.PROCESSING && current.state !== IMPORT_PAGE_STATE.PENDING
  const payload = {
    state: next.state,
    printed_page_number: next.printedPageNumber ?? null,
    content_sha256: next.contentSha256 ?? null,
    perceptual_hash: next.perceptualHash ?? null,
    source_kind: next.sourceKind ?? 'unknown',
    extraction_method: next.extractionMethod ?? null,
    ocr_result: next.ocrResult ?? null,
    validation_results: next.validationResults ?? {},
    retry_count: current.retry_count + (retry ? 1 : 0),
    error_code: next.errorCode ?? null,
    error_message: next.errorMessage ? String(next.errorMessage).slice(0, 500) : null,
    processed_at: ['extracted', 'validated', 'needs_review', 'failed', 'verified'].includes(next.state) ? new Date().toISOString() : null,
    verified_at: next.state === IMPORT_PAGE_STATE.VERIFIED ? new Date().toISOString() : null,
  }
  const { data, error } = await client.from('revenue_import_pages').update(payload)
    .eq('id', pageId).eq('state', current.state).eq('updated_at', current.updated_at).neq('state', 'verified')
    .select('*').maybeSingle()
  if (error) throw error
  if (!data) throw fail('Trang vừa được cập nhật ở nơi khác. Tải trạng thái mới rồi thử lại.', 'PAGE_CHECKPOINT_CONFLICT')
  await refreshRevenueImportSessionStatus(client, data.session_id)
  return data
}

function recordPayload(ownerId, sessionId, pageId, record) {
  return {
    id: record.id || globalThis.crypto.randomUUID(),
    owner_id: ownerId,
    session_id: sessionId,
    page_id: pageId,
    record_type: record.record_type,
    row_index: record.row_index,
    source_row: record.source_row ?? null,
    printed_page_number: record.printed_page_number ?? null,
    transaction_date: record.transaction_date ?? null,
    document_date: record.document_date ?? null,
    document_reference: record.document_reference ?? null,
    description: String(record.description ?? '').slice(0, 2000) || null,
    category: record.category ?? null,
    tax_rate: record.tax_rate ?? null,
    amount: record.amount ?? null,
    debit_amount: record.debit_amount ?? null,
    credit_amount: record.credit_amount ?? null,
    running_balance: record.running_balance ?? null,
    reference: record.reference ?? null,
    classification: record.classification || BANK_CLASSIFICATION.UNCERTAIN,
    classification_note: record.classification_note ?? null,
    classification_confirmed_at: record.classification_confirmed_at ?? null,
    validation_status: record.validation_status || 'needs_review',
    uncertain_fields: Array.isArray(record.uncertain_fields) ? record.uncertain_fields : [],
    duplicate_of: record.duplicate_of ?? null,
    possible_duplicate_of: record.possible_duplicate_of ?? null,
    duplicate_reason: record.duplicate_reason ?? null,
    fingerprint: record.fingerprint ?? null,
    raw_fields: record.raw_fields && typeof record.raw_fields === 'object' ? record.raw_fields : {},
  }
}

async function fetchSessionBankRecords(client, sessionId) {
  const pageSize = 1000
  const rows = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('revenue_import_records')
      .select('id,page_id,row_index,transaction_date,description,debit_amount,credit_amount,running_balance,reference,record_type')
      .eq('session_id', sessionId).eq('record_type', 'bank').order('id').range(from, from + pageSize - 1)
    if (error) throw error
    rows.push(...(data || []))
    if ((data || []).length < pageSize) return rows
  }
}

/** Batch insert is idempotent at (page_id,row_index); duplicates remain review candidates. */
export async function saveRevenueImportRecords(client, { ownerId, sessionId, pageId, records }) {
  const incoming = records.map(record => recordPayload(ownerId, sessionId, pageId, record))
  if (!incoming.length) return { inserted: 0, records: [] }
  const isBank = incoming[0].record_type === 'bank'
  if (incoming.some(row => row.record_type !== incoming[0].record_type)) throw new TypeError('A page cannot mix S2A and bank rows.')

  if (isBank) {
    const existing = await fetchSessionBankRecords(client, sessionId)
    // A retry of a partially persisted page is the same logical row, not a
    // second bank transaction. Keep other rows from that page in comparison.
    const retryRows = new Set(incoming.map(row => `${row.page_id}:${row.row_index}`))
    const priorTransactions = existing.filter(row => !retryRows.has(`${row.page_id}:${row.row_index}`))
    const possible = findTransactionDuplicateCandidates([...priorTransactions, ...incoming])
    const newIds = new Set(incoming.map(row => row.id))
    for (const pair of possible) {
      if (!newIds.has(pair.second)) continue
      const row = incoming.find(candidate => candidate.id === pair.second)
      if (!row) continue
      row.possible_duplicate_of = pair.first
      row.duplicate_reason = pair.reason
      row.validation_status = 'needs_review'
      row.classification = BANK_CLASSIFICATION.UNCERTAIN
      row.classification_confirmed_at = null
    }
  }

  const { data, error } = await client.from('revenue_import_records')
    .upsert(incoming, { onConflict: 'page_id,row_index', ignoreDuplicates: true })
    .select('id,page_id,row_index,record_type,validation_status,possible_duplicate_of')
  if (error) throw error
  if (!isBank) return { inserted: data?.length ?? 0, records: data || [] }

  // Upsert with ignoreDuplicates only returns rows inserted in this attempt.
  // Read the full page back so retries retain persisted review/duplicate flags.
  const { data: persisted, error: readError } = await client.from('revenue_import_records')
    .select('id,page_id,row_index,record_type,validation_status,possible_duplicate_of')
    .eq('page_id', pageId).order('row_index')
  if (readError) throw readError
  return { inserted: data?.length ?? 0, records: persisted || data || [] }
}

export async function saveArchivedS2aPage(client, { ownerId, sessionId, pageId, pageNumber, parsedRows }) {
  const pageRecords = mapS2aRowsForArchive(parsedRows)
    .filter(record => pageNumber == null || record.printed_page_number === Number(pageNumber))
  if (pageRecords.some(record => record.record_type !== 's2a')) throw new TypeError('S2A archive rows have an invalid source type.')
  return saveRevenueImportRecords(client, { ownerId, sessionId, pageId, records: pageRecords })
}

async function blobAsBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return globalThis.btoa(binary)
}

export async function requestBankStatementPageOcr(client, { image, mimeType = 'image/jpeg', privacyAcknowledged, signal }) {
  if (privacyAcknowledged !== true) throw fail('Cần xác nhận gửi ảnh sao kê đến dịch vụ OCR bên ngoài.', 'PRIVACY_ACKNOWLEDGEMENT_REQUIRED')
  const base64 = await blobAsBase64(image)
  const { data, error } = await client.functions.invoke('ocr-bank-statement-page', {
    body: { image: base64, mimeType, privacyAcknowledged: true },
    signal,
  })
  if (error) throw error
  if (!data?.data || !Array.isArray(data.data.transactions)) throw fail('OCR trả về dữ liệu không hợp lệ.', 'OCR_RESPONSE_INVALID')
  return data.data
}

/** Render, OCR, persist and checkpoint one page. Re-running a page is idempotent. */
export async function processBankStatementPage(client, { renderer, page, privacyAcknowledged, signal }) {
  if (privacyAcknowledged !== true) throw fail('Cần xác nhận gửi ảnh sao kê đến dịch vụ OCR bên ngoài.', 'PRIVACY_ACKNOWLEDGEMENT_REQUIRED')
  await checkpointRevenueImportPage(client, page.id, { state: IMPORT_PAGE_STATE.PROCESSING, sourceKind: 'image' })
  try {
    const rendered = await renderer.renderPage(page.pdf_page_index, { signal })
    const ocr = await requestBankStatementPageOcr(client, {
      image: rendered.blob,
      mimeType: rendered.mimeType,
      privacyAcknowledged,
      signal,
    })
    const normalized = normalizeBankOcrPage(ocr)
    const ownerId = await currentUserId(client)
    const saved = await saveRevenueImportRecords(client, {
      ownerId,
      sessionId: page.session_id,
      pageId: page.id,
      records: normalized.records.map(record => ({ ...record, printed_page_number: normalized.printedPageNumber })),
    })
    const hasDuplicateCandidate = saved.records.some(record => record.possible_duplicate_of)
    const allRowsValid = normalized.records.length > 0
      && !normalized.truncated
      && normalized.records.every(record => record.validation_status === 'valid')
      && saved.records.length === normalized.records.length
      && saved.records.every(record => record.validation_status === 'valid' && !record.possible_duplicate_of)
      && !hasDuplicateCandidate
    const nextState = allRowsValid ? IMPORT_PAGE_STATE.VALIDATED : IMPORT_PAGE_STATE.NEEDS_REVIEW
    const checkpoint = await checkpointRevenueImportPage(client, page.id, {
      state: nextState,
      printedPageNumber: normalized.printedPageNumber,
      contentSha256: rendered.contentSha256,
      perceptualHash: rendered.perceptualHash,
      sourceKind: 'image',
      extractionMethod: 'gemini_vision',
      ocrResult: ocr,
      validationResults: {
        transactionCount: normalized.records.length,
        validCount: normalized.records.filter(record => record.validation_status === 'valid').length,
        reviewCount: normalized.records.filter(record => record.validation_status !== 'valid').length,
        truncated: normalized.truncated,
        insertedRecordCount: saved.inserted,
        possibleDuplicateCount: saved.records.filter(record => record.possible_duplicate_of).length,
      },
    })
    return { page: checkpoint, records: saved.records, imageMetadata: { width: rendered.width, height: rendered.height, bytes: rendered.bytes } }
  } catch (error) {
    const code = error?.name === 'AbortError' ? 'CANCELLED' : error?.code || 'PAGE_PROCESSING_FAILED'
    await checkpointRevenueImportPage(client, page.id, {
      state: IMPORT_PAGE_STATE.FAILED,
      sourceKind: 'image',
      errorCode: code,
      errorMessage: code === 'CANCELLED' ? 'Đã tạm dừng xử lý trang.' : 'Không xử lý được trang này. Có thể thử lại riêng trang này.',
    })
    throw error
  }
}

export async function createRevenueImportFileSignedUrl(client, storagePath, expiresIn = 300) {
  if (!Number.isInteger(expiresIn) || expiresIn < 30 || expiresIn > 3600) throw new RangeError('expiresIn must be between 30 and 3600 seconds')
  const { data, error } = await client.storage.from(REVENUE_IMPORT_BUCKET).createSignedUrl(storagePath, expiresIn)
  if (error) throw error
  return data.signedUrl
}

export async function listRevenueImportSessions(client, importType = null) {
  let query = client.from('revenue_import_sessions').select('*').order('updated_at', { ascending: false })
  if (importType) query = query.eq('import_type', importType)
  const { data, error } = await query
  if (error) throw error
  return data || []
}

export async function getRevenueImportSessionProgress(client, sessionId) {
  const [sessionResult, filesResult, pagesResult, recordsResult] = await Promise.all([
    client.from('revenue_import_sessions').select('*').eq('id', sessionId).single(),
    client.from('revenue_import_files').select('id,state,page_count').eq('session_id', sessionId),
    client.from('revenue_import_pages').select('id,state,printed_page_number,pdf_page_index').eq('session_id', sessionId),
    client.from('revenue_import_records').select('id,record_type,validation_status,classification').eq('session_id', sessionId),
  ])
  for (const result of [sessionResult, filesResult, pagesResult, recordsResult]) if (result.error) throw result.error
  const files = filesResult.data || []
  const pages = pagesResult.data || []
  const records = recordsResult.data || []
  return {
    session: sessionResult.data,
    counts: {
      files: files.length,
      pages: pages.length,
      processedPages: pages.filter(page => ['extracted', 'validated', 'needs_review', 'failed', 'duplicate_candidate', 'verified'].includes(page.state)).length,
      verifiedPages: pages.filter(page => page.state === 'verified').length,
      failedPages: pages.filter(page => page.state === 'failed').length,
      duplicateCandidatePages: pages.filter(page => page.state === 'duplicate_candidate').length,
      records: records.length,
      recordsNeedingReview: records.filter(record => record.validation_status === 'needs_review' || record.classification === BANK_CLASSIFICATION.UNCERTAIN).length,
      expectedPages: sessionResult.data.expected_page_count,
    },
    files,
    pages,
  }
}

/** Build a stored comparison from independent evidence; no sales_tickets write occurs. */
export async function saveDailyRevenueReconciliation(client, { ownerId, sessionId, date, records, existingS1aTotal, reportedS2aTotal, independentlySupportedCash }) {
  const daily = aggregateBankTransactions(records).days.find(day => day.date === date)
  const report = reconcileDailyRevenue({
    bankVerifiedSalesReceipts: daily?.verifiedSalesReceipts ?? 0,
    existingS1aTotal,
    reportedS2aTotal,
    independentlySupportedCash,
  })
  const statusByCode = {
    NO_S1A_ENTRY: 'no_s1a_entry',
    BANK_SALES_BELOW_RECORDED_TOTAL: 'below_recorded_total',
    BANK_SALES_EQUAL_RECORDED_TOTAL: 'equal_recorded_total',
    BANK_SALES_EXCEED_RECORDED_TOTAL: 'bank_sales_exceed_recorded_total',
  }
  const classifiedNonSales = ['cashDepositsAlreadyRecorded', 'internalTransfers', 'loansOrCapital', 'refunds', 'otherNonSalesReceipts']
    .reduce((sum, key) => sum + BigInt(daily?.[key] ?? '0'), 0n)
  const payload = {
    owner_id: ownerId,
    session_id: sessionId,
    report_date: date,
    bank_inflows: daily?.bankInflows ?? '0',
    verified_bank_sales: report.bankVerifiedSalesReceipts,
    cash_deposits_already_recorded: daily?.cashDepositsAlreadyRecorded ?? '0',
    other_non_sales_receipts: classifiedNonSales.toString(),
    unresolved_credits: daily?.unresolvedCredits ?? '0',
    existing_s1a_total: report.existingS1aTotal,
    reported_s2a_total: report.reportedS2aTotal,
    independently_supported_cash: report.independentlySupportedCash,
    status: report.requiresOwnerReview && report.status !== 'BANK_SALES_EXCEED_RECORDED_TOTAL'
      ? 'needs_review'
      : statusByCode[report.status],
    findings: { ...report, dailyBankTotals: daily || null },
  }
  const { data, error } = await client.from('revenue_reconciliation_records')
    .upsert(payload, { onConflict: 'session_id,report_date' }).select('*').single()
  if (error) throw error
  return data
}
