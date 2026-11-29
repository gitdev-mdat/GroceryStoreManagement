import { memo, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, RotateCw } from 'lucide-react'
import { BOOK_FORM, formatMoney, paginateBook } from '../../lib/s1aBook'

// Room kept free on every page so that small differences between the screen
// and the printer's text layout never push a row onto an extra sheet.
const PAGE_SAFETY = 0.97
const NO_LINES = []

function BookHead({ book }) {
  return (
    <>
      <header className="s1a-book-head">
        <div className="s1a-book-owner">
          <p><strong>HỘ, CÁ NHÂN KINH DOANH:</strong> {book.business.name}</p>
          <p>Địa chỉ: {book.business.address}</p>
          <p>Mã số thuế: {book.business.taxCode}</p>
        </div>
        <div className="s1a-book-form">
          <p className="s1a-book-code">{BOOK_FORM.code}</p>
          <p className="s1a-book-legal">{BOOK_FORM.legalLine}</p>
        </div>
      </header>
      <h1 className="s1a-book-title">{BOOK_FORM.title}</h1>
      <p className="s1a-book-sub">Địa điểm kinh doanh: {book.business.location}</p>
      <p className="s1a-book-sub">Kỳ kê khai: {book.period.label}</p>
      <p className="s1a-book-unit">{BOOK_FORM.unit}</p>
    </>
  )
}

function BookTable({ book, lines, stateRow, withTotal, totalText }) {
  return (
    <table className="s1a-book-table">
      <colgroup><col className="w-date" /><col /><col className="w-amount" /></colgroup>
      <thead>
        <tr>{BOOK_FORM.columns.map(c => <th key={c}>{c}</th>)}</tr>
        <tr className="codes">{BOOK_FORM.columnCodes.map(c => <th key={c}>{c}</th>)}</tr>
      </thead>
      <tbody>
        {stateRow}
        {lines.map(line => (
          <tr key={line.date}>
            <td className="c">{line.dateText}</td>
            <td>{line.description}</td>
            <td className="r">{formatMoney(line.amount)}</td>
          </tr>
        ))}
      </tbody>
      {withTotal && (
        <tfoot>
          <tr>
            <td />
            <td className="c"><strong>{BOOK_FORM.totalLabel}</strong></td>
            <td className="r"><strong>{totalText}</strong></td>
          </tr>
        </tfoot>
      )}
    </table>
  )
}

function BookSign({ book }) {
  return (
    <footer className="s1a-book-sign">
      <p className="i">{book.signText}</p>
      <p className="b">{BOOK_FORM.signer}</p>
      <p className="i">{BOOK_FORM.signHint}</p>
      <div className="s1a-book-sign-space" aria-hidden="true" />
    </footer>
  )
}

/**
 * The S1a-HKD book as A4 sheets. The rows are measured once in an off-screen
 * copy at true A4 width and split into pages (header repeated on every page,
 * total + signature kept with the last rows). The printed copy prints exactly
 * these sheets, one per paper page, so the preview shows the real pagination.
 *
 * `state`: 'loading' | 'error' | 'empty' | 'ready'. A state row takes the place
 * of the revenue rows until they are loaded (only "empty" is printed).
 */
function StateRow({ state, onRetry }) {
  if (state === 'empty') return <tr><td colSpan={3} className="state">Kỳ này chưa ghi doanh thu.</td></tr>
  return (
    <tr className="hk-no-print"><td colSpan={3} className="state">
      {state === 'error'
        ? <span className="inline-flex items-center gap-2 text-rose-700">Không tải được doanh thu. <button type="button" className="underline" onClick={onRetry}><RotateCw size={13} className="inline" /> Thử lại</button></span>
        : <span className="inline-flex items-center gap-2 text-slate-500"><Loader2 size={14} className="animate-spin" /> Đang tải…</span>}
    </td></tr>
  )
}

function BookDocument({ book, state, onRetry, onPages }) {
  const measureRef = useRef(null)
  const [pages, setPages] = useState(null)
  const ready = state === 'ready' || state === 'empty'
  const lines = ready ? book.lines : NO_LINES
  const stateRow = state === 'ready' ? null : <StateRow state={state} onRetry={onRetry} />
  const totalText = ready ? formatMoney(book.total) : ''

  useLayoutEffect(() => {
    const root = measureRef.current
    if (!root) return
    const box = el => el.getBoundingClientRect()
    const content = root.querySelector('.s1a-page-content')
    const table = root.querySelector('table')
    const thead = table.tHead
    const rows = [...table.tBodies[0].rows]
    const pageHeight = box(root.querySelector('.s1a-page-probe')).height * PAGE_SAFETY
    const next = paginateBook({
      pageHeight,
      // A state row (loading / empty) sits on the first page like the header.
      headHeight: box(table).top - box(content).top + (stateRow ? box(rows[0]).height : 0),
      theadHeight: box(thead).height,
      rowHeights: rows.slice(stateRow ? 1 : 0).map(r => box(r).height),
      tfootHeight: table.tFoot ? box(table.tFoot).height : 0,
      signHeight: box(content).bottom - box(table).bottom,
    })
    setPages(prev => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }, [book, lines, state]) // eslint-disable-line react-hooks/exhaustive-deps

  const sheets = pages || [[0, lines.length]]
  useLayoutEffect(() => { onPages?.(sheets.length) }, [sheets.length, onPages])

  return (
    <>
      <article className="s1a-book" aria-label={`Sổ S1a-HKD ${book.period.label}`}>
        {sheets.map(([start, end], i) => {
          const last = i === sheets.length - 1
          return (
            <div className="s1a-sheet" key={i}>
              {i > 0 && <p className="s1a-sheet-label hk-no-print" aria-hidden="true">Trang {i + 1}/{sheets.length}</p>}
              <section className="s1a-page" data-page={i + 1} aria-label={`Trang ${i + 1} trên ${sheets.length}`}>
                {i === 0 && <BookHead book={book} />}
                <BookTable book={book} lines={lines.slice(start, end)} stateRow={i === 0 ? stateRow : null} withTotal={last} totalText={totalText} />
                {last && <BookSign book={book} />}
              </section>
            </div>
          )
        })}
      </article>

      {/* Off-screen copy at real A4 size (outside the zoomed viewer), used only to measure the rows. */}
      {createPortal(<div ref={measureRef} className="s1a-measure" aria-hidden="true">
        <div className="s1a-page-probe" />
        <div className="s1a-page-content">
          <BookHead book={book} />
          <BookTable book={book} lines={lines} stateRow={stateRow} withTotal totalText={totalText} />
          <BookSign book={book} />
        </div>
      </div>, document.body)}
    </>
  )
}

export default memo(BookDocument)
