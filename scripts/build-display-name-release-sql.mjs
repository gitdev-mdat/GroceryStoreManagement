#!/usr/bin/env node
// Builds the reviewed production SQL for the display-name rollout from the
// dry-run manifest produced by scripts/normalize-product-display-names.mjs.
//
// normalize-product-display-names.mjs refuses to write to production by
// design (and needs a service-role key). For production the owner approves
// these generated files instead; they apply exactly the same rules as its
// `apply` mode:
//   - only rows with status READY and confidence HIGH,
//   - only display_name is written,
//   - each row is guarded by its full identity (id, product_code,
//     product_name, unit, status, group_key: NULL compared as NULL),
//   - a row whose display_name is no longer NULL (manual edit) is skipped,
//   - the whole update runs in one transaction and aborts unless the number
//     of updated rows equals the number of rows still eligible.
// The backup JSON uses the same format as the script's own backup, so
// `normalize-product-display-names.mjs rollback --backup` can also read it.
//
// Usage: node scripts/build-display-name-release-sql.mjs <manifest.json> <outDir>
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { manifestIdentity } from '../src/lib/displayNameNormalization.js'

const sqlText = value => value == null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`

export function selectReleaseRows(manifest) {
  if (manifest.identity_guard_version !== 2) throw new Error('Manifest identity guard is outdated. Regenerate it with dry-run.')
  const rows = (manifest.rows || []).filter(row => row.status === 'READY' && row.confidence === 'HIGH')
  const seen = new Set()
  return rows.map(row => {
    const name = String(row.proposed_display_name ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ')
    if (!name || [...name].length > 200 || /[\u0000-\u001f\u007f]/u.test(name)) throw new Error(`INVALID_PROPOSED_DISPLAY_NAME:${row.product_id}`)
    if (seen.has(row.product_id)) throw new Error(`DUPLICATE_MANIFEST_PRODUCT_ID:${row.product_id}`)
    seen.add(row.product_id)
    if (row.existing_display_name != null) throw new Error(`EXISTING_DISPLAY_NAME_IN_MANIFEST:${row.product_id}`)
    return { identity: manifestIdentity(row), name }
  })
}

const valuesList = items => items.map(({ identity: i, name }) =>
  `  (${sqlText(i.id)}::uuid, ${sqlText(i.product_code)}, ${sqlText(i.product_name)}, ${sqlText(i.unit)}, ${sqlText(i.status)}, ${sqlText(i.group_key)}, ${sqlText(name)})`,
).join(',\n')

const guard = `p.id = v.id
    AND p.product_code IS NOT DISTINCT FROM v.product_code
    AND p.product_name IS NOT DISTINCT FROM v.product_name
    AND p.unit IS NOT DISTINCT FROM v.unit
    AND p.status IS NOT DISTINCT FROM v.status
    AND p.group_key IS NOT DISTINCT FROM v.group_key`

export function buildApplySql(items, { label }) {
  return `-- ${label}: apply reviewed display names (${items.length} products).
-- Writes products.display_name only. Requires the display_name migration.
-- Idempotent: rows that already hold the reviewed name are counted as done;
-- rows edited by hand (display_name not NULL and different) are left alone.
BEGIN;

CREATE TEMP TABLE reviewed_display_names (
  id uuid PRIMARY KEY, product_code text, product_name text, unit text, status text, group_key text, display_name text NOT NULL
) ON COMMIT DROP;

INSERT INTO reviewed_display_names (id, product_code, product_name, unit, status, group_key, display_name) VALUES
${valuesList(items)};

DO $$
DECLARE
  v_expected int;
  v_updated int;
  v_done int;
  v_manual int;
  v_identity_changed int;
