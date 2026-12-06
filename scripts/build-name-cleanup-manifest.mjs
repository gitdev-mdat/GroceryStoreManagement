#!/usr/bin/env node
// Read-only catalog name audit + dry-run cleanup manifest (December 2026).
//
//   node scripts/build-name-cleanup-manifest.mjs <catalog-snapshot.json> <out-dir>
//
// The snapshot is a JSON array of products exported read-only from production:
//   select json_agg(json_build_object('id',id,'c',product_code,'n',product_name,
//     'd',display_name,'u',unit,'s',status,'g',group_key)) from products;
//
// Outputs (nothing is written to any database):
//   manifest.json / manifest.csv   every flagged product with its proposal
//   apply.sql                      approved READY rows only; compare-and-set
//   rollback.sql                   restores the exact previous display_name
//
// Only display_name (and display_name_source = 'CATALOG') is ever written.
// product_name, unit, product_code, ids, prices and invoices are untouched.

import fs from 'node:fs'
import path from 'node:path'
import { assessProductName, NAME_QUALITY } from '../src/lib/productNameQuality.js'
import { isNonProductCatalogEntry } from '../src/lib/nonProductCatalogEntries.js'

// Proposals for the names the detector flags. Methods:
//   research        manufacturer / retailer page confirms brand, variant, size
//   catalog_sibling a verified display name of the same product family in this
//                   catalog (same supplier wording, same size) is reused
//   deterministic   only wording/spelling of what the source already says
// Status READY = safe to apply after owner approval; REVIEW = plausible but not
// proven (owner confirms with the package); UNRESOLVED = no proposal.
export const PROPOSALS = [
  { id: '80eb92da-f90a-405b-b19c-fb69a8084bdb', name: 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái', method: 'research', status: 'READY',
    evidence: 'Hóa đơn 19848 (11/07/2026, Thủy Khương) ghi "Bánh CSTS Melon 23.5g_12P_5Y26". orion.vn: "Bánh Bông Lan Custas Vị Dưa Lưới", hộp 12P, 282g; LOTTE Mart: "Bánh Orion Custas Vị Dưa Lưới 282G" (mã 8936029427400). 23,5g x 12 = 282g. Giá nhập trước thuế 47.035 ₫ = đúng giá hộp "Bánh CUSTAS 12P" cùng hóa đơn. Không giải nghĩa 5Y26.',
    sources: ['https://orion.vn/san-pham/san-pham/banh-bong-lan-custas-vi-dua-luoi/', 'https://www.lottemart.vn/vi-nsg/product/banh-custas-melon-12p-282g-8936029427400-p242580'] },
  { id: 'd061b451-14a8-467e-a80c-6141036d734c', name: 'Bánh bông lan Custas 12 cái', method: 'catalog_sibling', status: 'READY',
    evidence: 'Hóa đơn 16634 ghi "Bánh Custas 12P (9Y16)". Cùng tên với bản ghi 69c56e52 "Bánh CUSTAS 12P" (đã có tên "Bánh bông lan Custas 12 cái"). 9Y16 là mã nhà cung cấp, bỏ khỏi tên hiển thị. Không gộp hai bản ghi.' },
  { id: '6d53f089-', name: 'Bánh ăn sáng C’est Bon sợi thịt gà 5 cái', method: 'catalog_sibling', status: 'READY',
    evidence: 'Cùng dòng "cest5p-gà" với 7144f6d4 (đã có tên "Bánh ăn sáng C’est Bon sợi thịt gà 5 cái", nguồn Orion). "wcup" và "3y26" là mã đợt/bao bì của nhà cung cấp, không phải biến thể vị.' },
  { id: 'd6505bac-', name: 'Bánh ăn sáng C’est Bon vị phô mai 5 cái', method: 'catalog_sibling', status: 'READY',
    evidence: 'Cùng dòng "cest5p_pm" với f1faabbf (tên đã xác minh qua Orion và Emart: C’est Bon vị kem phô mai, 5 cái).' },
  { id: '5b3fdb9c-', name: 'Bánh ăn sáng C’est Bon sợi thịt gà 5 cái', method: 'catalog_sibling', status: 'READY',
    evidence: 'Tên hiện tại "…vị gà 5P" không thống nhất với 7144f6d4 cùng dòng "cest5p-gà"; "5P" đổi thành "5 cái".' },
  { id: '636adc1e-', name: 'Snack Toonies vị phô mai 32g', method: 'catalog_sibling', status: 'REVIEW',
    evidence: 'Giả thuyết: TNS = Toonies (bản ghi 66b6068a "Bánh TOONIES CHOCO 32g" cùng 32g, cùng nhà cung cấp Orion), PM = phô mai (như cest5p_pm). Chưa có nguồn bên ngoài xác nhận; cần chủ cửa hàng nhìn bao bì.' },
  { id: 'a316c61f-', name: 'Bánh cracker AFC lúa mì 215,6g', method: 'catalog_sibling', status: 'READY',
    evidence: 'AFC là bánh cracker của Mondelez Kinh Đô (nguồn đã dùng trong đợt trước); cùng quy cách với cf5c7314 "Bánh cracker AFC vị rau 215,6g". "x16" là số hộp/thùng.' },
  { id: 'e090d52c-', name: 'Bột giặt ABA xanh 380g', method: 'catalog_sibling', status: 'READY',
    evidence: '"BG" = bột giặt, cùng dòng với "Bột giặt ABA xanh 770g/1.15kg/2.9kg/5.7kg" trong danh mục.' },
  { id: '3e9b06a4-', name: 'Kẹo dẻo Chupa Chups Sour Belt hộp 60 thanh x 8,4g', method: 'catalog_sibling', status: 'READY',
    evidence: '"Kđèo CC SOUR BELT" cùng cách viết với eaf69b8d "CC k.đèo SOUR BELT" (tên "Kẹo dẻo Chupa Chups Sour Belt"). Quy cách 60 thanh x 8,4g có trong tên gốc; bỏ "14 hộp" (số hộp/thùng).' },
  { id: '8e2c07bf-', name: 'Bánh quy Marie Cosy 272g', method: 'catalog_sibling', status: 'READY',
    evidence: 'Cùng dòng với 140b9b4c "Bánh quy Marie Cosy 408g"; "x16 hộp" là số hộp/thùng.' },
  { id: '679b18e8-', name: 'Bánh quy Marie Cosy 336g', method: 'catalog_sibling', status: 'READY',
    evidence: 'Cùng dòng với 6aa3b7f5 "Bánh quy Marie Cosy 480g"; "x10h" là số hộp/thùng.' },
  { id: '455d7f22-', name: 'Bánh quy Kinh Đô dừa 405g', method: 'deterministic', status: 'READY',
    evidence: 'Chỉ thêm dấu tiếng Việt cho chữ đã có trong tên gốc ("BANH QUY DUA"); "x10 túi" là số túi/thùng.' },
  { id: '806a605c-', name: 'Bánh quy Kinh Đô mứt nho 405g', method: 'deterministic', status: 'READY',
    evidence: 'Chỉ thêm dấu cho "BANH QUY MUT NHO"; "x10 túi" là số túi/thùng.' },
  { id: '5357c017-', name: 'Bánh quy bơ LU thập cẩm 320g', method: 'deterministic', status: 'READY',
    evidence: 'Thêm dấu cho "BANH QUY BO THAP CAM"; bỏ "x12ht" (hộp thiếc/thùng) và mã "ATM".' },
  { id: 'a039c271-', name: 'Bánh quy Oreo kem vani hộp giấy 270,6g', method: 'catalog_sibling', status: 'READY',
    evidence: 'Cùng cách đặt tên với 4275cda1 "Bánh quy Oreo kem vani 110,4g"; "HOPGIAY" = hộp giấy; bỏ "x12hg" và "ICONIC" (tên chiến dịch bao bì).' },
  { id: '83cf1b92-', name: 'Sữa Kun socola lúa mạch 110ml x 48 hộp', method: 'catalog_sibling', status: 'READY',
    evidence: 'Cùng cách đặt tên với 231a7ee9 "Sữa Kun socola lúa mạch có thạch 100ml x 48 hộp". Tên gốc không có "thạch" nên không thêm.' },
  { id: '6b0a4cea-', name: 'Sữa Kun socola lúa mạch 180ml x 48 hộp', method: 'catalog_sibling', status: 'READY',
    evidence: 'Như trên, 180ml.' },
  { id: 'edcd9575-', name: 'Kẹo Dynamite BigBang túi 1kg (thùng 8 túi)', method: 'deterministic', status: 'READY',
    evidence: 'Đơn vị bán là Thùng; "1kgx8" = 8 túi 1kg.' },
  { id: '65f15970-', name: 'Nhang muỗi Jumbo Vape K5 hộp 10 khoanh', method: 'deterministic', status: 'READY',
    evidence: 'Vape là nhãn hương/nhang muỗi dạng khoanh; tên gốc ghi "10KHOANH".' },
  { id: '865cb79e-', name: 'Nước ngọt Coca-Cola ít đường chai 1,5L x 6', method: 'catalog_sibling', status: 'READY',
    evidence: '"COKE LESS SUGAR" = Coca-Cola Less Sugar (ít đường); cách đặt tên theo các bản ghi Coca-Cola khác. "6 PET" = 6 chai/két.' },
  { id: '38156506-', name: 'Hủ tiếu Nhịp Sống sườn heo', method: 'catalog_sibling', status: 'READY',
    evidence: '"HCO" là lỗi đọc của "HEO": bản ghi 7944c033 "Nhịp sống hương vị hủ tiếu sườn HEO 30" cùng nhà cung cấp. Có thể là cùng một hàng; không gộp.' },
  { id: '399e1bb8-', name: 'Ớt sa tế khô TT hũ 100g', method: 'deterministic', status: 'READY',
    evidence: 'Sắp lại chữ của tên gốc; giữ "TT" vì xuất hiện như nhãn hiệu ở nhiều mặt hàng khác (nước mắm chay tt, xốt ướp thịt tt).' },
  { id: '80bed9cc-', name: 'Ớt sa tế khô TT hũ 100g', method: 'deterministic', status: 'READY', evidence: 'Như trên.' },
  { id: '4f6cc832-', name: 'Ớt sa tế TT hũ 150g', method: 'deterministic', status: 'READY', evidence: 'Như trên.' },
  { id: 'a7bfb2c8-', name: 'Bánh Peppie Richy vị dâu khay 360g', method: 'research', status: 'READY',
    evidence: 'Peppie là bánh pie dạng khay của Richy (richy.com.vn). "x12" là số khay/thùng.', sources: ['https://richy.com.vn/en/peppie-pandan-chocolate-pie-tray.html'] },
  { id: 'ebac740b-', name: 'Bánh Peppie Richy vị dâu khay 360g', method: 'research', status: 'READY',
    evidence: '"PEPPIC" là lỗi đọc của "PEPPIE" (cùng quy cách 360g x 12, vị dâu).', sources: ['https://richy.com.vn/en/peppie-pandan-chocolate-pie-tray.html'] },
  { id: 'f53eef5d-', name: 'Xốt mayonnaise Aji-mayo vị nguyên bản 260g', method: 'research', status: 'READY',
    evidence: 'Ajinomoto Việt Nam: xốt mayonnaise Aji-mayo. Bỏ mã "T11".', sources: ['https://www.ajinomoto.com.vn/vi/san-pham/xot-mayonnaise-ajimayo'] },
  { id: '54a5c1f5-', name: 'Xúc xích Bé Khỏe heo hầm hạt sen 21g x 50 cây', method: 'catalog_sibling', status: 'READY',
    evidence: '"XX BK" = xúc xích Bé Khỏe, theo 2aa19b7f "Xúc xích Bé Khỏe heo hầm hạt sen 30g x 50 cây". "21*50" = 21g x 50 cây.' },
  { id: '98a46ded-', name: 'Xúc xích Bé Khỏe heo hầm hạt sen 21g x 50 cây', method: 'catalog_sibling', status: 'READY',
    evidence: 'Như trên; tên gốc đã ghi "bé khoẻ".' },
  { id: 'b4262063-', name: 'Nước tăng lực chai PET 330ml x 24', method: 'deterministic', status: 'REVIEW',
    evidence: '"TANG LUC THUONG" = tăng lực (loại thường). Tên gốc không có nhãn hiệu; chủ cửa hàng nên bổ sung nhãn hiệu.' },
  { id: '44fa1a28-', name: 'Giấy vệ sinh Lan Dũng 10 cuộn có lõi (bịch 10 lốc)', method: 'deterministic', status: 'REVIEW',
    evidence: 'Giả thuyết "cl" = có lõi, "kl" = không lõi (cách ghi thường gặp của giấy cuộn). Cần xác nhận.' },
  { id: '38b5630e-', name: 'Giấy vệ sinh Lan Dũng 10 cuộn không lõi (bịch 10 lốc)', method: 'deterministic', status: 'REVIEW',
    evidence: 'Như trên.' },
]

