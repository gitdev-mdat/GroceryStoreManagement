import {
  BANK_STATEMENT_OCR_MODEL,
  BANK_STATEMENT_OCR_PROMPT,
  BANK_STATEMENT_OCR_SCHEMA,
  isValidBankStatementImage,
  parseBankStatementOcrJson,
} from '../_shared/bankStatementOcrPrompt.js'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } })
}

function authenticatedRole(token: string) {
  const payload = token.split('.')[1]
  if (!payload) return false
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(base64 + '='.repeat((4 - base64.length % 4) % 4))).role === 'authenticated'
  } catch {
    return false
  }
}

async function readJsonWithLimit(request: Request, maxBytes: number) {
  if (!request.body) throw new Error('EMPTY_BODY')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new Error('BODY_TOO_LARGE')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return JSON.parse(new TextDecoder().decode(bytes))
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authorization = request.headers.get('Authorization') || ''
  const token = authorization.replace(/^Bearer\s+/i, '')
  // Supabase gateway verifies the JWT signature; this also rejects anon-key-only calls.
  if (!authenticatedRole(token)) return json({ error: 'Vui lòng đăng nhập lại.' }, 401)

  let body: { image?: string; mimeType?: string; privacyAcknowledged?: boolean }
  try {
    const length = Number(request.headers.get('content-length') || 0)
    if (length > 13 * 1024 * 1024) return json({ error: 'Ảnh trang sao kê quá lớn.' }, 413)
    body = await readJsonWithLimit(request, 13 * 1024 * 1024)
  } catch {
    return json({ error: 'Yêu cầu OCR không hợp lệ hoặc quá lớn.' }, 400)
  }

  if (body.privacyAcknowledged !== true) return json({ error: 'Cần xác nhận việc gửi ảnh sao kê tới dịch vụ OCR bên ngoài.' }, 400)
  if (!isValidBankStatementImage({ image: body.image, mimeType: body.mimeType })) {
    return json({ error: 'Ảnh trang sao kê không đúng định dạng hoặc vượt giới hạn kích thước.' }, 400)
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY')
  if (!apiKey) return json({ error: 'Chưa cấu hình dịch vụ OCR.' }, 503)

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${BANK_STATEMENT_OCR_MODEL}:generateContent`, {
      method: 'POST',
      signal: AbortSignal.timeout(120_000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: BANK_STATEMENT_OCR_PROMPT }, { inlineData: { data: body.image, mimeType: body.mimeType } }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: BANK_STATEMENT_OCR_SCHEMA, temperature: 0.1 },
      }),
    })
    if (!response.ok) {
      // Do not log or echo provider response bodies; the image contains private financial data.
      const status = response.status === 429 || response.status === 503 ? response.status : 502
      return json({ error: 'Dịch vụ OCR chưa xử lý được trang này.', providerStatus: response.status }, status)
    }
    const result = await response.json()
    const text = result?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || '').join('') || ''
    const data = parseBankStatementOcrJson(text)
    return json({ data })
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') return json({ error: 'OCR quá thời gian. Có thể thử lại riêng trang này.' }, 504)
    return json({ error: 'Không xác thực được kết quả OCR. Hãy thử lại hoặc kiểm tra trang gốc.' }, 502)
  }
})
