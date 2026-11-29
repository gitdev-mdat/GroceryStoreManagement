function csvCell(value) {
  const text = value == null ? '' : Array.isArray(value) ? value.join('; ') : String(value)
  // Product text is untrusted input; keep spreadsheet software from evaluating formulas.
  const safeText = /^[\s\u0000-\u001f]*[=+\-@]/u.test(text) ? `'${text}` : text
  return `"${safeText.replaceAll('"', '""')}"`
}

export function manifestCsv(rows = []) {
  const fields = [
    'product_id', 'sku', 'original_product_name', 'existing_display_name', 'unit', 'product_status', 'group_key',
    'proposed_display_name', 'category', 'recommendation_method', 'research_source',
    'confidence', 'reason', 'status',
    'potential_conflict_product_ids', 'potential_duplicate_product_ids', 'potential_duplicate_identity',
  ]
  return [fields.join(','), ...rows.map(row => fields.map(field => csvCell(row[field])).join(','))].join('\n') + '\n'
}

export function researchSourcesCsv(rows = []) {
  const byUrl = new Map()
  for (const row of rows) {
    const sources = Array.isArray(row.research_source) ? row.research_source : String(row.research_source ?? '').split(';')
    for (const rawSource of sources) {
      const sourceUrl = String(rawSource ?? '').trim()
      if (!/^https?:\/\//iu.test(sourceUrl)) continue
      if (!byUrl.has(sourceUrl)) byUrl.set(sourceUrl, new Map())
      const products = byUrl.get(sourceUrl)
      if (!products.has(row.product_id)) products.set(row.product_id, new Set())
      if (row.proposed_display_name) products.get(row.product_id).add(String(row.proposed_display_name))
    }
  }
  const fields = ['source_url', 'products_citing_source', 'product_ids', 'proposed_display_names']
  const lines = [...byUrl].sort(([left], [right]) => left.localeCompare(right)).map(([sourceUrl, products]) => {
    const productIds = [...products.keys()].sort()
    const names = [...new Set([...products.values()].flatMap(values => [...values]))].sort()
    return [sourceUrl, productIds.length, productIds.join('; '), names.join('; ')].map(csvCell).join(',')
  })
  return [fields.join(','), ...lines].join('\n') + '\n'
}
