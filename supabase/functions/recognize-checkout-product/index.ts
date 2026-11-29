import {
  parseQuickCheckoutVisionResponse,
  QUICK_CHECKOUT_VISION_MODEL,
  QUICK_CHECKOUT_VISION_PROMPT,
  QUICK_CHECKOUT_VISION_SCHEMA,
  MAX_QUICK_CHECKOUT_REQUEST_BYTES,
  validateQuickCheckoutImagePayload,
  readQuickCheckoutJsonBody,
} from '../_shared/quickCheckoutVision.js'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const MAX_REQUESTS_PER_MINUTE = 8
const requestWindows = new Map<string, { startedAt: number; count: number }>()
const activeUsers = new Set<string>()

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

function decodePayload(token: string) {
  const encoded = token.split('.')[1]
  if (!encoded) throw new Error('INVALID_TOKEN')
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
  return JSON.parse(atob(base64 + '='.repeat((4 - base64.length % 4) % 4)))
}

async function requireCheckoutRole(token: string) {
  const claims = decodePayload(token)
  if (claims?.role !== 'authenticated' || typeof claims.sub !== 'string') {
    throw new Error('AUTHENTICATION_REQUIRED')
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !anonKey) throw new Error('PROFILE_CHECK_UNAVAILABLE')

  const response = await fetch(
    supabaseUrl + '/rest/v1/profiles?id=eq.' + encodeURIComponent(claims.sub) + '&select=role,is_active',
    { headers: { apikey: anonKey, Authorization: 'Bearer ' + token } },
  )
  if (!response.ok) throw new Error('PROFILE_CHECK_UNAVAILABLE')
  const profiles = await response.json()
  const profile = Array.isArray(profiles) ? profiles[0] : null
  if (!profile?.is_active || !['ADMIN', 'STAFF'].includes(profile.role)) {
    throw new Error('CHECKOUT_ROLE_REQUIRED')
  }
  return claims.sub as string
}

function allowRequest(userId: string) {
  const now = Date.now()
  const current = requestWindows.get(userId)
  if (!current || now - current.startedAt >= 60_000) {
    requestWindows.set(userId, { startedAt: now, count: 1 })
  } else if (current.count >= MAX_REQUESTS_PER_MINUTE) {
    return false
  } else {
    current.count += 1
  }
  if (requestWindows.size > 500) {
    for (const [id, window] of requestWindows) {
      if (now - window.startedAt >= 60_000) requestWindows.delete(id)
    }
  }
  return true
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authorization = req.headers.get('Authorization') || ''
  const token = authorization.replace(/^Bearer\s+/i, '')
  let userId: string
  try {
    userId = await requireCheckoutRole(token)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    const status = message === 'AUTHENTICATION_REQUIRED' ? 401 : message === 'CHECKOUT_ROLE_REQUIRED' ? 403 : 503
    return json({ error: message === 'PROFILE_CHECK_UNAVAILABLE' ? 'Không kiểm tra được quyền dùng nhận diện.' : 'Tài khoản không được phép dùng nhận diện.' }, status)
  }

  if (activeUsers.has(userId)) return json({ error: 'Một yêu cầu nhận diện đang chạy.' }, 429)
  if (!allowRequest(userId)) return json({ error: 'Đã đạt giới hạn nhận diện tạm thời. Thử lại sau một phút.' }, 429)

  const contentType = req.headers.get('content-type') || ''
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return json({ error: 'Yêu cầu phải gửi dữ liệu JSON.' }, 415)
  }
  let body: unknown
  try {
    body = await readQuickCheckoutJsonBody(req, MAX_QUICK_CHECKOUT_REQUEST_BYTES)
  } catch (error) {
    if (error instanceof Error && error.message === 'REQUEST_TOO_LARGE') {
      return json({ error: 'Ảnh vượt quá dung lượng cho phép.' }, 413)
    }
    return json({ error: 'Dữ liệu ảnh không hợp lệ.' }, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Dữ liệu ảnh không hợp lệ.' }, 400)
  }
  const payload = body as { image?: unknown; mimeType?: unknown }
  const imageValidation = validateQuickCheckoutImagePayload(payload.image, payload.mimeType)
  if (!imageValidation.ok) {
    const message = imageValidation.code === 'IMAGE_TOO_LARGE'
      ? 'Ảnh vượt quá dung lượng cho phép.'
      : imageValidation.code === 'UNSUPPORTED_IMAGE_TYPE'
        ? 'Định dạng ảnh chưa được hỗ trợ.'
        : 'Ảnh trống hoặc không hợp lệ.'
    return json({ error: message }, imageValidation.status)
  }
  const { image, mimeType } = imageValidation
  const apiKey = Deno.env.get('GEMINI_API_KEY')
  if (!apiKey) return json({ error: 'Máy chủ chưa cấu hình nhận diện ảnh.' }, 503)

  activeUsers.add(userId)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + QUICK_CHECKOUT_VISION_MODEL + ':generateContent',
      {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              { text: QUICK_CHECKOUT_VISION_PROMPT },
              { inlineData: { mimeType, data: image } },
            ],
          }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: QUICK_CHECKOUT_VISION_SCHEMA,
            temperature: 0.1,
            maxOutputTokens: 400,
          },
        }),
      },
    )
    if (!response.ok) {
      return json({ error: 'Dịch vụ nhận diện đang bận. Hãy thử lại hoặc tìm hàng bằng tên.' }, response.status === 429 ? 429 : 502)
    }
    const result = await response.json()
    const text = result?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || '').join('') || ''
    const attributes = parseQuickCheckoutVisionResponse(text)
    return json({ attributes })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return json({ error: 'Nhận diện quá thời gian. Hãy thử lại hoặc tìm hàng bằng tên.' }, 504)
    }
    // Do not log images, credentials, or raw model output.
    console.error('Quick Checkout recognition failed.')
    return json({ error: 'Chưa đọc được ảnh. Hãy thử lại hoặc tìm hàng bằng tên.' }, 502)
  } finally {
    clearTimeout(timeout)
    activeUsers.delete(userId)
  }
})
