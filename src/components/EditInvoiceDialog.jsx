import { useEffect, useState } from 'react'
import { X, Loader2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import DatePicker from './DatePicker'
import { friendlyInvoiceError, updateInvoiceHeader } from '../lib/invoiceSave'

/**
 * Correct an invoice's header (date, numbers, supplier, total, note).
 * Product lines are not edited here: to fix lines, delete and re-enter the
 * invoice, which keeps price history consistent. Changing the date moves the
 * invoice's price rows to the new date and recalculates current prices.
 */
export default function EditInvoiceDialog({ invoice, onClose, onSaved }) {
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!invoice) { setForm(null); return }
    setError('')
    setForm({
      issue_date: invoice.issue_date || '',
      serial_number: invoice.serial_number || '',
      invoice_number: invoice.invoice_number || '',
      company_name: invoice.suppliers?.company_name || '',
      tax_code: invoice.suppliers?.tax_code || '',
      total_amount: String(Math.round(Number(invoice.total_amount) || 0)),
      notes: invoice.notes || '',
    })
  }, [invoice])

  if (!invoice || !form) return null
  const isVat = invoice.invoice_type === 'VAT'
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    if (!form.issue_date) { setError('Vui lòng chọn ngày hóa đơn.'); return }
    if (isVat && (!form.invoice_number.trim() || !form.tax_code.trim())) {
      setError('Hóa đơn VAT cần có số hóa đơn và mã số thuế người bán.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await updateInvoiceHeader(supabase, invoice.id, {
        ...form,
        total_amount: Number(String(form.total_amount).replace(/\D/g, '')) || 0,
      })
      onSaved?.({ issue_date: form.issue_date })
    } catch (err) {
      setError(friendlyInvoiceError(err))
    } finally {
      setSaving(false)
    }
  }

  const field = 'h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100'
  const label = 'mb-1 block text-sm font-medium text-slate-700'

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="edit-invoice-title" onClick={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <form onSubmit={handleSubmit} className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 shadow-cardLg sm:rounded-2xl sm:p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="edit-invoice-title" className="text-lg font-semibold text-slate-900">Sửa thông tin hóa đơn</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Đóng" className="hk-icon-btn h-10 w-10 border-0"><X size={18} /></button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="col-span-2 sm:col-span-1"><span className={label}>Ngày hóa đơn</span>
            <DatePicker id="edit-invoice-date" aria-label="Ngày hóa đơn" value={form.issue_date} onChange={(value) => setForm(f => ({ ...f, issue_date: value }))} />
          </label>
          <label className="col-span-2 sm:col-span-1"><span className={label}>Tổng tiền (đ)</span>
            <input inputMode="numeric" value={Number(form.total_amount || 0).toLocaleString('vi-VN')} onChange={e => setForm(f => ({ ...f, total_amount: e.target.value.replace(/\D/g, '') }))} className={`${field} text-right tabular-nums`} />
          </label>
          <label><span className={label}>Ký hiệu</span><input value={form.serial_number} onChange={set('serial_number')} className={field} /></label>
          <label><span className={label}>Số hóa đơn</span><input value={form.invoice_number} onChange={set('invoice_number')} className={field} /></label>
          {isVat && (
            <>
              <label className="col-span-2"><span className={label}>Tên người bán</span><input value={form.company_name} onChange={set('company_name')} className={field} /></label>
              <label className="col-span-2"><span className={label}>Mã số thuế người bán</span><input inputMode="numeric" value={form.tax_code} onChange={set('tax_code')} className={field} /></label>
              <p className="col-span-2 -mt-1 text-xs text-slate-500">Đổi MST sẽ gắn hóa đơn với người bán có MST đó (tạo mới nếu chưa có). Tên của người bán đã có không bị đổi.</p>
            </>
          )}
          <label className="col-span-2"><span className={label}>Ghi chú</span><input value={form.notes} onChange={set('notes')} className={field} /></label>
        </div>
        <p className="mt-3 text-xs text-slate-500">Muốn sửa các dòng hàng: xóa hóa đơn rồi nhập lại để giá nhập luôn đúng.</p>
        {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="hk-btn-secondary h-12 flex-1 justify-center">Hủy</button>
          <button type="submit" disabled={saving} className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-brand-600 font-semibold text-white hover:bg-brand-700 disabled:bg-slate-300">
            {saving && <Loader2 size={16} className="animate-spin" />} Lưu thay đổi
          </button>
        </div>
      </form>
    </div>
  )
}
