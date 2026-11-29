function csvCell(value) {
  const text = value == null ? '' : Array.isArray(value) ? value.join('; ') : String(value)
  // Product text is untrusted input; keep spreadsheet software from evaluating formulas.
  const safeText = /^[\s\u0000-\u001f]*[=+\-@]/u.test(text) ? `'${text}` : text
  return `"${safeText.replaceAll('"', '""')}"`
}

export function manifestCsv(rows = []) {
  const fields = [
    'product_id', 'sku', 'original_product_name', 'existing_display_name', 'unit', 'product_status',
    'proposed_display_name', 'category', 'recommendation_method', 'research_source',
    'confidence', 'reason', 'status',
    'potential_conflict_product_ids', 'potential_duplicate_product_ids', 'potential_duplicate_identity',
  ]
  return [fields.join(','), ...rows.map(row => fields.map(field => csvCell(row[field])).join(','))].join('\n') + '\n'
}
