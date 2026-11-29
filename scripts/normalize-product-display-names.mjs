#!/usr/bin/env node

import { createClient } from '@supabase/supabase-js'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  DISPLAY_NAME_BATCH_SIZE,
  DISPLAY_NAME_WRITE_ALLOWLIST,
  buildDisplayNameManifest,
  fetchAllCatalogProducts,
  hasSameDisplayNameIdentity,
  manifestIdentity,
} from '../src/lib/displayNameNormalization.js'
import { filterByExactProductIdentity } from '../src/lib/productIdentityGuard.js'
import { manifestCsv, researchSourcesCsv } from '../src/lib/manifestCsv.js'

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

export function validateWriteTarget(env = process.env) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  if (!url) throw new Error('Set SUPABASE_URL to the intended non-production database.')
  let parsedUrl
  try { parsedUrl = new URL(url) } catch { throw new Error('SUPABASE_URL is not a valid URL.') }

  const host = parsedUrl.hostname.toLowerCase()
  const isLocal = ['localhost', '127.0.0.1', '::1', 'kong', 'rest'].includes(host)
  const projectMatch = host.match(/^([a-z0-9]+)\.supabase\.co$/u)
  const actualProjectRef = isLocal ? 'local' : projectMatch?.[1]
  const expectedProjectRef = String(env.DISPLAY_NAME_TARGET_PROJECT_REF || '').trim()
  const environment = String(env.DISPLAY_NAME_ENVIRONMENT || '').trim().toLowerCase()
  const allowedEnvironments = new Set(['local', 'development', 'staging', 'preview', 'test'])

  if (!actualProjectRef) throw new Error('Target must use a recognized Supabase project URL or a local Supabase URL.')
  if (!expectedProjectRef || expectedProjectRef !== actualProjectRef) {
    throw new Error(`Target project mismatch: URL resolves to ${actualProjectRef}, but DISPLAY_NAME_TARGET_PROJECT_REF is not an exact match.`)
  }
  if (!allowedEnvironments.has(environment)) {
    throw new Error('Set DISPLAY_NAME_ENVIRONMENT to local, development, staging, preview, or test. Production is never allowed.')
  }
  if ((actualProjectRef === 'local') !== (environment === 'local')) {
    throw new Error('Local targets must use DISPLAY_NAME_ENVIRONMENT=local; hosted targets must use a non-production environment.')
  }
  if (actualProjectRef !== 'local') {
    const productionProjectRef = String(env.DISPLAY_NAME_PRODUCTION_PROJECT_REF || '').trim()
    if (!productionProjectRef) throw new Error('Set DISPLAY_NAME_PRODUCTION_PROJECT_REF so hosted write targets can be checked against production.')
    if (expectedProjectRef === productionProjectRef) throw new Error('Refusing writes to the configured production Supabase project.')
  }

  return { project_ref: actualProjectRef, environment }
}

function validateProposedDisplayName(value, productId) {
  if (typeof value !== 'string') throw new Error(`INVALID_PROPOSED_DISPLAY_NAME:${productId}:expected_text`)
  const name = value.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  if (!name) throw new Error(`INVALID_PROPOSED_DISPLAY_NAME:${productId}:empty`)
  if (/[\u0000-\u001f\u007f]/u.test(name)) throw new Error(`INVALID_PROPOSED_DISPLAY_NAME:${productId}:control_character`)
  if ([...name].length > 200) throw new Error(`INVALID_PROPOSED_DISPLAY_NAME:${productId}:too_long`)
  return name
}

function validateManifestCatalog(rows, products) {
  const rowById = new Map()
  for (const row of rows.filter(candidate => candidate?.product_id && candidate.status !== 'PRODUCT_NOT_FOUND')) {
    if (rowById.has(row.product_id)) throw new Error(`DUPLICATE_MANIFEST_PRODUCT_ID:${row.product_id}`)
    rowById.set(row.product_id, row)
  }
  const currentById = new Map(products.map(product => [product.id, product]))
  const missing = [...rowById.keys()].filter(id => !currentById.has(id))
  const added = [...currentById.keys()].filter(id => !rowById.has(id))
  const changed = [...rowById].filter(([id, row]) => !hasSameDisplayNameIdentity(currentById.get(id), manifestIdentity(row))).map(([id]) => id)
  if (missing.length || added.length || changed.length || currentById.size !== rowById.size) {
    throw new Error(`CATALOG_CHANGED_SINCE_SNAPSHOT:missing=${missing.length};added=${added.length};identity_changed=${changed.length}`)
  }
  return rowById
}

