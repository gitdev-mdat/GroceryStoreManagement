export const BANK_STATEMENT_OCR_MODEL = 'gemini-2.5-flash'

export const BANK_STATEMENT_OCR_PROMPT = `Read exactly one page of a Vietnamese bank statement image.

Return only the printed statement page number if it is visible. Read transaction rows from top to bottom. The table columns are date, remark/description, debit (Dr), credit (Cr), running balance, and reference number.

DATA INTEGRITY:
- Do not invent, infer, repair, calculate, or copy a value from another row.
- Return date as DD/MM/YYYY exactly as printed. If unreadable or absent, use null and include "transactionDate" in uncertainFields.
- Return money as a string of digits with no separators, currency symbol, or decimals. Keep every digit exactly. Empty or unreadable cells are null, not zero.
- Debit and credit are separate columns. Do not move an amount between them. Preserve a printed zero as "0".
- Return runningBalance only when printed. Never derive it from the prior row.
- Join a wrapped continuation line into the description of the same visual row. Do not merge adjacent transactions.
- Preserve the description and reference as printed. Do not classify transactions.
- sourceRow is the visible printed row number only; otherwise use null.
- Put field names that are unreadable, missing, or structurally ambiguous in uncertainFields.
- Include every transaction row, including debits. Exclude headers, footers, page totals, and opening/closing balance summaries from transactions.
- If no transaction rows are visible, return an empty transactions array.

This is financial evidence. Accuracy and explicit uncertainty are more important than completing every field.`

export const BANK_STATEMENT_OCR_SCHEMA = {
  type: 'OBJECT',
  properties: {
    printedPageNumber: { type: 'INTEGER', nullable: true },
    transactions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          transactionDate: { type: 'STRING', nullable: true },
          description: { type: 'STRING', nullable: true },
          debit: { type: 'STRING', nullable: true },
          credit: { type: 'STRING', nullable: true },
          runningBalance: { type: 'STRING', nullable: true },
          reference: { type: 'STRING', nullable: true },
          sourceRow: { type: 'INTEGER', nullable: true },
          uncertainFields: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['transactionDate', 'description', 'debit', 'credit', 'runningBalance', 'reference', 'sourceRow', 'uncertainFields'],
      },
    },
  },
  required: ['printedPageNumber', 'transactions'],
}

export function isValidBankStatementImage({ image, mimeType }) {
  return typeof image === 'string'
    && image.length > 0
    && image.length <= 12 * 1024 * 1024
    && image.length % 4 === 0
    && /^[A-Za-z0-9+/]+={0,2}$/.test(image)
    && ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
}

export function parseBankStatementOcrJson(text) {
  if (typeof text !== 'string' || text.length > 2_000_000) throw new Error('INVALID_OCR_SIZE')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('INVALID_OCR_JSON')
  const data = JSON.parse(text.slice(start, end + 1))
  if (!data || !Array.isArray(data.transactions) || data.transactions.length > 500) throw new Error('INVALID_OCR_SHAPE')
  return data
}
