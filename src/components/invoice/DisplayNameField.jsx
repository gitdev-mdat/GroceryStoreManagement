import { NAME_PLAN } from '../../lib/displayNameLifecycle'

// One compact line under the invoice description in the review table:
//   - known product with a name: shows that name (nothing to do),
//   - new product / product without a name: editable friendly name,
//   - no reliable name: empty field marked "Tên cần kiểm tra" (optional).
// The original description above it is what gets matched and stored as
// product_name; this field only sets display_name.
export default function DisplayNameField({ item, naming, onChange }) {
  if (!naming) return null
  if (naming.plan === NAME_PLAN.KEEP_EXISTING) {
    if (!naming.existingName) return null
    return (
      <p className="mt-1 px-1 text-xs text-slate-500 break-words" data-testid="display-name-existing">
        Đang hiển thị: <span className="font-medium text-slate-700">{naming.existingName}</span>
      </p>
    )
  }
  const needsReview = naming.plan === NAME_PLAN.SOURCE_NAME && naming.needsReview
  if (naming.plan === NAME_PLAN.SOURCE_NAME && !needsReview && item._display_name_edited !== true) return null
  const value = item._display_name_edited === true ? item._display_name ?? '' : naming.name ?? ''
  return (
    <label className="mt-1.5 block px-1" data-testid="display-name-field">
      <span className={`mb-1 block text-xs ${needsReview ? 'font-medium text-amber-700' : 'text-slate-500'}`}>
        {needsReview ? 'Tên cần kiểm tra' : 'Tên hiển thị'}
      </span>
      <input
        type="text"
        value={value}
        maxLength={120}
        placeholder={needsReview ? 'Tên dễ hiểu (không bắt buộc)' : ''}
        onChange={event => onChange(event.target.value)}
        className="h-9 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-sm text-slate-800 outline-none focus:border-[#1e3a5f]/40 focus:bg-white"
      />
    </label>
  )
}
