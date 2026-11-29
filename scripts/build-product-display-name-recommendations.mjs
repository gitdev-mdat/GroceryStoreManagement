#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { categorizeProduct } from '../src/lib/displayNameNormalization.js'

const OFFICIAL_SOURCES = {
  mondelez: 'https://www.mondelezinternational.com/vietnam/documents/',
  masan: 'https://masanconsumer.com/san-pham/thuong-hieu/',
  omachi: 'https://masanconsumer.com/en/products/brand/omachi-en/',
  kokomi: 'https://masanconsumer.com/en/products/brand/kokomi-brand/',
  uniben: 'https://unibenfoods.com/san-pham/3-mien',
  thmilk: 'https://www.thmilk.vn/san-pham/',
  formula: 'https://formula.thmilk.vn/san-pham/',
  vinamilk: 'https://www.vinamilk.com.vn/products/sua-chua-vinamilk-nha-dam-it-duong',
  probi: 'https://www.vinamilk.com.vn/cong-bo-san-pham/wp-content/uploads/cbsp/pa-000008-tcbsp-04-ncpt-24-final.pdf',
  cozy: 'https://cozy.vn/tra-hoa-qua/',
  lof: 'https://lof.vn/vi/news/nhay-bao-bo-len-dinh-thu-hoach-tien-rung-rinh',
  nuvi: 'https://ngoinhadinhduong.com/products/stc-nuvi-cam-co-thach-hop-170ml-km3',
  orion: 'https://orion.vn/tin-tuc/thong-cao-bao-chi/banh-gao-an-moi-ngo-thanh-man-nuong-thom-lung/',
  sanest: 'https://yensaokhanhhoasanest.com.vn/products/index/nuoc-yen-sao-khanh-hoa-sanest-khong-duong-dong-lon',
  ajinomoto: 'https://www.ajinomoto.com.vn/vi/san-pham/xot-mayonnaise-ajimayo',
  cholimex: 'https://cholimexfood.com.vn/san-pham/sauce-nuoc-cham-gia-vi/',
}

const BRAND_NAMES = [
  [/\b7days\b/giu, '7Days'], [/\bkinh\s+do\b/giu, 'Kinh Đô'],
  [/\bchin\s*[-‐‑]?\s*su\b/giu, 'CHIN-SU'], [/\bvinamilk\b/giu, 'Vinamilk'],
  [/\bth\s+true\s+milk\b/giu, 'TH true MILK'], [/\bth\s+true\s+yogurt\b/giu, 'TH true YOGURT'],
  [/\bth\s+true\s+formula\b/giu, 'TH true FORMULA'], [/\bnutimilk\b/giu, 'Nutimilk'],
  [/\bnuvi\b/giu, 'NuVi'], [/\bkun\b/giu, 'Kun'], [/\bfami\b/giu, 'Fami'],
  [/\bcozy\b/giu, 'Cozy'], [/\bsanest\b/giu, 'Sanest'], [/\bsanvinest\b/giu, 'Sanvinest'],
  [/\bcholimex\b/giu, 'Cholimex'], [/\bnam\s+ngu\b/giu, 'Nam Ngư'],
  [/\bomachi\b/giu, 'Omachi'], [/\bkokomi\b/giu, 'Kokomi'], [/\bh[aả]o\s+h[aả]o\b/giu, 'Hảo Hảo'],
  [/\bg[aấ]u\s+[đd][ỏo]\b/giu, 'Gấu Đỏ'], [/\breeva\b/giu, 'Reeva'],
  [/\b3\s*mi[eê]n\b/giu, '3 Miền'], [/\bcung\s+[đd][iì]nh\b/giu, 'Cung Đình'],
  [/\bkotex\b/giu, 'Kotex'], [/\bdiana\b/giu, 'Diana'], [/\baba\b/giu, 'ABA'],
  [/\bcosy\b/giu, 'Cosy'], [/\boreo\b/giu, 'Oreo'], [/\bafc\b/giu, 'AFC'],
  [/\bslide\b/giu, 'Slide'], [/\bsolite\b/giu, 'Solite'], [/\bdanisa\b/giu, 'Danisa'],
  [/\bwar\s+horse\b/giu, 'War Horse'], [/\bwake\s*[- ]?up\b/giu, 'Wake-Up'],
  [/\bheineken\b/giu, 'Heineken'], [/\btiger\b/giu, 'Tiger'], [/\bg7\b/giu, 'G7'],
  [/\bpocari\s+sweat\b/giu, 'Pocari Sweat'], [/\bfanta\b/giu, 'Fanta'], [/\bsprite\b/giu, 'Sprite'],
  [/\bdynamite\b/giu, 'Dynamite'], [/\bkojiky\b/giu, 'KOJIKY'], [/\bc'ris\b/giu, "C'RIS"],
  [/\bd-maxx\b/giu, 'D-Maxx'], [/\broma\b/giu, 'Roma'], [/\bboss\b/giu, 'BOSS'],
  [/\bxmen\b/giu, 'X-Men'], [/\bchay\s+thanh\s+dung\b/giu, 'chay Thanh Dũng'],
  [/\bsimply\b/giu, 'Simply'], [/\bmeizan\b/giu, 'Meizan'], [/\bvifon\b/giu, 'Vifon'],
  [/\bmentos\b/giu, 'Mentos'], [/\bwarrior\b/giu, 'Warrior'], [/\bpeppie\b/giu, 'Peppie'],
  [/\bpeppic\b/giu, 'Peppic'], [/\bhuggies\b/giu, 'Huggies'], [/\bkaro\b/giu, 'Karo'],
  [/\boneone\b/giu, 'OneOne'], [/\btopkids\b/giu, 'Topkids'], [/\boliv\b/giu, 'OLIV'],
  [/\bxuxifarm\b/giu, 'Xuxifarm'], [/\bmaxcool\b/giu, 'Maxcool'], [/\blight\s+5\b/giu, 'Light 5'],
  [/\bcook\b/giu, 'Cook'],
  [/\bpet\b/giu, 'PET'],
  [/\bngoi\s+sao\s+phuong\s+nam\b/giu, 'Ngôi Sao Phương Nam'],
  [/\bvinamilk\b/giu, 'Vinamilk'], [/\bth\s+true\s+yogurt\b/giu, 'TH true YOGURT'],
  [/\bth\s+true\s+milk\b/giu, 'TH true MILK'], [/\bnufood\b/giu, 'Nutifood'],
  [/\bajimayo\b/giu, 'Aji-Mayo'], [/\bchinsu\b/giu, 'CHIN-SU'],
]

function parseArgs(argv) {
  const options = { catalog: null, verified: 'docs/product-display-name-verified-overrides.json', out: 'docs/product-display-name-recommendations.json' }
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (!['--catalog', '--verified', '--out'].includes(key) || !argv[i + 1]) {
      throw new Error('Usage: node scripts/build-product-display-name-recommendations.mjs --catalog FILE [--verified FILE] [--out FILE]')
    }
    options[key.slice(2)] = argv[++i]
  }
  if (!options.catalog) throw new Error('Pass --catalog with the read-only catalog snapshot.')
  return options
}

async function readJson(file) {
  return JSON.parse((await readFile(path.resolve(file), 'utf8')).replace(/^\uFEFF/u, ''))
}

function accentFold(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/giu, 'd').toLocaleLowerCase('vi-VN')
}

function withBrandCase(value) {
  let result = value
  const placeholders = []
  for (const [pattern, brand] of BRAND_NAMES) {
    result = result.replace(pattern, () => {
      const token = `\uE000${placeholders.length}\uE001`
      placeholders.push(brand)
      return token
    })
  }
  result = result.toLocaleLowerCase('vi-VN')
  placeholders.forEach((brand, index) => { result = result.replace(`\uE000${index}\uE001`, brand) })
  return result
}

function normalizeMeasurements(value) {
  return value
    .replace(/(\d+(?:[.,]\d+)?)\s*(?:gr|gram)\b/giu, '$1g')
    .replace(/(\d+(?:[.,]\d+)?)\s*ml\b/giu, '$1ml')
    .replace(/(\d+(?:[.,]\d+)?)\s*kg\b/giu, '$1kg')
    .replace(/(\d+(?:[.,]\d+)?)\s*l\b/giu, '$1l')
    .replace(/(\d)\s*[x×]\s*(?=\d)/giu, '$1 x ')
    .replace(/\s*×\s*/gu, ' x ')
}

