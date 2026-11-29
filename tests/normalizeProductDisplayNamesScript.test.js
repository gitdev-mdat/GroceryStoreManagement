import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  runApply,
  runRollback,
  validateWriteTarget,
} from '../scripts/normalize-product-display-names.mjs'

function product(id, overrides = {}) {
  return {
    id,
    product_code: `SKU-${id}`,
    product_name: `Tên gốc ${id}`,
    display_name: null,
    unit: 'Gói',
    status: 'ACTIVE',
    group_key: 'Hàng hóa tổng hợp',
    price_marker: `price-${id}`,
    ...overrides,
  }
}

function recommendation(row, proposed) {
  return {
    product_id: row.id,
    sku: row.product_code,
    original_product_name: row.product_name,
    existing_display_name: row.display_name,
    unit: row.unit,
    product_status: row.status,
    group_key: row.group_key,
    proposed_display_name: proposed,
    status: 'READY',
    confidence: 'HIGH',
  }
}

function manifest(rows) {
  return {
    identity_guard_version: 2,
    totals: { products_inspected: rows.length },
    rows,
  }
}

function project(record, fields) {
  if (fields === '*' || !fields) return structuredClone(record)
  return Object.fromEntries(fields.split(',').map(field => field.trim()).filter(field => Object.hasOwn(record, field)).map(field => [field, structuredClone(record[field])]))
}

class FakeQuery {
  constructor(client) {
    this.client = client
    this.action = 'select'
    this.fields = '*'
    this.payload = null
    this.filters = []
  }

  select(fields) { this.fields = fields; return this }
  update(payload) { this.action = 'update'; this.payload = payload; return this }
  eq(field, value) { this.filters.push(['eq', field, value]); return this }
  is(field, value) { this.filters.push(['is', field, value]); return this }
  in(field, values) { this.filters.push(['in', field, values]); return this }
  order() { return this }

  matches(row) {
    return this.filters.every(([operator, field, value]) => (
      operator === 'eq' ? row[field] === value
        : operator === 'is' ? row[field] === value
          : value.includes(row[field])
    ))
  }

  async execute({ from = null, to = null } = {}) {
    let rows = this.client.products.filter(row => this.matches(row)).sort((a, b) => a.id.localeCompare(b.id))
    if (from != null) rows = rows.slice(from, to + 1)
    if (this.action === 'update') {
      const row = rows[0]
      if (!row) return { data: null, error: null }
      if (row.id === this.client.failUpdateForId) return { data: null, error: { message: `simulated write interruption:${row.id}` } }
      this.client.writePayloads.push(structuredClone(this.payload))
      Object.assign(row, structuredClone(this.payload))
      return { data: project(row, this.fields), error: null }
    }
    return { data: rows.map(row => project(row, this.fields)), error: null }
  }

  range(from, to) { return this.execute({ from, to }) }
  async maybeSingle() {
    const result = await this.execute()
    return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data }
  }
  then(resolve, reject) { return this.execute().then(resolve, reject) }
}

class FakeSupabaseClient {
  constructor(products) {
    this.products = structuredClone(products)
    this.writePayloads = []
    this.failUpdateForId = null
  }
  from(table) {
    assert.equal(table, 'products')
    return new FakeQuery(this)
  }
}

function withLocalWriteEnvironment(callback) {
  const keys = [
    'SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
    'DISPLAY_NAME_TARGET_PROJECT_REF', 'DISPLAY_NAME_ENVIRONMENT',
    'DISPLAY_NAME_PRODUCTION_PROJECT_REF', 'DISPLAY_NAME_WRITES_APPROVED',
  ]
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  Object.assign(process.env, {
    SUPABASE_URL: 'http://127.0.0.1:54321',
    DISPLAY_NAME_TARGET_PROJECT_REF: 'local',
    DISPLAY_NAME_ENVIRONMENT: 'local',
    DISPLAY_NAME_PRODUCTION_PROJECT_REF: '',
    DISPLAY_NAME_WRITES_APPROVED: '1',
  })
  delete process.env.VITE_SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  return Promise.resolve().then(callback).finally(() => {
    for (const key of keys) {
      if (saved[key] == null) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })
}

async function setup(t, rows, products) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'display-name-script-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const manifestPath = path.join(directory, 'manifest.json')
  await writeFile(manifestPath, JSON.stringify(manifest(rows)))
  const client = new FakeSupabaseClient(products)
  const backupPath = path.join(directory, 'backup.json')
  const reportPath = path.join(directory, 'report.json')
  return { directory, manifestPath, client, backupPath, reportPath }
}

