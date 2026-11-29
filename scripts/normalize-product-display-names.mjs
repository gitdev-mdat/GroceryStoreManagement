#!/usr/bin/env node

import { createClient } from '@supabase/supabase-js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import {
  DISPLAY_NAME_BATCH_SIZE,
  DISPLAY_NAME_WRITE_ALLOWLIST,
  buildDisplayNameManifest,
  fetchAllCatalogProducts,
} from '../src/lib/displayNameNormalization.js'
import { manifestCsv } from '../src/lib/manifestCsv.js'

const PRODUCT_FIELDS = 'id, product_code, product_name, display_name, unit, status, group_key'
const UNCHANGED_FIELDS = ['id', 'product_code', 'product_name', 'unit', 'status', 'group_key']

function parseArgs(argv) {
  const [mode = 'dry-run', ...rest] = argv
  const options = { mode }
  for (let i = 0; i < rest.length; i += 1) {
    const key = rest[i]
    if (!key.startsWith('--')) throw new Error(`Unexpected argument: ${key}`)
    const value = rest[i + 1]
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${key}`)
    options[key.slice(2)] = value
    i += 1
  }
  if (!['dry-run', 'apply', 'rollback'].includes(mode)) {
    throw new Error('Usage: normalize-product-display-names.mjs <dry-run|apply|rollback> [--catalog FILE] [--recommendations FILE] [--manifest FILE] [--backup FILE] [--out-dir DIR]')
  }
  return options
}

function requireDatabaseCredentials() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the process environment. Credentials are never read from or written to the manifest.')
  }
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } })
}

async function readJson(filePath) {
  return JSON.parse((await readFile(filePath, 'utf8')).replace(/^\uFEFF/u, ''))
}

async function writeManifest(outDir, rows) {
  await mkdir(outDir, { recursive: true })
  const jsonPath = path.join(outDir, 'product-display-name-manifest.json')
  const csvPath = path.join(outDir, 'product-display-name-manifest.csv')
  const reportGroup = (predicate, relatedField, label, reportType) => {
    const groups = new Map()
    for (const row of rows.filter(predicate)) {
      const ids = [...new Set([row.product_id, ...(row[relatedField] || [])])].sort()
      const key = ids.join('|')
      if (ids.length < 2 || groups.has(key)) continue
      const members = ids.map(id => rows.find(candidate => candidate.product_id === id)).filter(Boolean)
      const units = [...new Set(members.map(member => String(member.unit ?? '').trim()).filter(Boolean))]
      const assessment = reportType === 'identity'
        ? 'POTENTIAL_DUPLICATE_IDENTITY'
        : units.length > 1 ? 'SAME_DISPLAY_LABEL_DIFFERENT_SELLING_UNITS' : 'REPEATED_DISPLAY_LABEL_SAME_UNIT'
      groups.set(key, {
        product_ids: ids,
        category: [...new Set(members.map(member => member.category))],
        assessment,
        selling_units: units,
        products: members.map(({ product_id, sku, original_product_name, proposed_display_name, unit, product_status }) => ({
          product_id, sku, original_product_name, proposed_display_name, unit, product_status,
        })),
        review_note: reportType === 'identity'
          ? `${label} Nguồn hiện tại không có barcode để xác nhận; giữ nguyên từng bản ghi.`
          : units.length > 1
            ? 'Một display name phục vụ nhiều đơn vị bán; đơn vị đã được thể hiện riêng trong manifest nên không tự gộp hoặc chặn.'
            : 'Nhiều product_id dùng cùng nhãn trình bày; so sánh product_name/quy cách trong từng dòng. display_name không phải khóa duy nhất và không tự chặn ghi.',
      })
    }
    return [...groups.values()]
  }
  const manualReview = rows.filter(row => row.status === 'MANUAL_REVIEW').map(({
    product_id, sku, original_product_name, unit, category, research_source, confidence, reason, product_status,
  }) => ({ product_id, sku, original_product_name, unit, category, research_source, confidence, reason, product_status }))
  const nonProducts = rows.filter(row => row.status === 'NON_PRODUCT').map(({
    product_id, sku, original_product_name, unit, reason, product_status,
  }) => ({ product_id, sku, original_product_name, unit, reason, product_status }))
  const duplicateIdentities = reportGroup(row => row.potential_duplicate_identity, 'potential_duplicate_product_ids',
    'Tên gốc và đơn vị bán trùng sau chuẩn hóa ký tự; chỉ là ứng viên trùng danh tính, không gộp/xóa.', 'identity')
  const displayNameCollisions = reportGroup(row => (row.potential_conflict_product_ids || []).length > 0,
    'potential_conflict_product_ids', 'Tên hiển thị lặp hoặc trùng tên gốc sản phẩm khác; giữ nguyên từng product_id và rà soát khác biệt quy cách/đơn vị.', 'display_name')
  const counts = Object.fromEntries([...new Set(rows.map(row => row.status))].map(status => [status, rows.filter(row => row.status === status).length]))
  const categories = Object.fromEntries([...new Set(rows.map(row => row.category))].sort().map(category => [category, rows.filter(row => row.category === category).length]))
  const content = {
    generated_at: new Date().toISOString(),
    totals: { products_inspected: rows.length, by_status: counts, by_category: categories },
    reports: {
      manual_review: manualReview,
      non_products: nonProducts,
      potential_duplicate_identities: duplicateIdentities,
      display_name_collisions: displayNameCollisions,
    },
    rows,
  }
  await writeFile(jsonPath, `${JSON.stringify(content, null, 2)}\n`, 'utf8')
  await writeFile(csvPath, manifestCsv(rows), 'utf8')
  const manualPath = path.join(outDir, 'manual-review.json')
  const nonProductPath = path.join(outDir, 'non-products.json')
  const duplicatePath = path.join(outDir, 'potential-duplicate-identities.json')
  const collisionPath = path.join(outDir, 'display-name-collisions.json')
  await writeFile(manualPath, `${JSON.stringify({ products_inspected: rows.length, rows: manualReview }, null, 2)}\n`, 'utf8')
  await writeFile(nonProductPath, `${JSON.stringify({ products_inspected: rows.length, rows: nonProducts }, null, 2)}\n`, 'utf8')
  await writeFile(duplicatePath, `${JSON.stringify({ products_inspected: rows.length, groups: duplicateIdentities }, null, 2)}\n`, 'utf8')
  await writeFile(collisionPath, `${JSON.stringify({ products_inspected: rows.length, groups: displayNameCollisions }, null, 2)}\n`, 'utf8')
  return { jsonPath, csvPath, manualPath, nonProductPath, duplicatePath, collisionPath, counts, categories }
}

function filterByExpectedDisplayName(query, value) {
  return value == null ? query.is('display_name', null) : query.eq('display_name', value)
}

async function updateDisplayName(client, item, expectedDisplayName, nextDisplayName) {
  let query = client.from('products')
    .update({ display_name: nextDisplayName })
    .eq('id', item.product_id)
    .eq('product_name', item.expected_product_name)
  query = filterByExpectedDisplayName(query, expectedDisplayName)
  const { data, error } = await query.select(PRODUCT_FIELDS).maybeSingle()
  if (error) throw error
  return data
}

function ensureUnchanged(before, after) {
  const changed = UNCHANGED_FIELDS.filter(field => before[field] !== after[field])
  if (changed.length) throw new Error(`UNRELATED_PRODUCT_FIELDS_CHANGED:${before.id}:${changed.join(',')}`)
}

async function runDryRun(options, client) {
  let products
  let displayNameColumnAvailable
  if (options.catalog) {
    const snapshot = await readJson(path.resolve(options.catalog))
    products = Array.isArray(snapshot) ? snapshot : snapshot.products || snapshot.rows
    if (!Array.isArray(products)) throw new Error('Catalog snapshot must be an array or contain a products array.')
    displayNameColumnAvailable = Array.isArray(snapshot)
      ? products.every(product => Object.hasOwn(product, 'display_name'))
      : Boolean(snapshot.display_name_column_available ?? products.every(product => Object.hasOwn(product, 'display_name')))
  } else {
    products = await fetchAllCatalogProducts(client)
    displayNameColumnAvailable = products.displayNameAvailable !== false
  }
  const recommendationsPath = options.recommendations || path.resolve('docs/product-display-name-recommendations.json')
  let recommendations = []
  try {
    const content = await readJson(recommendationsPath)
    recommendations = Array.isArray(content) ? content : content.recommendations || []
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const rows = buildDisplayNameManifest(products, recommendations)
  const outDir = path.resolve(options['out-dir'] || 'artifacts/product-display-name-normalization')
  const files = await writeManifest(outDir, rows)
  process.stdout.write(`${JSON.stringify({ product_count: products.length, display_name_column_available: displayNameColumnAvailable, ...files }, null, 2)}\n`)
}

async function runApply(options, client) {
  if (process.env.DISPLAY_NAME_WRITES_APPROVED !== '1') {
    throw new Error('Applying changes requires DISPLAY_NAME_WRITES_APPROVED=1 after migration approval and deployment.')
  }
  if (!options.manifest) throw new Error('Pass --manifest with a reviewed dry-run JSON manifest.')
  const content = await readJson(path.resolve(options.manifest))
  const rows = Array.isArray(content) ? content : content.rows
  if (!Array.isArray(rows)) throw new Error('Manifest must contain a rows array.')
  const products = await fetchAllCatalogProducts(client)
  if (products.displayNameAvailable === false) throw new Error('The display_name column is missing. Apply the reviewed schema migration before updates.')
  const productById = new Map(products.map(product => [product.id, product]))
  const conflicts = []
  const planned = []
  for (const row of rows.filter(row => row.status === 'READY' && row.confidence === 'HIGH')) {
    const current = productById.get(row.product_id)
    if (!current || current.product_name !== row.original_product_name) {
      conflicts.push({ product_id: row.product_id, reason: 'PRODUCT_MISSING_OR_SOURCE_NAME_CHANGED' })
      continue
    }
    if ((current.display_name ?? null) !== (row.existing_display_name ?? null)) {
      if (String(current.display_name ?? '').trim() === row.proposed_display_name) continue
      conflicts.push({ product_id: row.product_id, reason: 'DISPLAY_NAME_CHANGED_SINCE_REVIEW' })
      continue
    }
    if (String(current.display_name ?? '').trim() && current.display_name !== row.proposed_display_name) {
      conflicts.push({ product_id: row.product_id, reason: 'MANUAL_DISPLAY_NAME_WOULD_BE_OVERWRITTEN' })
      continue
    }
    if (current.display_name === row.proposed_display_name) continue
    planned.push({
      product_id: current.id,
      expected_product_name: current.product_name,
      expected_sku: current.product_code,
      previous_display_name: current.display_name ?? null,
      applied_display_name: row.proposed_display_name,
      before: current,
    })
  }
  if (conflicts.length) process.stderr.write(`Review conflicts (skipped): ${JSON.stringify(conflicts)}\n`)
  if (!planned.length) {
    process.stdout.write('No eligible display_name updates.\n')
    return
  }

  const backupPath = path.resolve(options.backup || path.join('artifacts', `product-display-name-backup-${new Date().toISOString().replaceAll(':', '-')}.json`))
  await mkdir(path.dirname(backupPath), { recursive: true })
  await writeFile(backupPath, `${JSON.stringify({
    operation: 'product-display-name-normalization',
    created_at: new Date().toISOString(),
    writable_columns: DISPLAY_NAME_WRITE_ALLOWLIST,
    items: planned.map(({ before, ...item }) => item),
  }, null, 2)}\n`, 'utf8')

  let updated = 0
  for (let offset = 0; offset < planned.length; offset += DISPLAY_NAME_BATCH_SIZE) {
    const batch = planned.slice(offset, offset + DISPLAY_NAME_BATCH_SIZE)
    for (const item of batch) {
      const after = await updateDisplayName(client, item, item.previous_display_name, item.applied_display_name)
      if (!after) throw new Error(`EXPECTED_VALUES_CHANGED:${item.product_id}; rollback backup: ${backupPath}`)
      ensureUnchanged(item.before, after)
      updated += 1
    }
    const ids = batch.map(item => item.product_id)
    const { data, error } = await client.from('products').select(PRODUCT_FIELDS).in('id', ids)
    if (error) throw error
    const verified = new Map((data || []).map(product => [product.id, product]))
    for (const item of batch) {
      const product = verified.get(item.product_id)
      if (!product || product.display_name !== item.applied_display_name) {
        throw new Error(`BATCH_VERIFY_FAILED:${item.product_id}; rollback backup: ${backupPath}`)
      }
    }
  }

  const afterProducts = await fetchAllCatalogProducts(client)
  if (afterProducts.length !== products.length || new Set(afterProducts.map(product => product.id)).size !== products.length) {
    throw new Error(`PRODUCT_COUNT_CHANGED:${products.length}->${afterProducts.length}; rollback backup: ${backupPath}`)
  }
  process.stdout.write(`${JSON.stringify({ updated, skipped_conflicts: conflicts.length, product_count_before: products.length, product_count_after: afterProducts.length, backup: backupPath }, null, 2)}\n`)
}

async function runRollback(options, client) {
  if (process.env.DISPLAY_NAME_WRITES_APPROVED !== '1') {
    throw new Error('Rollback writes require DISPLAY_NAME_WRITES_APPROVED=1.')
  }
  if (!options.backup) throw new Error('Pass --backup with the backup file from the apply run.')
  const backup = await readJson(path.resolve(options.backup))
  if (!Array.isArray(backup.items)) throw new Error('Backup must contain an items array.')
  const catalog = await fetchAllCatalogProducts(client)
  if (catalog.displayNameAvailable === false) throw new Error('The display_name column is missing. Rollback requires the reviewed schema migration.')
  let restored = 0
  const conflicts = []
  for (let offset = 0; offset < backup.items.length; offset += DISPLAY_NAME_BATCH_SIZE) {
    const batch = backup.items.slice(offset, offset + DISPLAY_NAME_BATCH_SIZE)
    for (const item of batch) {
      const { data: current, error } = await client.from('products').select(PRODUCT_FIELDS).eq('id', item.product_id).maybeSingle()
      if (error) throw error
      if (!current) {
        conflicts.push({ product_id: item.product_id, reason: 'PRODUCT_MISSING' })
        continue
      }
      if (current.product_name !== item.expected_product_name || current.display_name !== item.applied_display_name) {
        if (current.display_name === item.previous_display_name) continue
        conflicts.push({ product_id: item.product_id, reason: 'IDENTITY_OR_DISPLAY_NAME_CHANGED_AFTER_APPLY' })
        continue
      }
      const after = await updateDisplayName(client, item, item.applied_display_name, item.previous_display_name)
      if (!after) {
        conflicts.push({ product_id: item.product_id, reason: 'ROLLBACK_COMPARE_FAILED' })
        continue
      }
      ensureUnchanged(current, after)
      restored += 1
    }
    const ids = batch.map(item => item.product_id)
    const { data, error } = await client.from('products').select('id, display_name').in('id', ids)
    if (error) throw error
    const verified = new Map((data || []).map(product => [product.id, product]))
    for (const item of batch) {
      const product = verified.get(item.product_id)
      if (product && product.display_name !== item.previous_display_name && !conflicts.some(conflict => conflict.product_id === item.product_id)) {
        throw new Error(`ROLLBACK_VERIFY_FAILED:${item.product_id}`)
      }
    }
  }
  process.stdout.write(`${JSON.stringify({ restored, conflicts }, null, 2)}\n`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const client = options.mode === 'dry-run' && options.catalog ? null : requireDatabaseCredentials()
  if (options.mode === 'dry-run') return runDryRun(options, client)
  if (options.mode === 'apply') return runApply(options, client)
  return runRollback(options, client)
}

main().catch(error => {
  process.stderr.write(`${error.message || error}\n`)
  process.exitCode = 1
})