function genericReadableName(product) {
  let name = String(product.product_name || '').trim().replace(/\s+/gu, ' ')
  // Invoice exports append campaign/expiry-like codes to otherwise clear
  // snack names. Remove only a terminal year code and its known campaign tags;
  // retain package counts such as 6P/12P and all product-level measurements.
  name = name
    .replace(/(?:_|\s)\d{1,2}y\d{2}(?:_(?:tt|100p))?$/iu, '')
    .replace(/(?:_|\s)(?:tt|100p)$/iu, '')
    .replace(/\s+/gu, ' ')
  name = normalizeMeasurements(name)

  // These abbreviations are supported by the source label plus the linked
  // manufacturer catalogue. Keep the single-unit weight; the row's unit
  // already distinguishes a piece from a carton.
  const kinDoWeight = name.match(/(?:^|\b)(\d+(?:[.,]\d+)?)\s*(?:gr|g)\b/iu)?.[1]
  if (/^(?:kd\s+bbl|kinh\s+đô\s+bánh\s+bông\s+lan)\b/iu.test(name) && kinDoWeight && String(product.unit).toLocaleLowerCase('vi-VN') === 'cái') {
    const lower = name.toLocaleLowerCase('vi-VN')
    const variant = /b[oò]\s*nho/iu.test(lower) ? 'bơ nho'
      : /tr[oò]n\s*cam/iu.test(lower) ? 'tròn cam'
        : /h[aạ]t\s*socola/iu.test(lower) ? 'hạt socola' : null
    if (variant) return `Bánh bông lan Kinh Đô ${variant} ${kinDoWeight}g`
  }
  if (/^(?:kd\s+bmt|kinh\s+đô\s+bánh\s+mì\s+tươi)\b/iu.test(name) && kinDoWeight && String(product.unit).toLocaleLowerCase('vi-VN') === 'cái') {
    const lower = name.toLocaleLowerCase('vi-VN')
    const variants = [
      [/o\s*dai\s*nhan\s*coffee|ổ\s*dài\s*vị\s*cà\s*phê/iu, 'ổ dài cà phê sữa dừa'],
      [/o\s*dai\s*khoai\s*mon|ổ\s*dài\s*vị\s*khoai\s*môn/iu, 'ổ dài khoai môn'],
      [/o\s*dai\s*bo\s*sua|ổ\s*dài\s*vị\s*bơ\s*sữa/iu, 'ổ dài bơ sữa'],
      [/o\s*dai\s*socola|ổ\s*dài\s*nhân\s*sô?cô?la/iu, 'ổ dài socola'],
      [/la\s*dua|lá\s*dứa/iu, 'lá dứa'], [/cha\s*bong|chà\s*bông/iu, 'chà bông'],
      [/o\s*sua|ổ\s*sữa/iu, 'ổ sữa'], [/sieu\s*mem\s*bo\s*sua|siêu\s*mềm\s*vị\s*bơ\s*sữa/iu, 'siêu mềm bơ sữa'],
      [/sieu\s*mem\s*socola|siêu\s*mềm\s*socola/iu, 'siêu mềm socola'],
      [/socola/iu, 'socola'],
    ]
    const variant = variants.find(([pattern]) => pattern.test(lower))
    if (variant) {
      const type = /bông\s*lan/iu.test(name) ? 'Bánh bông lan Kinh Đô' : 'Bánh mì tươi Kinh Đô'
      return `${type} ${variant[1]} ${kinDoWeight}g`.replace(/\s+/gu, ' ').trim()
    }
    // This unfamiliar source phrase has two plausible interpretations. Do not
    // silently turn it into a variant from another Kinh Đô line.
    if (/tron\s*xe|tròn\s*xé/iu.test(lower)) return null
  }

  // Official descriptions use “sữa chua uống … dâu”; the catalog's “dầu” in
  // this NuVi line is a one-tone OCR error, not an oil flavour.
  if (/nuvi.*sữa\s*chua\s*uống\s*dầu/iu.test(name)) {
    const ml = name.match(/(\d+(?:[.,]\d+)?)\s*ml\b/iu)?.[1]
    if (ml) return `Sữa chua uống NuVi vị dâu${/có\s*thạch/iu.test(name) ? ' có thạch' : ''} ${ml}ml`
  }

  if (/^scu\b[\s\S]*?\bnuvi\b/iu.test(name) && /\b(?:dâu|dầu)\b/iu.test(name) && /thạch/iu.test(name)) {
    const ml = name.match(/(\d+(?:[.,]\d+)?)\s*ml\b/iu)?.[1]
    if (ml) return `Sữa chua uống NuVi vị dâu có thạch ${ml}ml${/\b48\b/iu.test(name) ? ' x 48 hộp' : ''}`
  }

  // The invoice shorthand is expanded only for product families whose labels
  // and pack details are explicit in this catalog and manufacturer listings.
  if (/\b(?:stc|tustc)\b/iu.test(name) && /\b(?:kun|nuvi)\b/iu.test(name)) {
    const brand = /\bnuvi\b/iu.test(name) ? 'NuVi' : 'Kun'
    const ml = name.match(/(\d+(?:[.,]\d+)?)\s*ml\b/iu)?.[1]
    if (ml) {
      const flavour = /\b(cam|nho|dâu|dau|ổi|oi|táo|tao|khoai\s*môn|khoai\s*mon)\b/iu.exec(name)?.[1]
      const hasJelly = /thạch/iu.test(name)
      const yogurt = /sữa\s*chua|\bscu\b|\bs\s*chua\b/iu.test(name)
      const malt = /lúa\s*mạch|lua\s*mach|malt|cacao/iu.test(name)
      if (flavour) {
        const flavor = flavour.toLocaleLowerCase('vi-VN').replace(/^dau$/u, 'dâu').replace(/^oi$/u, 'ổi').replace(/^tao$/u, 'táo')
        const category = yogurt ? 'Sữa chua uống' : malt ? 'Sữa lúa mạch' : 'Sữa trái cây'
        const count = name.match(/[x×]\s*(\d+)\b/iu)?.[1]
        const pack = count && String(product.unit).toLocaleLowerCase('vi-VN') === 'thùng' ? ` x ${count} hộp` : ''
        return `${category} ${brand} vị ${flavor}${hasJelly ? ' có thạch' : ''} ${ml}ml${pack}`
      }
    }
  }

  // Common supplier variants are explicitly catalogued by the manufacturers.
  if (/\b(?:mi|mì)\s*(?:3\s*mi[eê]n|3mien)/iu.test(name)) {
    name = name.replace(/\bmì\s*3\s*mi[eê]n\s*gold\b/iu, 'Mì 3 Miền Gold')
    name = name.replace(/\bmì\s*3\s*mi[eê]n\b/iu, 'Mì 3 Miền')
  }

  name = withBrandCase(name)
  name = name
    .replace(/\b(?:gr|gram)\b/giu, 'g')
    .replace(/\bml\b/giu, 'ml')
    .replace(/\bkg\b/giu, 'kg')
    .replace(/\b(choco|chocolate)\b/giu, 'socola')
    .replace(/\b(strawberry)\b/giu, 'dâu')
    .replace(/\b(apple cinnamon)\b/giu, 'táo quế')
    .replace(/\bgạo\s+nhật\b/giu, 'gạo Nhật')
    .replace(/\s*([,;])\s*/gu, '$1 ')
    .replace(/\s+/gu, ' ')
    .trim()
  name = name.replace(/^./u, first => first.toLocaleUpperCase('vi-VN'))
  name = name.replace(/\b(?:kinh\s+đô)\s+(bánh\s+(?:mì|bông\s+lan))/iu, '$1 Kinh Đô')
  // Product-level gram size is the first measurement. The trailing x-count
  // remains when it describes the sold package; no bundle or weight is lost.
  return name
}