test('write target guard requires a named non-production environment and exact project ref', () => {
  assert.throws(() => validateWriteTarget({}), /SUPABASE_URL/)
  assert.throws(() => validateWriteTarget({ SUPABASE_URL: 'https://testref.supabase.co' }), /exact match/)
  assert.throws(() => validateWriteTarget({
    SUPABASE_URL: 'https://prodref.supabase.co',
    DISPLAY_NAME_TARGET_PROJECT_REF: 'prodref',
    DISPLAY_NAME_ENVIRONMENT: 'staging',
    DISPLAY_NAME_PRODUCTION_PROJECT_REF: 'prodref',
  }), /production/)
  assert.deepEqual(validateWriteTarget({
    SUPABASE_URL: 'http://localhost:54321',
    DISPLAY_NAME_TARGET_PROJECT_REF: 'local',
    DISPLAY_NAME_ENVIRONMENT: 'local',
  }), { project_ref: 'local', environment: 'local' })
})

test('apply writes display_name only, skips a manually changed name, and rollback restores only its own values', async t => {
  await withLocalWriteEnvironment(async () => {
    const first = product('p1')
    const manuallyNamed = product('p2')
    const { manifestPath, client, backupPath, reportPath } = await setup(t, [
      recommendation(first, 'Bánh dẻo 100g'),
      recommendation(manuallyNamed, 'Bánh dẻo 200g'),
    ], [first, manuallyNamed])
    client.products[1].display_name = 'Tên do cửa hàng sửa'

    await runApply({ manifest: manifestPath, backup: backupPath, report: reportPath, silent: true }, client)
    assert.equal(client.products[0].display_name, 'Bánh dẻo 100g')
    assert.equal(client.products[1].display_name, 'Tên do cửa hàng sửa')
    assert.deepEqual(client.writePayloads, [{ display_name: 'Bánh dẻo 100g' }])
    assert.equal(client.products[0].price_marker, 'price-p1')
    const backup = JSON.parse(await readFile(backupPath, 'utf8'))
    assert.deepEqual(backup.writable_columns, ['display_name'])
    const report = JSON.parse(await readFile(reportPath, 'utf8'))
    assert.equal(report.status, 'COMPLETED_WITH_SKIPS')
    assert.deepEqual(report.updated_product_ids, ['p1'])
    assert.deepEqual(report.skipped_conflicts, [{ product_id: 'p2', reason: 'DISPLAY_NAME_CHANGED_SINCE_REVIEW' }])

    await runRollback({ backup: backupPath, report: path.join(path.dirname(reportPath), 'rollback.json'), silent: true }, client)
    assert.equal(client.products[0].display_name, null)
    assert.equal(client.products[1].display_name, 'Tên do cửa hàng sửa')
    assert.equal(client.products[0].price_marker, 'price-p1')
  })
})

test('partial batch interruption records applied IDs and rollback safely restores only the completed update', async t => {
  await withLocalWriteEnvironment(async () => {
    const first = product('p1')
    const second = product('p2')
    const { manifestPath, client, backupPath, reportPath, directory } = await setup(t, [
      recommendation(first, 'Tên mới 1'),
      recommendation(second, 'Tên mới 2'),
    ], [first, second])
    client.failUpdateForId = 'p2'

    await assert.rejects(runApply({ manifest: manifestPath, backup: backupPath, report: reportPath, silent: true }, client), /execution report.*rollback backup/)
    const applyReport = JSON.parse(await readFile(reportPath, 'utf8'))
    assert.equal(applyReport.status, 'PARTIAL_FAILURE')
    assert.deepEqual(applyReport.updated_product_ids, ['p1'])
    assert.equal(client.products[0].display_name, 'Tên mới 1')
    assert.equal(client.products[1].display_name, null)

    client.failUpdateForId = null
    const rollbackReportPath = path.join(directory, 'rollback-report.json')
    await runRollback({ backup: backupPath, report: rollbackReportPath, silent: true }, client)
    const rollbackReport = JSON.parse(await readFile(rollbackReportPath, 'utf8'))
    assert.equal(rollbackReport.status, 'COMPLETED')
    assert.deepEqual(rollbackReport.restored_product_ids, ['p1'])
    assert.deepEqual(rollbackReport.already_restored_product_ids, ['p2'])
    assert.equal(client.products[0].display_name, null)
    assert.equal(client.products[1].display_name, null)
  })
})

test('catalog identity changes and empty names are rejected before any write', async t => {
  await withLocalWriteEnvironment(async () => {
    const first = product('p1')
    const { manifestPath, client, backupPath, reportPath } = await setup(t, [recommendation(first, 'Tên mới')], [
      first,
      product('new-product'),
    ])
    await assert.rejects(runApply({ manifest: manifestPath, backup: backupPath, report: reportPath, silent: true }, client), /CATALOG_CHANGED_SINCE_SNAPSHOT/)
    assert.equal(client.writePayloads.length, 0)

    const empty = product('p2')
    const invalid = await setup(t, [recommendation(empty, '   ')], [empty])
    await assert.rejects(runApply({ manifest: invalid.manifestPath, backup: invalid.backupPath, report: invalid.reportPath, silent: true }, invalid.client), /INVALID_PROPOSED_DISPLAY_NAME/)
    assert.equal(invalid.client.writePayloads.length, 0)
  })
})