function reportJson(report) { return `${JSON.stringify(report, null, 2)}\n` }

async function initializeReport(filePath, report) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, reportJson(report), { encoding: 'utf8', flag: 'wx' })
}

async function persistReport(filePath, report) {
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporaryPath, reportJson(report), { encoding: 'utf8', flag: 'wx' })
  await rename(temporaryPath, filePath)
}

async function readJson(filePath) {
  return JSON.parse((await readFile(filePath, 'utf8')).replace(/^\uFEFF/u, ''))
}

function mergeReviewedOverrides(recommendations, overrides) {
  const overrideById = new Map()
  const overrideByName = new Map()
  for (const override of overrides) {
    if (override?.product_id) {
      if (overrideById.has(override.product_id)) throw new Error('Reviewed overrides must contain unique product_id values.')
      overrideById.set(override.product_id, override)
      continue
    }
    if (!override?.expected_product_name || overrideByName.has(override.expected_product_name)) {
      throw new Error('Name-based reviewed overrides must contain unique exact expected_product_name values.')
    }
    overrideByName.set(override.expected_product_name, override)
  }
  const appliedIds = new Set()
  const merged = recommendations.map(recommendation => {
    const override = overrideById.get(recommendation.product_id) || overrideByName.get(recommendation.expected_product_name)
    if (!override) return recommendation
    if (override.expected_product_name !== recommendation.expected_product_name) {
      throw new Error(`Reviewed override source name mismatch: ${recommendation.product_id}`)
    }
    appliedIds.add(recommendation.product_id)
    return { ...recommendation, ...override }
  })
  for (const productId of overrideById.keys()) {
    if (!appliedIds.has(productId)) {
      throw new Error(`Reviewed override product_id is absent from recommendations: ${productId}`)
    }
  }
  for (const productName of overrideByName.keys()) {
    if (!recommendations.some(recommendation => recommendation.expected_product_name === productName)) {
      throw new Error(`Reviewed override source name is absent from recommendations: ${productName}`)
    }
  }
  return merged
}

async function writeManifest(outDir, rows) {
  await mkdir(outDir, { recursive: true })
  const jsonPath = path.join(outDir, 'product-display-name-manifest.json')
  const csvPath = path.join(outDir, 'product-display-name-manifest.csv')
  const sourcesPath = path.join(outDir, 'research-sources.csv')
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
    identity_guard_version: 2,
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
  await writeFile(sourcesPath, researchSourcesCsv(rows), 'utf8')
  const manualPath = path.join(outDir, 'manual-review.json')
  const nonProductPath = path.join(outDir, 'non-products.json')
  const duplicatePath = path.join(outDir, 'potential-duplicate-identities.json')
  const collisionPath = path.join(outDir, 'display-name-collisions.json')
  await writeFile(manualPath, `${JSON.stringify({ products_inspected: rows.length, rows: manualReview }, null, 2)}\n`, 'utf8')
  await writeFile(nonProductPath, `${JSON.stringify({ products_inspected: rows.length, rows: nonProducts }, null, 2)}\n`, 'utf8')
  await writeFile(duplicatePath, `${JSON.stringify({ products_inspected: rows.length, groups: duplicateIdentities }, null, 2)}\n`, 'utf8')
  await writeFile(collisionPath, `${JSON.stringify({ products_inspected: rows.length, groups: displayNameCollisions }, null, 2)}\n`, 'utf8')
  return { jsonPath, csvPath, sourcesPath, manualPath, nonProductPath, duplicatePath, collisionPath, counts, categories }
}

function filterByExpectedDisplayName(query, value) {
  return value == null ? query.is('display_name', null) : query.eq('display_name', value)
}