const UNRESOLVED_NOTE = 'Viết tắt/mã chưa giải nghĩa được bằng nguồn tin cậy (đợt trước cũng không xác định được). Giữ tên gốc; chủ cửa hàng sửa trực tiếp khi nhìn bao bì.'

function csvCell(value) {
  const text = Array.isArray(value) ? value.join(' ') : String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function sqlText(value) {
  return value == null ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`
}

export function buildManifest(catalog) {
  const active = catalog.filter(row => row.s === 'ACTIVE')
  const byPrefix = id => {
    const matches = catalog.filter(row => row.id.startsWith(id))
    if (matches.length !== 1) throw new Error(`Proposal id ${id} matches ${matches.length} products`)
    return matches[0]
  }
  const proposals = new Map(PROPOSALS.map(p => [byPrefix(p.id).id, p]))
  const rows = []
  for (const product of active) {
    const visible = product.d || product.n
    const quality = assessProductName(visible)
    const proposal = proposals.get(product.id)
    const nonProduct = isNonProductCatalogEntry({ id: product.id, product_name: product.n, unit: product.u })
    if (!proposal && (quality.status !== NAME_QUALITY.NEEDS_REVIEW || nonProduct)) continue
    rows.push({
      product_id: product.id,
      original_product_name: product.n,
      current_display_name: product.d ?? null,
      unit: product.u,
      quality_score: quality.score,
      quality_signals: quality.signals.map(s => s.code + (s.detail ? `(${s.detail})` : '')),
      proposed_display_name: proposal?.name ?? null,
      method: proposal?.method ?? null,
      review_status: proposal?.status ?? 'UNRESOLVED',
      evidence: proposal?.evidence ?? UNRESOLVED_NOTE,
      sources: proposal?.sources ?? [],
      proposed_quality: proposal ? assessProductName(proposal.name).status : null,
    })
  }
  rows.sort((a, b) => a.review_status.localeCompare(b.review_status) || a.original_product_name.localeCompare(b.original_product_name, 'vi'))
  return rows
}

export function buildApplySql(rows) {
  const ready = rows.filter(row => row.review_status === 'READY')
  const lines = [
    '-- Áp dụng tên hiển thị đã duyệt (chỉ cột display_name + display_name_source).',
    '-- Điều kiện: migration 20261206090000_product_display_name_lifecycle.sql đã chạy.',
    '-- Mỗi dòng chỉ ghi khi tên gốc và tên hiển thị hiện tại còn đúng như lúc lập manifest',
    '-- và tên chưa bị người dùng sửa tay (display_name_source <> MANUAL).',
    'BEGIN;',
  ]
  for (const row of ready) {
    lines.push(`UPDATE public.products SET display_name = ${sqlText(row.proposed_display_name)}, display_name_source = 'CATALOG'
 WHERE id = '${row.product_id}' AND product_name = ${sqlText(row.original_product_name)}
   AND display_name IS NOT DISTINCT FROM ${sqlText(row.current_display_name)}
   AND display_name_source IS DISTINCT FROM 'MANUAL';`)
  }
  lines.push(`-- Kỳ vọng: ${ready.length} dòng được cập nhật. Kiểm tra trước khi COMMIT:`)
  lines.push(`SELECT count(*) AS updated FROM public.products WHERE display_name_source = 'CATALOG' AND id IN (${ready.map(r => `'${r.product_id}'`).join(', ')});`)
  lines.push('COMMIT;')
  return lines.join('\n') + '\n'
}

export function buildRollbackSql(rows) {
  const ready = rows.filter(row => row.review_status === 'READY')
  const lines = ['-- Hoàn tác: trả display_name về đúng giá trị trước khi áp dụng (chỉ dòng chưa bị sửa tiếp).', 'BEGIN;']
  for (const row of ready) {
    lines.push(`UPDATE public.products SET display_name = ${sqlText(row.current_display_name)}, display_name_source = NULL
 WHERE id = '${row.product_id}' AND display_name = ${sqlText(row.proposed_display_name)} AND display_name_source = 'CATALOG';`)
  }
  lines.push('COMMIT;')
  return lines.join('\n') + '\n'
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [snapshotPath, outDir] = process.argv.slice(2)
  if (!snapshotPath || !outDir) {
    console.error('Usage: node scripts/build-name-cleanup-manifest.mjs <catalog-snapshot.json> <out-dir>')
    process.exit(1)
  }
  const catalog = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'))
  const rows = buildManifest(catalog)
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(rows, null, 2))
  const headers = ['product_id', 'original_product_name', 'current_display_name', 'unit', 'proposed_display_name', 'method', 'review_status', 'evidence', 'sources', 'quality_signals']
  fs.writeFileSync(path.join(outDir, 'manifest.csv'), '﻿' + [headers.join(','), ...rows.map(row => headers.map(h => csvCell(row[h])).join(','))].join('\n') + '\n')
  fs.writeFileSync(path.join(outDir, 'apply.sql'), buildApplySql(rows))
  fs.writeFileSync(path.join(outDir, 'rollback.sql'), buildRollbackSql(rows))
  const count = status => rows.filter(row => row.review_status === status).length
  console.log(JSON.stringify({ active: catalog.filter(r => r.s === 'ACTIVE').length, flagged: rows.length, ready: count('READY'), review: count('REVIEW'), unresolved: count('UNRESOLVED') }))
}