BEGIN
  SELECT count(*) INTO v_identity_changed FROM reviewed_display_names v
  WHERE NOT EXISTS (SELECT 1 FROM public.products p WHERE ${guard.replaceAll('\n    ', ' ')});
  IF v_identity_changed > 0 THEN
    RAISE EXCEPTION 'CATALOG_CHANGED_SINCE_REVIEW: % products no longer match their reviewed identity', v_identity_changed;
  END IF;

  SELECT count(*) INTO v_done FROM reviewed_display_names v JOIN public.products p ON p.id = v.id WHERE p.display_name = v.display_name;
  SELECT count(*) INTO v_manual FROM reviewed_display_names v JOIN public.products p ON p.id = v.id
    WHERE p.display_name IS NOT NULL AND p.display_name <> v.display_name;
  SELECT count(*) INTO v_expected FROM reviewed_display_names v JOIN public.products p ON p.id = v.id WHERE p.display_name IS NULL;

  UPDATE public.products p
  SET display_name = v.display_name
  FROM reviewed_display_names v
  WHERE ${guard}
    AND p.display_name IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated <> v_expected THEN
    RAISE EXCEPTION 'UPDATE_COUNT_MISMATCH: expected %, updated %', v_expected, v_updated;
  END IF;
  RAISE NOTICE 'display_name: updated %, already applied %, manual edits kept %', v_updated, v_done, v_manual;
END $$;

COMMIT;
`
}

export function buildRollbackSql(items, { label }) {
  return `-- ${label}: rollback of the reviewed display names.
-- Sets display_name back to NULL only where it still holds the exact reviewed
-- value; later manual edits are kept. Identity columns are never written.
BEGIN;

CREATE TEMP TABLE reviewed_display_names (
  id uuid PRIMARY KEY, product_code text, product_name text, unit text, status text, group_key text, display_name text NOT NULL
) ON COMMIT DROP;

INSERT INTO reviewed_display_names (id, product_code, product_name, unit, status, group_key, display_name) VALUES
${valuesList(items)};

UPDATE public.products p
SET display_name = NULL
FROM reviewed_display_names v
WHERE p.id = v.id
  AND p.display_name = v.display_name;

COMMIT;
`
}

export const VERIFY_SQL = `-- Read-only checks after the rollout.
SELECT
  count(*) AS products,
  count(*) FILTER (WHERE display_name IS NOT NULL) AS with_display_name,
  count(*) FILTER (WHERE display_name IS NULL) AS using_original_name
FROM public.products;
`

export const SCHEMA_ROLLBACK_SQL = `-- Last resort, only after the app version that reads display_name is reverted.
-- Removes the column and every display name (manual edits included).
ALTER TABLE public.products DROP COLUMN IF EXISTS display_name;
`

export function buildBackup(items, { createdAt, projectRef }) {
  return {
    operation: 'product-display-name-normalization',
    identity_guard_version: 2,
    created_at: createdAt,
    target_project_ref: projectRef,
    writable_columns: ['display_name'],
    items: items.map(({ identity, name }) => ({
      product_id: identity.id,
      expected_identity: identity,
      previous_display_name: null,
      applied_display_name: name,
    })),
  }
}

async function main() {
  const [manifestPath, outDir] = process.argv.slice(2)
  if (!manifestPath || !outDir) throw new Error('Usage: build-display-name-release-sql.mjs <manifest.json> <outDir>')
  const manifest = JSON.parse(await readFile(path.resolve(manifestPath), 'utf8'))
  const items = selectReleaseRows(manifest)
  const label = `display-name release from manifest generated ${manifest.generated_at}`
  await mkdir(path.resolve(outDir), { recursive: true })
  const migration = await readFile(new URL('../supabase/migrations/20261128151753_add_product_display_name.sql', import.meta.url), 'utf8')
  const files = {
    '01_migration_add_display_name.sql': migration,
    '02_apply_display_names.sql': buildApplySql(items, { label }),
    '03_verify.sql': VERIFY_SQL,
    '04_rollback_display_names.sql': buildRollbackSql(items, { label }),
    '05_rollback_schema.sql': SCHEMA_ROLLBACK_SQL,
    'backup-display-names.json': `${JSON.stringify(buildBackup(items, { createdAt: new Date().toISOString(), projectRef: process.env.DISPLAY_NAME_TARGET_PROJECT_REF || null }), null, 2)}\n`,
  }
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(path.resolve(outDir), name), content, 'utf8')
  process.stdout.write(`${JSON.stringify({ products: items.length, outDir: path.resolve(outDir), files: Object.keys(files) }, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${error.message || error}\n`); process.exitCode = 1 })
}