async function updateDisplayName(client, item, expectedDisplayName, nextDisplayName) {
  let query = filterByExactProductIdentity(
    client.from('products').update({ display_name: nextDisplayName }),
    item.expected_identity,
  )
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
  const overridesPaths = options.overrides
    ? [path.resolve(options.overrides)]
    : [
        path.resolve('docs/product-display-name-verified-overrides.json'),
        path.resolve('docs/product-display-name-reviewed-overrides.json'),
      ]
  for (const overridesPath of overridesPaths) {
    try {
      const content = await readJson(overridesPath)
      const overrides = Array.isArray(content) ? content : content.recommendations || []
      recommendations = mergeReviewedOverrides(recommendations, overrides)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  const rows = buildDisplayNameManifest(products, recommendations)
  const outDir = path.resolve(options['out-dir'] || 'artifacts/product-display-name-normalization')
  const files = await writeManifest(outDir, rows)
  process.stdout.write(`${JSON.stringify({ product_count: products.length, display_name_column_available: displayNameColumnAvailable, ...files }, null, 2)}\n`)
}

export async function runApply(options, client) {
  if (process.env.DISPLAY_NAME_WRITES_APPROVED !== '1') {
    throw new Error('Applying changes requires DISPLAY_NAME_WRITES_APPROVED=1 after migration approval and deployment.')
  }
  const target = validateWriteTarget()
  if (!options.manifest) throw new Error('Pass --manifest with a reviewed dry-run JSON manifest.')
  const content = await readJson(path.resolve(options.manifest))
  if (content.identity_guard_version !== 2) {
    throw new Error('Manifest identity guard is outdated. Regenerate it with dry-run before applying.')
  }
  const rows = Array.isArray(content) ? content : content.rows
  if (!Array.isArray(rows)) throw new Error('Manifest must contain a rows array.')
  const products = await fetchAllCatalogProducts(client)
  if (products.displayNameAvailable === false) throw new Error('The display_name column is missing. Apply the reviewed schema migration before updates.')
  const manifestRowsById = validateManifestCatalog(rows, products)
  const productById = new Map(products.map(product => [product.id, product]))
  const conflicts = []
  const planned = []
  for (const row of rows.filter(row => row.status === 'READY' && row.confidence === 'HIGH')) {
    const proposedDisplayName = validateProposedDisplayName(row.proposed_display_name, row.product_id)
    const current = productById.get(row.product_id)
    const expectedIdentity = manifestIdentity(manifestRowsById.get(row.product_id))
    if ((current.display_name ?? null) !== (row.existing_display_name ?? null)) {
      if (String(current.display_name ?? '').trim() === proposedDisplayName) continue
      conflicts.push({ product_id: row.product_id, reason: 'DISPLAY_NAME_CHANGED_SINCE_REVIEW' })
      continue
    }
    if (String(current.display_name ?? '').trim() && current.display_name !== proposedDisplayName) {
      conflicts.push({ product_id: row.product_id, reason: 'MANUAL_DISPLAY_NAME_WOULD_BE_OVERWRITTEN' })
      continue
    }
    if (current.display_name === proposedDisplayName) continue
    planned.push({
      product_id: current.id,
      expected_identity: expectedIdentity,
      previous_display_name: current.display_name ?? null,
      applied_display_name: proposedDisplayName,
      before: current,
    })
  }
  const timestamp = new Date().toISOString().replaceAll(':', '-')
  const backupPath = path.resolve(options.backup || path.join('artifacts', `product-display-name-backup-${timestamp}.json`))
  const reportPath = path.resolve(options.report || (planned.length ? `${backupPath}.report.json` : path.join('artifacts', `product-display-name-apply-report-${timestamp}.json`)))
  const report = {
    operation: 'apply',
    status: planned.length ? 'PREPARED' : 'NO_CHANGES',
    started_at: new Date().toISOString(),
    completed_at: planned.length ? null : new Date().toISOString(),
    target_project_ref: target.project_ref,
    target_environment: target.environment,
    products_inspected: products.length,
    planned_count: planned.length,
    updated_product_ids: [],
    verified_product_ids: [],
    skipped_conflicts: conflicts,
    in_flight_product_id: null,
    verified_batches: 0,
    backup: planned.length ? backupPath : null,
    error: null,
  }
  if (!planned.length) {
    await initializeReport(reportPath, report)
    process.stdout.write(`${JSON.stringify({ ...report, report: reportPath }, null, 2)}\n`)
    return
  }

  await mkdir(path.dirname(backupPath), { recursive: true })
  await writeFile(backupPath, `${JSON.stringify({
    operation: 'product-display-name-normalization',
    identity_guard_version: 2,
    created_at: new Date().toISOString(),
    target_project_ref: target.project_ref,
    writable_columns: DISPLAY_NAME_WRITE_ALLOWLIST,
    items: planned.map(({ before, ...item }) => item),
  }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
  await initializeReport(reportPath, report)

  try {
    for (let offset = 0; offset < planned.length; offset += DISPLAY_NAME_BATCH_SIZE) {
      const batch = planned.slice(offset, offset + DISPLAY_NAME_BATCH_SIZE)
      for (const item of batch) {
        report.in_flight_product_id = item.product_id
        await persistReport(reportPath, report)
        const after = await updateDisplayName(client, item, item.previous_display_name, item.applied_display_name)
        if (!after) throw new Error(`EXPECTED_VALUES_CHANGED:${item.product_id}`)
        report.updated_product_ids.push(item.product_id)
        report.in_flight_product_id = null
        await persistReport(reportPath, report)
        ensureUnchanged(item.before, after)
      }
      const ids = batch.map(item => item.product_id)
      const { data, error } = await client.from('products').select(PRODUCT_FIELDS).in('id', ids)
      if (error) throw error
      const verified = new Map((data || []).map(product => [product.id, product]))
      for (const item of batch) {
        const product = verified.get(item.product_id)
        if (!product || product.display_name !== item.applied_display_name) {
          throw new Error(`BATCH_VERIFY_FAILED:${item.product_id}`)
        }
        ensureUnchanged(item.before, product)
      }
      report.verified_product_ids.push(...ids)
      report.verified_batches += 1
      await persistReport(reportPath, report)
    }

    const afterProducts = await fetchAllCatalogProducts(client)
    const afterById = new Map(afterProducts.map(product => [product.id, product]))
    if (afterProducts.displayNameAvailable === false || afterProducts.length !== products.length || afterById.size !== products.length) {
      throw new Error(`PRODUCT_COUNT_CHANGED:${products.length}->${afterProducts.length}`)
    }
    for (const product of products) {
      const after = afterById.get(product.id)
      if (!hasSameDisplayNameIdentity(after, manifestIdentity(manifestRowsById.get(product.id)))) {
        throw new Error(`PRODUCT_IDENTITY_CHANGED_DURING_APPLY:${product.id}`)
      }
    }
    report.status = conflicts.length ? 'COMPLETED_WITH_SKIPS' : 'COMPLETED'
    report.completed_at = new Date().toISOString()
    await persistReport(reportPath, report)
    process.stdout.write(`${JSON.stringify({ ...report, updated: report.updated_product_ids.length, report: reportPath }, null, 2)}\n`)
  } catch (error) {
    report.status = report.updated_product_ids.length ? 'PARTIAL_FAILURE' : 'FAILED'
    report.completed_at = new Date().toISOString()
    report.error = error.message || String(error)
    await persistReport(reportPath, report)
    throw new Error(`${report.error}; execution report: ${reportPath}; rollback backup: ${backupPath}`)
  }
}

export async function runRollback(options, client) {
  if (process.env.DISPLAY_NAME_WRITES_APPROVED !== '1') {
    throw new Error('Rollback writes require DISPLAY_NAME_WRITES_APPROVED=1.')
  }
  const target = validateWriteTarget()
  if (!options.backup) throw new Error('Pass --backup with the backup file from the apply run.')
  const backup = await readJson(path.resolve(options.backup))
  if (backup.identity_guard_version !== 2) {
    throw new Error('Backup identity guard is outdated. Use a backup created by the current apply script.')
  }
  if (!Array.isArray(backup.items)) throw new Error('Backup must contain an items array.')
  if (JSON.stringify(backup.writable_columns) !== JSON.stringify(DISPLAY_NAME_WRITE_ALLOWLIST)) {
    throw new Error('Backup writable_columns must contain display_name only.')
  }
  if (backup.target_project_ref && backup.target_project_ref !== target.project_ref) {
    throw new Error('Backup target project does not match the selected database project.')
  }
  for (const item of backup.items) {
    if (!item?.product_id || item.product_id !== item.expected_identity?.id) throw new Error('Backup item has an invalid stable product ID.')
    if (!item.expected_identity || !item.applied_display_name || typeof item.applied_display_name !== 'string') {
      throw new Error(`Backup item has an invalid applied name: ${item.product_id || 'unknown'}`)
    }
    if (item.previous_display_name != null && typeof item.previous_display_name !== 'string') {
      throw new Error(`Backup item has an invalid previous name: ${item.product_id}`)
    }
  }
  const catalog = await fetchAllCatalogProducts(client)
  if (catalog.displayNameAvailable === false) throw new Error('The display_name column is missing. Rollback requires the reviewed schema migration.')
  const backupPath = path.resolve(options.backup)
  const reportPath = path.resolve(options.report || `${backupPath}.rollback-report.json`)
  const report = {
    operation: 'rollback',
    status: 'RUNNING',
    started_at: new Date().toISOString(),
    completed_at: null,
    target_project_ref: target.project_ref,
    target_environment: target.environment,
    backup: backupPath,
    backup_item_count: backup.items.length,
    restored_product_ids: [],
    already_restored_product_ids: [],
    skipped_conflicts: [],
    in_flight_product_id: null,
    verified_batches: 0,
    error: null,
  }
  await initializeReport(reportPath, report)
  try {
    for (let offset = 0; offset < backup.items.length; offset += DISPLAY_NAME_BATCH_SIZE) {
      const batch = backup.items.slice(offset, offset + DISPLAY_NAME_BATCH_SIZE)
      for (const item of batch) {
        const { data: current, error } = await client.from('products').select(PRODUCT_FIELDS).eq('id', item.product_id).maybeSingle()
        if (error) throw error
        if (!current) {
          report.skipped_conflicts.push({ product_id: item.product_id, reason: 'PRODUCT_MISSING' })
          await persistReport(reportPath, report)
          continue
        }
        if (!hasSameDisplayNameIdentity(current, item.expected_identity)) {
          report.skipped_conflicts.push({ product_id: item.product_id, reason: 'PRODUCT_IDENTITY_CHANGED_AFTER_APPLY' })
          await persistReport(reportPath, report)
          continue
        }
        if (current.display_name === item.previous_display_name) {
          report.already_restored_product_ids.push(item.product_id)
          await persistReport(reportPath, report)
          continue
        }
        if (current.display_name !== item.applied_display_name) {
          report.skipped_conflicts.push({ product_id: item.product_id, reason: 'DISPLAY_NAME_CHANGED_AFTER_APPLY' })
          await persistReport(reportPath, report)
          continue
        }
        report.in_flight_product_id = item.product_id
        await persistReport(reportPath, report)
        const after = await updateDisplayName(client, item, item.applied_display_name, item.previous_display_name)
        if (!after) {
          report.in_flight_product_id = null
          report.skipped_conflicts.push({ product_id: item.product_id, reason: 'ROLLBACK_COMPARE_FAILED' })
          await persistReport(reportPath, report)
          continue
        }
        ensureUnchanged(current, after)
        report.restored_product_ids.push(item.product_id)
        report.in_flight_product_id = null
        await persistReport(reportPath, report)
      }
      const ids = batch.map(item => item.product_id)
      const { data, error } = await client.from('products').select('id, display_name').in('id', ids)
      if (error) throw error
      const verified = new Map((data || []).map(product => [product.id, product]))
      for (const item of batch) {
        const product = verified.get(item.product_id)
        if (!product) continue
        const conflict = report.skipped_conflicts.some(row => row.product_id === item.product_id)
        if (product.display_name !== item.previous_display_name && !conflict) {
          throw new Error(`ROLLBACK_VERIFY_FAILED:${item.product_id}`)
        }
      }
      report.verified_batches += 1
      await persistReport(reportPath, report)
    }
    report.status = report.skipped_conflicts.length ? 'COMPLETED_WITH_SKIPS' : 'COMPLETED'
    report.completed_at = new Date().toISOString()
    await persistReport(reportPath, report)
    process.stdout.write(`${JSON.stringify({ ...report, restored: report.restored_product_ids.length, report: reportPath }, null, 2)}\n`)
  } catch (error) {
    report.status = report.restored_product_ids.length ? 'PARTIAL_FAILURE' : 'FAILED'
    report.completed_at = new Date().toISOString()
    report.error = error.message || String(error)
    await persistReport(reportPath, report)
    throw new Error(`${report.error}; rollback execution report: ${reportPath}; backup: ${backupPath}`)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const client = options.mode === 'dry-run' && options.catalog ? null : requireDatabaseCredentials()
  if (options.mode === 'dry-run') return runDryRun(options, client)
  if (options.mode === 'apply') return runApply(options, client)
  return runRollback(options, client)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write(`${error.message || error}\n`)
    process.exitCode = 1
  })
}