function knownFamilyRecommendation(product) {
  const raw = String(product.product_name || '').trim()
  const pack48 = /(?:[x×]\s*48|\b48\b)/iu.test(raw) ? ' x 48 hộp' : ''
  if (/^scu\b[\s\S]*?\bnuvi\b/iu.test(raw) && /\b(?:dâu|dầu)\b/iu.test(raw) && /thạch/iu.test(raw)) {
    const ml = raw.match(/(?:\b|h)(\d+(?:[.,]\d+)?)\s*ml\b/iu)?.[1]
    if (ml) return {
      proposed_display_name: `Sữa chua uống NuVi vị dâu có thạch ${ml}ml${pack48}`,
      research_source: 'https://thegioisua.com/san-pham/scu-nuvi-dau-co-thach-h100mlx48/',
      reason: 'Trang sản phẩm bán lẻ khớp đúng dòng NuVi dâu có thạch 100ml; quy cách 48 hộp lấy từ catalog. “KM4” là mã khuyến mãi không thuộc tên mặt hàng, canonical name vẫn được giữ nguyên.',
    }
  }

  if (/^kun\s+stc\s+nho\s+thạch\b/iu.test(raw) && /100\s*ml/iu.test(raw)) return {
    proposed_display_name: 'Sữa trái cây Kun vị nho có thạch 100ml x 48 hộp',
    research_source: 'https://minhcaumart.vn/san-pham/sua-bot-va-sua-khac/sua-tuoi.html; https://www.lof.vn/en/brand/kun',
    reason: 'Tên bán lẻ khớp đúng sữa Kun hương nho có thạch 100ml; số lượng 48 hộp lấy từ catalog. Mã “TBA” được giữ trong product_name gốc, bỏ khỏi nhãn trình bày.',
  }

  if (/^kun\s+scu\s+dâu\s+có\s+thạch\b/iu.test(raw) && /170\s*ml/iu.test(raw)) return {
    proposed_display_name: 'Sữa chua uống KUN hương kem dâu có thạch 170ml x 48 hộp',
    research_source: 'https://lofkun.vn/products/kun-sua-chua-uong-huong-kem-dau-co-thach-thung-48-hop-x-170ml-1; https://www.lof.vn/vi/brand/kun?type=3',
    reason: 'Cửa hàng chính hãng LOF KUN và trang thương hiệu LOF xác nhận đúng sữa chua uống KUN hương kem dâu có thạch, 170ml, thùng 48 hộp; “TT” được bỏ khỏi tên trình bày.',
  }

  if (/^lkm\s+boss\s+intense\b/iu.test(raw) && /50\s*ml/iu.test(raw)) return {
    proposed_display_name: 'Lăn khử mùi X-Men For Boss Intense 48h 50ml (+20ml) x 24 chai',
    research_source: 'https://www.watsons.vn/vi/l%C4%83n-kh%E1%BB%AD-m%C3%B9i-xmen-for-boss-intense-48h-perfumed-deo-roll-on-50ml/p/BP_216359; https://vanthanhstore.com/collections/lan-xit-khu-mui',
    reason: 'Watsons xác nhận X-Men For Boss Intense là lăn khử mùi 48h dung tích 50ml; nhãn catalog ghi phần cộng thêm 20ml và 24 chai/thùng.',
  }

  if (/^purite\s+lkm\s+(dsang\s+anh\s+dao|mau\s+don)\b/iu.test(raw) && /50\s*ml/iu.test(raw) && /60\s*ml/iu.test(raw)) {
    const isCherry = /dsang\s+anh\s+dao/iu.test(raw)
    return {
      proposed_display_name: `Lăn khử mùi Purité ${isCherry ? 'dưỡng sáng da hương anh đào' : 'hương mẫu đơn'} 50ml (tặng sữa tắm 60ml)`,
      research_source: 'https://vanthanhstore.com/collections/lan-xit-khu-mui',
      reason: `${isCherry ? 'Trang bán lẻ ghi đúng lăn khử mùi Purité dưỡng sáng da hương anh đào 50ml kèm sữa tắm 60ml.' : 'Catalog ghi rõ lăn khử mùi Purité hương mẫu đơn 50ml và sữa tắm tặng kèm 60ml; cùng dòng Purité LKM được bán lẻ xác nhận là lăn khử mùi.'}`,
    }
  }

  if (/\byett\b/iu.test(raw) && /20\s*đi[eếề]u/iu.test(raw)) return {
    proposed_display_name: 'Thuốc lá Yett điếu dài (bao 20 điếu)',
    research_source: 'https://khatoco.com/wp-content/uploads/2021/05/BTNB-2014-04.pdf; https://tpackss.globaltobaccocontrol.org/pack-search/pack/9718/yett-viet-nam-w1-01',
    reason: 'Tài liệu Khatoco xác nhận Yett là thương hiệu thuốc lá; cơ sở dữ liệu bao bì ghi 20 điếu/bao, khớp tên nguồn.',
  }

  if (/^(?:kd\s+)?bmt\s+tr[oò]n\s+x[eẻ]\s+nh[aâ]n\s+b[oò]/iu.test(raw) || /^kinh\s+đô\s+bánh\s+mì\s+tươi\s+tr[oò]n\s+x[eẻ]\s+nh[aâ]n\s+b[oò]/iu.test(raw)) {
    return {
      proposed_display_name: 'Bánh mì tươi tròn xẻ nhân bò Kinh Đô 70g',
      research_source: 'https://aeoneshop.com/product/20870/kinh-do-banh-mi-tuoi-tron-xe-nhan-bo-70g; https://minhcaumart.vn/san-pham/banh-mi/kd-bmt-tron-xe-nhan-bo-70gr.html',
      reason: 'AEON và Minh Cầu Mart khớp cụm “tròn xẻ nhân bò” với bánh mì tươi Kinh Đô 70g; mã BKD và cách ghi thùng được giữ trong product_name gốc.',
    }
  }

  const probi = raw.match(/\bprobi\b[\s\S]*?(\d+(?:[.,]\d+)?)\s*ml\b/iu)
  if (/^scu\b/iu.test(raw) && probi && /vinamilk|\bvnm\b/iu.test(raw)) {
    const traditional = /vị\s*truyền\s*thống/iu.test(raw) ? ' vị truyền thống' : ''
    const size = probi[1].replace(',', '.')
    return {
      proposed_display_name: `Sữa chua uống men sống Vinamilk Probi${traditional} ${size}ml`,
      research_source: OFFICIAL_SOURCES.probi,
      reason: 'Trang Vinamilk công bố dòng sữa chua uống men sống Probi và các quy cách 65ml, 130ml, 400ml; tên và dung tích khớp nhãn catalog.',
    }
  }

  const varna = raw.match(/\bvarna\s+(diabetes|complete)(?=$|[\s_])[\s\S]*?237\s*ml/iu)
  if (/^spddp?p?s?\b/iu.test(raw) && varna) {
    const variant = varna[1][0].toLocaleUpperCase('vi-VN') + varna[1].slice(1).toLocaleLowerCase('vi-VN')
    return {
      proposed_display_name: `Sữa dinh dưỡng pha sẵn Värna ${variant} 237ml${/x\s*24/iu.test(raw) ? ' x 24 chai' : ''}`,
      research_source: variant === 'Diabetes' ? 'https://nutifood.com.vn/san-pham/varna-diabetes' : 'https://nutifood.com.vn/san-pham/complete',
      reason: 'Trang Nutifood xác nhận sản phẩm Värna dạng pha sẵn chai 237ml và đúng biến thể ghi trên catalog.',
    }
  }

  const growPlusSize = raw.match(/(?:\b|h)(110|180)\s*ml/iu)?.[1]
  if (/\b(?:sudd|tpbs\s+sudd)\b[\s\S]*?\bgp\s*\+/iu.test(raw) && growPlusSize) {
    let variant = null
    if (/\bxanh\b[\s\S]*?\bba\b/iu.test(raw)) variant = 'Biếng ăn Xanh'
    else if (/\bsn\b[\s\S]*?vàng|vàng[\s\S]*?\bsn\b/iu.test(raw)) variant = 'Sữa non Vàng'
    else if (/đỏ[\s\S]*?sdd|sdd[\s\S]*?đỏ|đô[\s\S]*?sdd|sdd[\s\S]*?đô|(?:^|\s)do(?:\s|$)[\s\S]*?sdd/iu.test(raw)) variant = 'Suy dinh dưỡng Đỏ'
    if (variant) {
      const campaignOnlySuffix = /\b(?:trà chương trình|clb sbps|trẻ em t1\.2025)\b/iu.test(raw)
      return {
        proposed_display_name: `Sữa GrowPLUS+ ${variant} ${growPlusSize}ml${pack48}`,
        research_source: variant.includes('Xanh') ? 'https://nutifood.com.vn/san-pham/grow-plus-xanh' : variant.includes('Vàng') ? 'https://nutifood.com.vn/san-pham/grow-plus-vang' : 'https://nutifood.com.vn/san-pham/nutifood-grow-plus-do',
        reason: `Trang Nutifood xác nhận dòng GrowPLUS+ ${variant} là sản phẩm sữa pha sẵn; dung tích ${growPlusSize}ml và quy cách 48 hộp lấy từ nhãn catalog.${campaignOnlySuffix ? ' Mã chương trình bán hàng nội bộ được bỏ khỏi tên trưng bày.' : ''}`,
      }
    }
  }

  if (/^mì\s+din[h]?\s*dưỡng\s+khoai\s*tây\s+omachi\b/iu.test(raw) && /khuyến\s*mãi\s*2\s*gói/iu.test(raw)) {
    const isRib = /sườn\s*hầm\s*ngũ\s*quả/iu.test(raw)
    const flavor = isRib ? 'sườn hầm ngũ quả' : /xốt\s*bò\s*hầm/iu.test(raw) ? 'xốt bò hầm' : null
    const grams = raw.match(/(80|81)\s*g(?:r)?\b/iu)?.[1]
    if (flavor && grams) return {
      proposed_display_name: `Mì khoai tây Omachi ${flavor} ${grams}g (khuyến mãi 2 gói)`,
      research_source: isRib ? 'https://masanconsumer.com/uncategorized/mi-dinh-duong-khoai-tay-omachi-suon-ham-ngu-qua-goi-80gr/' : 'https://cooponline.vn/omachi-brand.omachi',
      reason: `Nhà sản xuất/nhà bán lẻ xác nhận đúng dòng Omachi ${flavor} và trọng lượng ${grams}g; khuyến mãi 2 gói được giữ theo catalog. Quy cách thùng không đưa vào nhãn của đơn vị bán lẻ “Gói”.`,
    }
  }

  if (/^nước\s+tương\s+chin-?su\b/iu.test(raw) && /khuyến\s*mãi/iu.test(raw) && /dầu\s+hào\s+chin-?su\s+400\s*g/iu.test(raw)) {
    const soySauce = /nấm\s*shiitake/iu.test(raw) ? 'Nước tương CHIN-SU nấm Shiitake 330ml'
      : /tỏi\s*ớt/iu.test(raw) ? 'Nước tương CHIN-SU tỏi ớt 330ml' : null
    if (soySauce) return {
      proposed_display_name: `${soySauce} (tặng dầu hào 400g)`,
      research_source: /shiitake/iu.test(raw) ? 'https://www.24h.com.vn/tin-tuc-am-thuc/nuoc-tuong-chin-su-nam-shiitake-nang-tam-am-thuc-a-dong-c677a1272321.html; https://aeoneshop.com/products/search/CHIN-SU' : 'https://masanconsumer.com/en/industry/gia-vi-industry/nuoc-tuong-gia-vi-industry/chin-su-soy-sauce-chili-garlic-330ml',
      reason: 'Nguồn bán lẻ/nhà sản xuất xác nhận đúng dòng nước tương CHIN-SU và dung tích 330ml; catalog ghi rõ quà dầu hào 400g. Mã khuyến mãi/qui cách thùng được lược khỏi tên trình bày.',
    }
  }

  if (/^tương\s+ớt\s+chin-?su\b/iu.test(raw) && /khuyến\s*mãi/iu.test(raw) && /250\s*gr/iu.test(raw)) {
    const isKetchup = /tương\s+cà\s+chin-?su/iu.test(raw)
    return {
      proposed_display_name: `Tương ớt CHIN-SU 500g (tặng ${isKetchup ? 'tương cà ' : ''}250g)`,
      research_source: 'https://masanconsumer.com/san-pham/thuong-hieu/; nhãn product_name catalog',
      reason: `Nhãn catalog ghi rõ tương ớt CHIN-SU 500g và quà tặng ${isKetchup ? 'tương cà ' : ''}250g; lược số chai/thùng khỏi tên của đơn vị bán “Chai”.`,
    }
  }

  const foldedRaw = accentFold(raw)
  if (/^solite\s+cuon\s+kem\b/u.test(foldedRaw) && /khuyen\s*mai/u.test(foldedRaw)) {
    const flavor = /kem\s+dau\s+do/u.test(foldedRaw) ? 'dâu đỏ'
      : /kem\s+dau/u.test(foldedRaw) ? 'dâu'
        : /kem\s+bo\s*sua/u.test(foldedRaw) ? 'bơ sữa'
          : /kem\s+la\s*dua/u.test(foldedRaw) ? 'lá dứa' : null
    const grams = raw.match(/(360|396)\s*g/iu)?.[1]
    if (flavor && grams) return {
      proposed_display_name: `Bánh bông lan cuộn Solite kem ${flavor} ${grams}g x 12 khay`,
      research_source: 'https://cooponline.vn/solite-brand.solite; https://satrafoods.com.vn/vn/san-pham/solite-cuon-kem-vi-dua-360g-396g.html',
      reason: 'Nguồn bán lẻ xác nhận đúng dòng bánh cuộn Solite, vị và trọng lượng trên catalog; số kiện/chiến dịch khuyến mãi không phải biến thể của chiếc bánh bán lẻ.',
    }
  }

  if (/^oliv\s+goi\s+xa\s+2in1\b/u.test(foldedRaw) && /650\s*ml/u.test(foldedRaw)) {
    const variant = /ckbb/u.test(foldedRaw) ? 'chắc khỏe bồng bềnh'
      : /phht/u.test(foldedRaw) ? 'phục hồi hư tổn' : null
    if (variant) return {
      proposed_display_name: `Dầu gội xả OLIV 2in1 ${variant} 650ml (+250ml quà tặng)`,
      research_source: /ckbb/u.test(foldedRaw) ? 'https://www.guardian.com.vn/oliv-goi-xa-2in1-ckbb-650ml.html' : 'https://www.guardian.com.vn/oliv-goi-xa-2in1-phht-650ml.html',
      reason: `Guardian xác nhận đúng dầu gội xả OLIV 2in1 ${variant} 650ml. Catalog có ghi quà DTSD 250ml nhưng chưa giải nghĩa chắc chữ viết tắt; giữ nguyên chi tiết trong product_name gốc.`,
    }
  }

  if (/^thực\s+phẩm\s+bổ\s+sung\s+hảo\s+hảo\b/iu.test(raw) && /tôm\s+chua\s+cay/iu.test(raw) && /quà\s+tặng\s+xuân\s+2026/iu.test(raw)) return {
    proposed_display_name: 'Mì Hảo Hảo tôm chua cay (quà Xuân 2026)',
    research_source: 'https://acecookvietnam.vn/product/mi-hao-hao/; https://acecookvietnam.vn/promotion/chuong-trinh-mi-hao-hao-khuyen-mai-thang-3-thang-4/',
    reason: 'Trang Acecook xác nhận mì Hảo Hảo tôm chua cay; catalog ghi quà Xuân 2026. Mã số không có đơn vị được bỏ khỏi tên trưng bày.',
  }

  if (/^thực\s+phẩm\s+bổ\s+sung\s+hảo\s+hảo\b/iu.test(raw)) {
    const variant = /tôm\s+xào\s+chua\s+ngọt/iu.test(raw) ? 'tôm xào chua ngọt'
      : /sa\s*t[ée]/iu.test(raw) ? 'sa tế hành tím'
        : /mì\s+chay/iu.test(raw) ? 'chay'
          : /mì\s+sườn/iu.test(raw) ? 'sườn heo tỏi phi'
            : /tôm\s+chua\s+cay/iu.test(raw) ? 'tôm chua cay' : null
    if (variant) return {
      proposed_display_name: `Mì Hảo Hảo ${variant}`,
      research_source: 'https://acecookvietnam.vn/promotion/the-le-chuong-trinh-khuyen-mai-sinh-nhat-hao-hao-vong-quay-may-man/; https://acecookvietnam.vn/en/announcementcat/noodle/',
      reason: `Acecook liệt kê mì Hảo Hảo vị ${variant}; số đếm/mã chương trình cuối tên catalog không có đơn vị nên không đưa vào tên sản phẩm.`,
    }
  }

  if (/^mì\s+ly\s+handy\s+hảo\s+hảo\b/iu.test(raw)) {
    const variant = /tôm\s+xào\s+chua\s+ngọt/iu.test(raw) ? 'tôm xào chua ngọt'
      : /tôm\s+chua\s+cay/iu.test(raw) ? 'tôm chua cay' : null
    if (variant) return {
      proposed_display_name: `Mì trộn Handy Hảo Hảo ${variant}`,
      research_source: 'https://acecookvietnam.vn/product/mi-to-tron-handy-hao-hao/',
      reason: `Trang Acecook xác nhận dòng mì trộn Handy Hảo Hảo vị ${variant}; số 24 trong nhãn nguồn là quy cách kiện, không phải thuộc tính của ly bán lẻ.`,
    }
  }

  if (/^sudd\s+gp\s*\+/iu.test(raw) && /(?:\b|h)110\s*ml/iu.test(raw) && /đô|đỏ/iu.test(raw) && /sdd/iu.test(raw)) return {
    proposed_display_name: `Sữa GrowPLUS+ Suy dinh dưỡng Đỏ 110ml${pack48}`,
    research_source: 'https://nutifood.com.vn/san-pham/nutifood-grow-plus-do',
    reason: 'Tên viết tắt SUDD/GP+/SDD, màu đỏ và 110ml khớp dòng GrowPLUS+ Đỏ trên trang Nutifood; quy cách 48 hộp lấy từ catalog.',
  }

  if (/^xxtt\s+din[h]?\s*dưỡng\s+heo\s+gói\s+175\s*g/iu.test(raw)) return {
    proposed_display_name: 'Xúc xích dinh dưỡng heo Vissan gói 175g',
    research_source: 'https://vissanmart.com/hanoi/xuc-xich-dinh-duong-heo-goi-175g.html',
    reason: 'Vissanmart có đúng sản phẩm xúc xích dinh dưỡng heo gói 175g; phần mã XXTT không cần đưa vào tên trưng bày.',
  }

  if (/^xxtt\s+heo\s+(18|70)\s*g\b/iu.test(raw)) {
    const grams = raw.match(/^xxtt\s+heo\s+(18|70)\s*g\b/iu)?.[1]
    return {
      proposed_display_name: `Xúc xích heo ${grams}g`,
      research_source: grams === '18' ? 'https://www.vissanmart.com/hanoi/thuc-pham-che-bien.html?cat=4; https://www.kingfoodmart.com/xuc-xich' : 'https://www.vissanmart.com/hanoi/thuc-pham-che-bien.html?cat=4',
      reason: `Nhà bán lẻ xác nhận xúc xích heo ${grams}g; catalog không ghi thương hiệu nên chỉ đặt tên theo loại hàng và khối lượng, không suy đoán hãng.`,
    }
  }

  if (/^xxtt\s+hạt\s+điều\s+rang\s+bơ\s+70\s*g\b/iu.test(raw)) return {
    proposed_display_name: 'Hạt điều rang bơ 70g',
    research_source: 'Nhãn product_name catalog; bỏ mã XXTT không phải thuộc tính đã nhận diện.',
    method: 'deterministic',
    reason: 'Loại hạt, cách rang, vị bơ và khối lượng ghi trực tiếp trong catalog; mã XXTT không gắn với tên thương hiệu xác định.',
  }

  if (/^nutimilk\s+st\s+100\s+điểm\b/iu.test(raw) && /tiệt\s*trùng\s+có\s*đường/iu.test(raw)) {
    const ml = raw.match(/(110|180|220)\s*ml/iu)?.[1]
    if (ml) return {
      proposed_display_name: `Sữa tươi tiệt trùng NutiMilk 100 Điểm có đường ${ml}ml`,
      research_source: 'https://embebe.baby/; https://websosanh.vn/s/s%E1%BB%AFa%2Bt%C6%B0%C6%A1i%2B100%2B%C4%91i%E1%BB%83m.htm',
      reason: 'Nhà bán lẻ xác nhận dòng sữa tươi tiệt trùng NutiMilk 100 Điểm có đường; dung tích lấy theo catalog.',
    }
  }

  if (/^dầu\s+cook\s+(?:đỏ|đô)\s+mt\s+(1|2|5)\s*l\b/iu.test(raw)) {
    const liters = raw.match(/\b(1|2|5)\s*l\b/iu)?.[1]
    return {
      proposed_display_name: `Dầu ăn Cook đỏ ${liters}L`,
      research_source: 'https://dauthau.asia/en/result/awarded-contractor/providing-food-for-preschool-children-in-the-school-year-2025-2026-2341657.html; https://dauthau.asia/ketqua/luachon-nhathau/cung-cap-thuc-pham-nguyen-vat-lieu-dau-vao-phuc-vu-cho-bua-an-cua-hoc-sinh-ban-tru-nam-hoc-2026-2027-3127445.html',
      reason: 'Nguồn cung ứng ghi đúng dầu Cook đỏ theo dung tích; sửa lỗi OCR “đô” thành “đỏ” trong dòng này và bỏ mã MT khỏi tên trưng bày.',
    }
  }

  if (/^cá\s+xốt\s+cà\s+kos\s+155\s*g\b/iu.test(raw) || /^cà\s+xốt\s+cà\s+kos\s+155\s*g\b/iu.test(raw)) return {
    proposed_display_name: 'Cá xốt cà KOS 155g',
    research_source: 'https://minhcaumart.vn/san-pham/search-result.html?keyword=C%C3%A1&start=120; https://mhfarm.vn/san-pham/ca-xot-ca-kos-155g/',
    reason: 'Nhà bán lẻ ghi đúng cá xốt cà KOS 155g; catalog có lỗi OCR “cà” ở chữ “cá”.',
  }

  if (/^tương\s+ớt\s+pet\s+830\s*x\s*12\b/iu.test(raw)) return {
    proposed_display_name: 'Tương ớt PET 830g',
    research_source: 'https://cholimexfood.com.vn/wp-content/uploads/2018/20180806/2018_08_06_13_22_44.pdf; https://vedan.com.vn/san_pham_kinh_doanh/tuong-ot-vedan/',
    reason: 'Tài liệu nhà sản xuất xác nhận tương ớt có quy cách chai PET 830g và thùng 12 chai; tên không gắn thương hiệu vì catalog không ghi rõ hãng.',
  }

  if (/^bánh\s*gout[eé]\s+(4|8)\s*p\b/iu.test(raw)) {
    const pieces = raw.match(/^bánh\s*gout[eé]\s+(4|8)\s*p\b/iu)?.[1]
    const seeds = /hạt/iu.test(raw) ? ' hạt' : ''
    return {
      proposed_display_name: `Bánh quy Gouté${seeds} ${pieces}P`,
      research_source: 'https://www.mondelezinternational.com/vietnam/documents/; https://dauthau.asia/ketqua/luachon-nhathau/goi-thau-mua-sam-hang-hoa-banh-keo-nuoc-uong-giai-khat-giua-gio-phuc-vu-lop-tap-huan-tof-thuoc-du-an-nong-2551442.html',
      reason: `Nguồn catalog và nhà bán lẻ xác nhận dòng bánh quy Gouté${seeds} ${pieces}P; mã 3Y21 là mã chiến dịch, không phải thuộc tính sản phẩm.`,
    }
  }

  if (/^bánh(?:\s+ăn\s*sáng)?\s*c'?est\s*5p[- ]*gà(?=$|[\s_-])/iu.test(raw) && !/wcup/iu.test(raw)) return {
    proposed_display_name: 'Bánh ăn sáng C’est Bon vị gà 5P',
    research_source: 'https://orion.vn/san-pham/san-pham/banh-an-sang-cest-bon-soi-thit-ga-sot-kem-pho-mai/; https://nhaphanphoibanhkeo.vn/san-pham/banh-an-sang-cest-bon-baguette-5p',
    reason: `Trang Orion và nhà bán lẻ xác nhận đây là bánh ăn sáng C’est Bon dòng gà 5P; mã năm trong catalog là mã chiến dịch.${/wcup/iu.test(raw) ? ' Hậu tố WCUP có thể là quà kèm nhưng chưa có căn cứ xác nhận món quà, nên không thêm vào tên hàng.' : ''}`,
  }

  if (/^bánhjboypm\s*31[.,]6\s*g/iu.test(raw)) return {
    proposed_display_name: 'Bánh JBoy phô mai 31,6g',
    research_source: 'https://camelliacorp.com/qua-tang-1-6-camellia-gift-giai-phap-qua-tang-in-an-chuyen-nghiep/',
    reason: 'Nhà bán lẻ/đơn vị quà tặng ghi đúng bánh JBoy phô mai 31,6g; mã WEHVBD và 4Y26 là mã chương trình được bỏ khỏi tên mặt hàng.',
  }

  if (/^(?:bê khỏe|bé khỏe|xúc xích bé khỏe)\s+heo\s+hầm\s+hạt\s+sen/iu.test(raw)) {
    const grams = raw.match(/(21|30)\s*g/iu)?.[1]
    const count = raw.match(/(?:\*|x)\s*(50)\b/iu)?.[1]
    if (grams) return {
      proposed_display_name: `Xúc xích Bé Khỏe heo hầm hạt sen ${grams}g${count ? ` x ${count}` : ''}`,
      research_source: 'https://xuxifarm.com/bekhoe/3-B%C3%A9%20kh%E1%BB%8Fe.html; https://icheck.vn/san-pham/xuc-xich-vi-heo-ham-hat-sen-be-khoe-tui-300-g-10-cay-x-30-g-8936057390523',
      reason: 'Trang Xuxifarm xác nhận Bé Khỏe là dòng xúc xích heo hầm hạt sen; catalog ghi 21g hoặc 30g và số lượng 50, được giữ nguyên mà không suy đoán loại bao kiện.',
    }
  }

  if (/^xuxifarm\s+xúc\s+xích\s+chấm\s+chấm\s+ca(?:l)?ichi\s+ly\s+15\s*g/iu.test(raw)) return {
    proposed_display_name: 'Xúc xích ly Xuxifarm Chấm Chấm sốt cà Ichi 80g (48+8 ly)',
    research_source: 'https://www.xuxifarm.com/xucxichly/15-X%C3%9AC%20X%C3%8DCH%20LY%20CH%E1%BA%A4M%20CH%E1%BA%A4M%20%20.html; https://novaconsumerdistribution.vn/data/uploads/024-AFF-2022%20TPBS%20XX%20Xuxifarm%20ch%E1%BA%A5m%20ch%E1%BA%A5m%20s%E1%BB%91t%20c%C3%A0%20Ichi.pdf',
    reason: 'Trang Xuxifarm và hồ sơ công bố sản phẩm xác nhận xúc xích ly Chấm Chấm sốt cà Ichi 80g; catalog ghi quy cách khuyến mãi 48+8 ly.',
  }

  if (/^al\s+biển\s*xanh\b/iu.test(raw)) return {
    proposed_display_name: 'Kẹo dẻo AL biển xanh 24g',
    research_source: 'https://anquyenfood.myharavan.com/collections/san-pham',
    reason: 'Nhà bán lẻ ghi đúng tên kẹo dẻo AL biển xanh 24g; số dây/gói là quy cách sỉ nên bỏ khỏi tên sản phẩm.',
  }

  if (/^al\s*jelly\s+vũ\s*trụ\s*kỳ\s*thú/iu.test(raw)) return {
    proposed_display_name: 'Kẹo dẻo AL Jelly vũ trụ kỳ thú 24g',
    research_source: 'https://minhcaumart.vn/san-pham/search-result.html?keyword=K%E1%BA%B9o&start=760',
    reason: 'Nhà bán lẻ ghi đúng tên AL Jelly vũ trụ kỳ thú 24g; mã khuyến mãi và quy cách kiện được lược khỏi tên bán lẻ.',
  }

  if (/^(?:cck[- ]d[oò]|cc\s+(?:k\.d[eẻ]o|k\.đ[eè]o|d\.d[eẻ]o))\s+maxi\s+t?ubes?\b/iu.test(raw) && /24\s*g/iu.test(raw)) return {
    proposed_display_name: 'Kẹo dẻo Chupa Chups Maxi Tubes 24g',
    research_source: 'https://cooponline.vn/chupa-chups-brand.chupa-chups; https://gopimart.com/',
    reason: 'Danh mục bánh kẹo và nhà bán lẻ khớp Chupa Chups Maxi Tubes 24g; mã OCR/kiện trong catalog được lược khỏi tên gói bán lẻ.',
  }

  const chewyCandy = raw.match(/^cc\s+kẹo\s+dẻo\s+(topmix|pandabear|sourbites|minicrawlers|cool\s+cola|cool\s+cold|mini\s*tubes|maxi\s*tubes)\b/iu)
  if (chewyCandy && /24\s*g/iu.test(raw)) {
    const brand = chewyCandy[1].toLocaleLowerCase('vi-VN').replace(/\b\w/gu, letter => letter.toLocaleUpperCase('vi-VN'))
    const displayBrand = brand.replace('Pandabear', 'Panda Bear').replace('Sourbites', 'Sour Bites').replace('Minicrawlers', 'Mini Crawlers').replace('Cool Cola', 'Cool Cola').replace('Cool Cold', 'Cool Cold').replace('Minitubes', 'Mini Tubes').replace('Maxi Tubes', 'Maxi Tubes')
    return {
      proposed_display_name: `Kẹo dẻo ${displayBrand} 24g`,
      research_source: null,
      method: 'deterministic',
      reason: 'Tên loại kẹo, dòng/vị và khối lượng đã có trong nhãn catalog; bỏ tiền tố CC và mã thùng/dây khỏi tên bán lẻ.',
    }
  }

  if (/^cc\s+k\.?dẻo\s+sour\s*belt\s+1\s*m/iu.test(raw)) return {
    proposed_display_name: 'Kẹo dẻo Sour Belt 1m 45g',
    research_source: 'https://7-eleven.vn/combo/do-an-vat-111?bundle_id=119',
    reason: 'Catalog ghi rõ kẹo dẻo Sour Belt 1m và khối lượng 45g; 7-Eleven có bán đúng dòng Sour Belt 1 mét. Số túi/dây là quy cách thùng, đơn vị bán là túi.',
  }

  if (/^cc\s+kẹo\s+mút\s+(?:hương\s+hỗn\s+hợp|sắc\s*màu)/iu.test(raw)) {
    const flavor = /sắc\s*màu/iu.test(raw) ? 'sắc màu' : 'hương hỗn hợp'
    const grams = raw.match(/(9[.,]3)\s*g/iu)?.[1]?.replace('.', ',')
    if (grams) return {
      proposed_display_name: `Kẹo mút ${flavor} ${grams}g`,
      research_source: null,
      method: 'deterministic',
      reason: 'Loại kẹo, hương/vị và khối lượng từng chiếc được ghi trực tiếp trong catalog; bỏ mã số kiện không có ý nghĩa trên nhãn lẻ.',
    }
  }

  if (/^al\s+(?:jelly|kẹo\s+(?:dẻo|đèo))\b/iu.test(raw) && !/votksthái|biển\s*xanh|bánh\s*xanh/iu.test(raw)) {
    const size = /24\s*g/iu.test(raw) ? '24g' : null
    const flavor = /vũ\s*trụ\s*kỳ\s*thú/iu.test(raw) ? 'vũ trụ kỳ thú'
      : /vịt\s*vui\s*nhộn/iu.test(raw) ? 'vịt vui nhộn'
        : /topmin/iu.test(raw) ? 'Topmin'
          : /sữa\s*đen/iu.test(raw) ? 'vị sữa đen'
            : /tím\s*nho|tim\s*nho/iu.test(raw) ? 'tím nho'
              : /tim\s*đào/iu.test(raw) ? 'tim đào'
                : /tim\s*nhỏ/iu.test(raw) ? 'tim nhỏ'
                  : /đào/iu.test(raw) ? 'vị đào'
                    : /nho/iu.test(raw) ? 'vị nho'
                  : /dâu/iu.test(raw) ? 'vị dâu' : null
    if (flavor && size) return {
      proposed_display_name: `Kẹo dẻo AL Jelly ${flavor} ${size}`,
      research_source: /tim\s*đào|tím\s*nho|tim\s*nho/iu.test(raw) ? 'https://anquyenfood.myharavan.com/collections/san-pham' : null,
      method: /tim\s*đào|tím\s*nho|tim\s*nho/iu.test(raw) ? 'web_research' : 'deterministic',
      reason: 'Tên dòng AL Jelly, hình/vị và khối lượng được giữ theo catalog và danh mục bánh kẹo; bỏ quy cách dây/thùng khỏi tên gói bán lẻ.',
    }
  }

  if (/^al\s+kẹo\s+mút\s+dâu\s+kem\b/iu.test(raw)) return {
    proposed_display_name: 'Kẹo mút AL vị dâu kem 10g',
    research_source: null,
    method: 'deterministic',
    reason: 'Loại kẹo, thương hiệu, vị và khối lượng từng chiếc được ghi trên catalog; lược số gói trong kiện bán sỉ.',
  }

  if (/^mt\s+peppermint\b/iu.test(raw) && /17[.,]5\s*g/iu.test(raw)) return {
    proposed_display_name: 'Kẹo Mentos vị bạc hà 17,5g',
    research_source: 'https://dp-consumer.com/product-category/confectionery/candy-confectionery/page/9/',
    reason: 'Danh mục nhà phân phối xác nhận MT Peppermint là kẹo Mentos vị bạc hà 17,5g; mã hộp/dây là quy cách bán sỉ.',
  }

  if (/^mt\s+nano\b/iu.test(raw)) return null

  if (/^(?:bánh\s*gạo\s*an|bánhgaoan|bgao\s*an)/iu.test(raw)) {
    const flavor = /chà\s*bông/iu.test(raw) ? 'chà bông'
      : /nấm\s*hương/iu.test(raw) ? 'nấm hương'
        : /nếp\s*cẩm\s*dừa/iu.test(raw) ? 'nếp cẩm dừa'
          : /cơm\s*sen|cốm\s*sen/iu.test(raw) ? 'cốm sen'
            : /k.?tay\s*p.?mai|khoai\s*tây.*phô\s*mai/iu.test(raw) ? 'khoai tây phô mai nướng'
              : /ngô/iu.test(raw) ? 'ngô nướng bơ'
                : /tự\s*nhiên|tựnhiên/iu.test(raw) ? 'tự nhiên'
                  : /t[aáả]o/iu.test(raw) ? 'tảo biển'
                : /vững|vừng/iu.test(raw) ? 'vừng' : null
    const pieces = raw.match(/(10|12|14|16)\s*p(?=$|[\s_-])/iu)?.[1]
    if (flavor) return {
      proposed_display_name: `Bánh gạo An vị ${flavor}${pieces ? ` (${pieces}P)` : ''}`,
      research_source: OFFICIAL_SOURCES.orion,
      reason: `Trang Orion xác nhận dòng bánh gạo An và vị ${flavor}; mã 14P/12P được giữ nguyên theo catalog.${/vững/iu.test(raw) ? ' Lỗi gõ “vững” được sửa thành “vừng” theo tên sản phẩm Orion.' : ''}${/cơm\s*sen/iu.test(raw) ? ' “Cơm sen” được chuẩn hóa thành “Cốm Sen” theo tên dòng sản phẩm Orion.' : ''}${/wcup/iu.test(raw) ? ' Hậu tố WCUP có thể là quà kèm nhưng chưa có căn cứ xác nhận món quà, nên không thêm vào tên hàng.' : ''}`,
    }
  }

  if (/^kun\s+stc\b/iu.test(raw)) {
    const volume = raw.match(/(110|180)\s*ml/iu)?.[1]
    if (volume) {
      const flavor = /kẹo\s*bông\s*gòn/iu.test(raw) ? 'hương táo kẹo bông gòn'
        : /hương\s*dâu/iu.test(raw) ? 'hương dâu'
          : /hương\s*cam/iu.test(raw) ? 'hương cam'
            : /hương\s*trái\s*cây/iu.test(raw) ? 'hương trái cây' : null
      if (flavor) return {
        proposed_display_name: `Sữa trái cây Kun ${flavor} ${volume}ml${/x\s*48/iu.test(raw) ? ' x 48 hộp' : ''}`,
        research_source: 'https://lofkun.vn/products/kun-sua-chua-uong-huong-kem-dau-co-thach-thung-48-hop-x-170ml-1; https://www.lof.vn/vi/brand/kun?type=3',
        reason: 'Danh mục LOF xác nhận thương hiệu Kun và dòng thức uống sữa trái cây; vị, dung tích và quy cách được lấy từ catalog.',
      }
    }
  }

  if (/^(?:quần\s+hug|quần\s+hg)\s+skin\s*care|^quần\s+hug\s+skin\s*care/iu.test(raw)) {
    const size = raw.match(/\b(xs|s|m|l|xl|xxl)\b/iu)?.[1]?.toLocaleUpperCase('vi-VN')
    const count = raw.match(/\((\d+)\s*m\s*\+/iu)?.[1]
    const extraDiapers = raw.match(/\+\s*(\d+)\s*m\s+quần/iu)?.[1]
    const wipes = raw.match(/khăn\s*ướt.*?(\d+)\s*m/iu)?.[1]
    if (size) return {
      proposed_display_name: `Tã quần Huggies Skin Care size ${size}${count ? ` (${count} miếng${extraDiapers ? ` + ${extraDiapers} miếng` : ''}${wipes ? ` + khăn ướt ${wipes} miếng` : ''})` : ''}`,
      research_source: 'https://www.huggies.com.vn/cham-soc-be/cham-soc-suc-khoe-cho-be/cach-chon-size-bim-ta-huggies-cho-be',
      reason: 'Trang Huggies xác nhận dòng tã quần Skin Care và các cỡ; số miếng/khăn ướt được giữ từ catalog.',
    }
  }

  if (/^quần\s+hug\s+skin\s+perfect\s+nb1/iu.test(raw)) {
    const pads = raw.match(/\((\d+)\s*m\s*\+/iu)?.[1]
    const extra = raw.match(/\+\s*(\d+)\s*m\s*nb1/iu)?.[1]
    if (pads && extra) return {
      proposed_display_name: `Miếng lót Huggies Skin Perfect NB1 ${pads} + ${extra} miếng`,
      research_source: 'https://www.huggies.com.vn/cham-soc-be/cham-soc-suc-khoe-cho-be/cach-chon-size-bim-ta-huggies-cho-be',
      reason: 'Tên dòng và size sơ sinh lấy từ catalog Huggies; số miếng khuyến mãi được giữ nguyên.',
    }
  }

  if (/^xm[ée]n\s+dg\s+fire\s+650\s*g/iu.test(raw) && /aqua\s*150\s*g/iu.test(raw)) return {
    proposed_display_name: 'Dầu gội X-Men Fire 650g (kèm Aqua 3in1 150g)',
    research_source: 'https://cooponline.vn/x-men-brand.x-men',
    reason: 'Nhà bán lẻ xác nhận X-Men Fire là dầu gội 650g; nhãn catalog ghi rõ quà Aqua 3in1 150g, được giữ trong ngoặc.',
  }

  if (/^afc\s+rau\s+215[.,]6\s*g/iu.test(raw) && /hạt\s*thảo\s*mộc|hatthaomoc/iu.test(raw)) return {
    proposed_display_name: 'Bánh cracker AFC vị rau 215,6g (tặng hạt thảo mộc)',
    research_source: 'https://www.mondelezinternational.com/vietnam/documents/index.html',
    reason: 'Danh mục Mondelez xác nhận AFC cracker vị rau; catalog ghi khối lượng 215,6g và quà hạt thảo mộc. Mã khay/thùng không phải tên mặt hàng bán lẻ.',
  }

  if (/^bánh\s+danisa\s+butter\s+cookies\b/iu.test(raw) && /(454|681|908)\s*g/iu.test(raw)) {
    const grams = raw.match(/(454|681|908)\s*g/iu)?.[1]
    return {
    proposed_display_name: `Bánh quy bơ Danisa ${grams}g`,
    research_source: 'https://www.aeon.com.vn/wp-content/uploads/2026/01/mn-2_compressed.pdf; https://mmpro.vn/product/banh-quy-bo-danisa-681g.html',
    reason: `Nguồn bán lẻ xác nhận bánh quy bơ Danisa; khối lượng ${grams}g lấy theo catalog, lược số kiện và ghi chú khuyến mãi khỏi tên mặt hàng.`,
    }
  }

  if (/orchid/iu.test(raw) && /(2|4[.,]5|25)\s*(?:l|kg)\b/iu.test(raw)) {
    const volume = raw.match(/(2|4[.,]5|25)\s*(l|kg)\b/iu)
    const amount = `${volume[1].replace('.', ',')}${volume[2].toUpperCase()}`
    return {
      proposed_display_name: `Dầu thực vật Orchid${/25\s*kg/iu.test(raw) ? ' can' : ''} ${amount}`,
      research_source: /4[.,]5\s*l/iu.test(raw) ? 'https://shopee.vn/D%E1%BA%A7u-Th%E1%BB%B1c-V%E1%BA%ADt-H%E1%BA%A3o-H%E1%BA%A1ng-OrChid-4.5L--5L--7.5L--9.8L-i.71249314.27268032958' : 'https://thucphamgiatot.com.vn/dau-thuc-vat-orchid-2-lit.html; https://www.calofic.com.vn/wp-content/uploads/portfolio/Danh-muc-san-pham-tu-cong-bo.pdf',
      reason: `Nguồn bán lẻ/nhà sản xuất xác nhận Orchid là dầu thực vật; dung tích ${amount} lấy từ catalog.`,
    }
  }

  const size = raw.match(/(\d+(?:[.,]\d+)?)\s*(g|gr|kg|ml|l)\b/iu)?.[1]
  const sizeUnit = raw.match(/\d+(?:[.,]\d+)?\s*(g|gr|kg|ml|l)\b/iu)?.[1]?.toLocaleLowerCase('vi-VN').replace('gr', 'g')
  if (/^sca\b/iu.test(raw) && size) {
    const brand = /th\s+true\s+milk/iu.test(raw) ? 'TH true YOGURT' : /\bvnm\b|vinamilk/iu.test(raw) ? 'Vinamilk' : /\bstar\b/iu.test(raw) ? 'Star' : null
    if (brand) {
      const variant = /n[eế]p\s*c[ẩa]m/iu.test(raw) ? 'nếp cẩm'
        : /nha\s*đam|nha\s*dam|nham\s*dam/iu.test(raw) ? 'nha đam'
          : /kh[oô]ng\s*đường|khong\s*duong/iu.test(raw) ? 'không đường'
            : /[ií]t\s*đường|it\s*duong/iu.test(raw) ? 'ít đường'
              : /c[oó]\s*đường|co\s*duong/iu.test(raw) ? 'có đường' : null
      if (variant) {
      const name = variant === 'nếp cẩm' ? `Sữa chua nếp cẩm ${brand}` : `Sữa chua ăn ${brand} ${variant}`
        const source = brand === 'TH true YOGURT' ? 'https://www.thmilk.vn/products/sua-chua-an-nha-dam-tu-nhien/' : 'https://www.vinamilk.com.vn/products/sua-chua-vinamilk-nha-dam-it-duong'
        return {
          proposed_display_name: `${name} ${size}${sizeUnit}${pack48}`,
          research_source: source,
          reason: 'Tên loại sữa chua, nhãn hiệu, vị/độ đường và khối lượng được đối chiếu với nhãn catalog và danh mục chính thức của nhà sản xuất.',
        }
      }
    }
  }

  if (/^sttt\b/iu.test(raw) && /ít\s*đường/iu.test(raw)) {
    const sizeMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*(ml|l)\b/iu)
    if (sizeMatch && (/\bvnm\b|vinamilk/iu.test(raw) || /th\s+true\s+milk/iu.test(raw))) {
      const brand = /th\s+true\s+milk/iu.test(raw) ? 'TH true MILK' : 'Vinamilk'
      const vol = `${sizeMatch[1]}${sizeMatch[2].toLocaleLowerCase('vi-VN')}`
      return {
        proposed_display_name: `Sữa tươi tiệt trùng ít đường ${brand} ${vol}${pack48}`,
        research_source: brand === 'Vinamilk' ? 'https://www.vinamilk.com.vn/products/sua-tuoi-tiet-trung-it-duong' : OFFICIAL_SOURCES.thmilk,
        reason: 'Viết tắt loại sữa tươi tiệt trùng, nhãn hiệu, biến thể ít đường và dung tích được xác nhận bằng catalog và thông tin nhà sản xuất.',
      }
    }
  }

  if (/^cà\s+phê\s+wake\s*[- ]?up\s+sài\s+gòn\b/iu.test(raw) && /24\s*gói/iu.test(raw) && /19\s*g/iu.test(raw)) return {
    proposed_display_name: 'Cà phê Wake-Up Sài Gòn 24 gói x 19g',
    research_source: 'https://genshai.com.vn/products/8934683007044; https://emartmall.com.vn/index.php?order=ASC&path=47_62_63&product_id=114595&route=product%2Fproduct&sort=pd.name',
    reason: 'Nhà bán lẻ xác nhận đúng cà phê Wake-Up Sài Gòn 24 gói x 19g; số 20 bịch là quy cách thùng, còn đơn vị bán trong catalog là bịch.',
  }

  if (/^g7\s+3\s*in\s*1\b/iu.test(raw)) {
    const count = raw.match(/\b(\d+)\s*(?:stick|sachet)/iu)?.[1]
    const grams = raw.match(/(\d+(?:[.,]\d+)?)\s*g\b/iu)?.[1]
    if (count && grams) return {
      proposed_display_name: `Cà phê hòa tan G7 3in1 ${grams}g x ${count} gói`,
      research_source: 'https://trungnguyenlegend.com/wp-content/uploads/2019/11/35.-G7-3-IN-1.pdf',
      reason: 'Dạng cà phê hòa tan, công thức 3in1, khối lượng mỗi gói và số gói được lấy trực tiếp từ nhãn catalog.',
    }
  }

  if (/\b(?:heineken|tiger)\b[\s\S]*?\b(?:bia|beer|crystal|silver)\b/iu.test(raw) || /^bia\s+(?:heineken|tiger)/iu.test(raw) || /\b(?:heineken|tiger)\b/iu.test(raw) && /\b(?:can|lon|ctn|case)\b/iu.test(raw)) {
    const brand = /tiger/iu.test(raw) ? (/crystal/iu.test(raw) ? 'Tiger Crystal' : 'Tiger') : 'Heineken Silver'
    const mlMatch = raw.match(/\b(250|330)\s*(?:ml|x\s*24c|x\s*24\s*c|cl)?/iu)
    const ml = /33\s*cl/iu.test(raw) ? '330' : mlMatch?.[1]
    const count = raw.match(/(?:\*|x)\s*24\s*(?:c|lon)?/iu)?.[0] ? '24 lon' : raw.match(/\b24\s*\*\s*33\s*cl/iu) ? '24 lon' : null
    if (ml) return {
      proposed_display_name: `Bia ${brand} ${ml}ml${count ? ` x ${count}` : ''}`,
      research_source: 'Nhãn gốc ghi thương hiệu, loại bia, dung tích và quy cách lon; không suy ra thuộc tính khác.',
      reason: 'Chuẩn hóa cách ghi dung tích và quy cách lon; giữ nguyên thương hiệu/biến thể ghi trên catalog.',
    }
  }

  if (/\bchay\s+thanh\s+d[uũ]ng\b/iu.test(raw)) {
    const type = raw.match(/^(chả\s+lụa|gà\s+lát|chả\s+rau\s+củ|sườn\s+non|chả\s+bò|chả\s+quế|giò\s+thủ|nước\s+mắm)/iu)?.[1]
    if (type && size) {
      const formatted = type.toLocaleLowerCase('vi-VN').replace(/^./u, char => char.toLocaleUpperCase('vi-VN'))
      const amount = sizeUnit === 'kg' ? `${size}kg` : `${size}${sizeUnit}`
      return {
        proposed_display_name: `${formatted} chay Thanh Dũng ${amount}`,
        research_source: 'Nhãn product_name và đơn vị bán hiện có; chuẩn hóa xác định, không bổ sung thuộc tính.',
        reason: 'Loại sản phẩm chay, nhãn hiệu và khối lượng/thể tích đều hiện rõ trên catalog; chỉ chuẩn hóa cách viết.',
      }
    }
  }

  if (/\b(?:creamer\s+đặc|sữa\s+đặc|sdcđ|sđcđ|sdcd)/iu.test(raw)) {
    const weight = raw.match(/(\d+(?:[.,]\d+)?)\s*(kg|g)\b/iu)
    const amount = weight ? `${weight[1]}${weight[2].toLocaleLowerCase('vi-VN')}` : null
    if (amount && /ông\s*thọ|ong\s*tho/iu.test(raw)) return {
      proposed_display_name: `Sữa đặc Ông Thọ${/đỏ|do\b/iu.test(raw) ? ' đỏ' : ''}${/không\s*đường/iu.test(raw) ? ' không đường' : ''} ${amount}`,
      research_source: 'Nhãn product_name và đơn vị bán hiện có; tên Ông Thọ và màu đỏ được ghi trực tiếp trên catalog.',
      reason: 'Tên sữa đặc, nhãn hiệu/bao bì và khối lượng lấy trực tiếp từ catalog; chỉ mở rộng chữ viết tắt quen thuộc.',
    }
    if (amount && /ngoi\s*sao\s*phuong\s*nam|nspn/iu.test(raw)) {
      const color = /xanh\s*bi[eể]n/iu.test(raw) ? 'xanh biển' : /xanh\s*l[aá]/iu.test(raw) ? 'xanh lá' : null
      return {
        proposed_display_name: `Sữa đặc có đường Ngôi Sao Phương Nam${color ? ` ${color}` : ''} ${amount}`,
        research_source: 'Nhãn product_name và đơn vị bán hiện có; nhãn NSPN, biến thể màu và khối lượng được giữ nguyên.',
        reason: 'Loại sữa, nhãn hiệu viết tắt, màu bao bì và khối lượng đều thể hiện trong catalog; không đổi sản phẩm.',
      }
    }
  }

  if (/^bánh\s+quy\s+sữa\s+roma\s+d-maxx\s+marie\b/iu.test(raw)) {
    const weight = raw.match(/\b(\d+)\s*g\b/iu)?.[1]
    if (weight) return {
      proposed_display_name: `Bánh quy sữa Marie Roma D-Maxx ${weight}g (24 x 22g)`,
      research_source: 'Nhãn product_name; tên Marie, Roma, D-Maxx và quy cách 24 x 22g được giữ từ catalog.',
      reason: 'Tên loại bánh, dòng Marie, nhãn và quy cách có sẵn trên nhãn gốc; bỏ chữ “normal” không mang nghĩa biến thể.',
    }
  }

  return null
}

function manualReason(product) {
  const name = String(product.product_name || '')
  if (String(product.unit || '').toLocaleLowerCase('vi-VN') === 'vnd' || /chiết khấu|voucher|giảm trừ/iu.test(name)) {
    return 'Dòng chiết khấu/giá trị hóa đơn, không xác định đây là một mặt hàng bán lẻ.'
  }
  if (/khuyến mãi|\bpromo\b|\btặng\b|quà tặng|\bvoucher\b/iu.test(name)) {
    return 'Tên nguồn gộp hàng chính với quà/khuyến mãi; cần xác nhận thành phần SKU và quy cách trước khi đặt tên ngắn.'
  }
  if (/^bánh\s*.*cest5p.*(?:pm|wcup)/iu.test(name)) return 'Mã PM/WCUP có thể chỉ vị hoặc quà kèm ly; chưa xác minh được biến thể C’est Bon và bộ hàng để tách an toàn.'
  if (/^xxtt\b/iu.test(name)) return 'Mã XXTT đứng trước nhiều nhóm hàng khác nhau (xúc xích, hạt điều); chưa xác định đây là tên dòng hay mã nhà cung cấp cho SKU này.'
  if (/^mt\s+nano\b/iu.test(name)) return 'Tên Mentos Nano có vị và quy cách dạng khay chưa khớp được với nguồn sản phẩm đủ chính xác.'
  if (/^bgao\s*an\b/iu.test(name) && /wcup/iu.test(name)) return 'Tên An vị khoai tây phô mai đã nhận diện, nhưng mã “WCUP” có thể là quà ly/khuyến mãi kèm theo; chưa xác minh được bộ bán.'
  if (/wehvbd|bánhjboypm/iu.test(name)) return 'Tên có mã OCR/chương trình dính liền và chưa tách được tên mặt hàng/quà tặng an toàn.'
  if (/^cck\b|^cc\s+.*\b(?:maxi\s*tubes?|k\.?đ[eẻ]o|k\.?d[eẻ]o|d\.?d[eẻ]o)/iu.test(name)) return 'Tên kẹo còn mã/viết tắt OCR; chưa ghép được chắc chắn với một sản phẩm và vị cụ thể.'
  if (/^al\s+jelly-votksthái|^al\s+biển\s+xanh|^al\s+bánh\s+xanh/iu.test(name)) return 'Tên dòng AL và biến thể còn lỗi gõ/viết tắt, chưa tìm được sản phẩm khớp chính xác để chuẩn hóa an toàn.'
  if (/\b(?:cck|kđhtc|kdhtc|nđ|ndfc|sudd|spddp?s?|tpbs|s\s*đd|lkm|tba|bkd)\b/iu.test(name)) {
    return 'Còn mã/viết tắt từ hóa đơn chưa giải nghĩa chắc chắn; không tự thêm loại hàng hoặc biến thể.'
  }
  if (/\btr[oò]n\s*x[eé]\b/iu.test(name)) {
    return 'Cụm mô tả “tròn xé” chưa được khớp chắc với tên sản phẩm chính thức.'
  }
  if (name.length > 90) return 'Mô tả dài chứa nhiều quy cách/thuộc tính; chưa tách được tên món hàng khỏi bao kiện.'
  return 'Tên nguồn còn thiếu loại hàng/biến thể rõ ràng để viết nhãn ngắn mà không suy đoán.'
}

function isAmbiguous(product) {
  const name = String(product.product_name || '')
  return String(product.unit || '').toLocaleLowerCase('vi-VN') === 'vnd'
    || /chiết khấu|voucher|giảm trừ|khuyến mãi|\bpromo\b|\btặng\b|quà tặng/iu.test(name)
    || /\b(?:cck|kđhtc|kdhtc|nđ|ndfc|sudd|spddp?s?|tpbs|s\s*đd|lkm|tba|bkd)\b/iu.test(name)
    || /^xxtt\b|^mt\s+nano\b|^al\s+jelly-votksthái|^al\s+biển\s+xanh|^al\s+bánh\s+xanh/iu.test(name)
    || /^bgao\s*an\b/iu.test(name) && /wcup/iu.test(name)
    || /wehvbd|bánhjboypm/iu.test(name)
    || /^bánh\s*.*cest5p.*(?:pm|wcup)/iu.test(name)
    || /^cck\b|^cc\s+.*\b(?:maxi\s*tubes?|k\.?đ[eẻ]o|k\.?d[eẻ]o|d\.?d[eẻ]o)/iu.test(name)
    || /^bánhgaoan\b/iu.test(name)
    || /\btr[oò]n\s*x[eé]\b/iu.test(name)
    || name.length > 90
}

function isAlreadyReadable(raw, proposed) {
  const cleanRaw = String(raw || '').trim().replace(/\s+/gu, ' ')
  return cleanRaw === proposed
}

function addVerifiedSource(recommendation) {
  const n = recommendation.proposed_display_name || ''
  if (/\b7Days\b|\bKinh Đô\b|\bOreo\b|\bCosy\b|\bAFC\b|\bSlide\b|\bSolite\b/iu.test(n)) return OFFICIAL_SOURCES.mondelez
  if (/\bOmachi\b/iu.test(n)) return OFFICIAL_SOURCES.omachi
  if (/\bKokomi\b|\bCHIN-SU\b|\bNam Ngư\b/iu.test(n)) return OFFICIAL_SOURCES.masan
  if (/\b3 Miền\b|\bReeva\b/iu.test(n)) return OFFICIAL_SOURCES.uniben
  if (/\bTH true FORMULA\b/iu.test(n)) return OFFICIAL_SOURCES.formula
  if (/\bTH true MILK\b|\bTH true YOGURT\b/iu.test(n)) return OFFICIAL_SOURCES.thmilk
  if (/\bVinamilk\b.*\bProbi\b|\bProbi\b/iu.test(n)) return OFFICIAL_SOURCES.probi
  if (/\bNuVi\b/iu.test(n)) return OFFICIAL_SOURCES.nuvi
  if (/\bKun\b/iu.test(n)) return OFFICIAL_SOURCES.lof
  if (/\bSanest\b/iu.test(n)) return OFFICIAL_SOURCES.sanest
  if (/\bCozy\b/iu.test(n)) return OFFICIAL_SOURCES.cozy
  if (/\bCholimex\b/iu.test(n)) return OFFICIAL_SOURCES.cholimex
  if (/Aji-?mayo/iu.test(n)) return OFFICIAL_SOURCES.ajinomoto
  return null
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const catalogSnapshot = await readJson(options.catalog)
  const products = Array.isArray(catalogSnapshot) ? catalogSnapshot : catalogSnapshot.rows || catalogSnapshot.products
  if (!Array.isArray(products)) throw new Error('Catalog snapshot must contain a rows or products array.')

  const overridesContent = await readJson(options.verified)
  const overrides = overridesContent.recommendations || overridesContent
  const verifiedById = new Map(overrides.map(row => [row.product_id, row]))
  const recommendations = products.map(product => {
    const verified = verifiedById.get(product.id)
    if (verified) return { ...verified, category: categorizeProduct({ ...product, proposed_display_name: verified.proposed_display_name }), method: 'web_research' }

    if (String(product.unit || '').toLocaleLowerCase('vi-VN') === 'vnd' || /chiết\s*khấu|voucher|giảm\s*trừ/iu.test(String(product.product_name || ''))) return {
      product_id: product.id,
      expected_product_name: product.product_name,
      proposed_display_name: null,
      research_source: null,
      method: 'non_product',
      decision: 'NON_PRODUCT',
      category: 'Non-product accounting entry',
      confidence: 'HIGH',
      reason: 'Dòng chiết khấu/giá trị hóa đơn, không phải mặt hàng bán lẻ; giữ nguyên và không tạo display_name.',
    }

    const family = knownFamilyRecommendation(product)
    if (family) return {
      product_id: product.id,
      expected_product_name: product.product_name,
      proposed_display_name: family.proposed_display_name,
      research_source: family.research_source,
      method: family.method || (/^https?:\/\//iu.test(family.research_source || '') ? 'web_research' : 'deterministic'),
      category: categorizeProduct({ ...product, proposed_display_name: family.proposed_display_name }),
      confidence: 'HIGH',
      reason: family.reason,
    }

    if (isAmbiguous(product)) {
      return {
        product_id: product.id,
        expected_product_name: product.product_name,
        proposed_display_name: null,
        research_source: null,
        method: 'owner_review',
        category: categorizeProduct(product),
        confidence: 'LOW',
        reason: manualReason(product),
      }
    }

    const proposed = genericReadableName(product)
    if (!proposed) {
      return {
        product_id: product.id,
        expected_product_name: product.product_name,
        proposed_display_name: null,
        research_source: null,
        method: 'owner_review',
        category: categorizeProduct(product),
        confidence: 'LOW',
        reason: manualReason(product),
      }
    }

    const candidate = {
      product_id: product.id,
      expected_product_name: product.product_name,
      proposed_display_name: proposed,
      research_source: null,
      method: 'deterministic',
      category: categorizeProduct({ ...product, proposed_display_name: proposed }),
      confidence: 'HIGH',
      reason: 'Chuẩn hóa viết hoa, khoảng trắng và đơn vị ngay từ nhãn catalog; giữ nguyên loại hàng, vị, mã và quy cách được ghi trong nguồn.',
    }
    candidate.research_source = addVerifiedSource(candidate)
    if (!candidate.research_source) candidate.research_source = 'Nhãn product_name và đơn vị bán hiện có; chuẩn hóa xác định, không bổ sung thuộc tính.'
    if (isAlreadyReadable(product.product_name, proposed)) {
      candidate.decision = 'KEEP'
      candidate.reason = 'Tên hiện tại đã rõ; giữ nguyên product_name và không cần ghi display_name.'
    }
    return candidate
  })

  const outputPath = path.resolve(options.out)
  await writeFile(outputPath, `${JSON.stringify({ recommendations }, null, 2)}\n`, 'utf8')
  const counts = recommendations.reduce((result, row) => {
    const key = row.decision === 'NON_PRODUCT' ? 'NON_PRODUCT'
      : row.decision === 'KEEP' ? 'CLEAN_EXISTING'
        : row.confidence === 'HIGH' ? 'READY_CANDIDATE' : 'MANUAL_REVIEW'
    result[key] = (result[key] || 0) + 1
    return result
  }, {})
  process.stdout.write(`${JSON.stringify({ catalog_products: products.length, recommendations: recommendations.length, counts, output: outputPath }, null, 2)}\n`)
}

main().catch(error => {
  process.stderr.write(`${error.message || error}\n`)
  process.exitCode = 1
})
