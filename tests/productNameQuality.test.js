import test from 'node:test'
import assert from 'node:assert/strict'
import { assessProductName, NAME_QUALITY, validateDisplayNameCandidate } from '../src/lib/productNameQuality.js'

const CSTS_SOURCE = 'Bánh CSTS MELON 23.5g_12p_5y26'
const CSTS_NAME = 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái'

test('supplier-style names are flagged, natural names are clean', () => {
  for (const name of [CSTS_SOURCE, 'Bánh custas 12p (9y16)', 'Bánh csts melon 23.5g_12p', 'Kinh Đô banh quy dua 405grx10 tui',
    'Cosy marie banh quy 336grx10h', 'Bánh TNS PM wc_32g_3y26', 'Xx bk heo hầm hạt sen ca 21*50', 'AFC lúa mì 215.6grx16']) {
    assert.equal(assessProductName(name).status, NAME_QUALITY.NEEDS_REVIEW, name)
  }
  for (const name of [CSTS_NAME, 'Bánh bông lan Custas 12 cái', 'Bánh cracker AFC vị rau 215,6g (tặng hạt thảo mộc)',
    'Bánh sừng bò 7Days nhân mứt táo quế 55g', 'Nước yến Sanest có đường thùng Xuân 30 lon x 190ml', 'Bia lon Saigon Export Premium 250ml x 24']) {
    assert.notEqual(assessProductName(name).status, NAME_QUALITY.NEEDS_REVIEW, name)
  }
})

test('meaningful brand and variant tokens are not treated as noise', () => {
  for (const name of ['Bánh cracker AFC vị rau 215,6g', 'Cà phê G7 3in1 16g x 18 gói', 'Sữa tươi TH true MILK 180ml', 'Cà phê G7 2IN1 16g', 'Bánh 7Days 55g']) {
    const codes = assessProductName(name).signals.map(signal => `${signal.code}:${signal.detail}`)
    assert.ok(!codes.some(code => /AFC|G7|TH\b|2IN1|3in1|7Days/i.test(code)), `${name} → ${codes}`)
  }
})

test('CSTS MELON candidate is accepted; nothing invented is accepted', () => {
  assert.equal(validateDisplayNameCandidate(CSTS_SOURCE, CSTS_NAME, 'SUPPORTED').accepted, true)
  // 282g is true for the box but not printed on the invoice row: not accepted automatically.
  assert.deepEqual(validateDisplayNameCandidate(CSTS_SOURCE, 'Bánh Custas Orion vị dưa lưới hộp 282g', 'SUPPORTED').reasons, ['INVENTED_NUMBER:282'])
  assert.equal(validateDisplayNameCandidate(CSTS_SOURCE, CSTS_NAME, 'UNCERTAIN').accepted, false)
  assert.equal(validateDisplayNameCandidate(CSTS_SOURCE, 'Bánh csts melon 23.5g_12p', 'SUPPORTED').accepted, false)
  assert.equal(validateDisplayNameCandidate(CSTS_SOURCE, null, 'SUPPORTED').accepted, false)
  assert.equal(validateDisplayNameCandidate(CSTS_SOURCE, CSTS_SOURCE, 'SUPPORTED').accepted, false)
})
