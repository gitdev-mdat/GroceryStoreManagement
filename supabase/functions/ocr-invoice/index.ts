// supabase/functions/ocr-invoice/index.ts
// =====================================================================
// ocr-invoice — reads an invoice photo with Gemini on the server.
// =====================================================================
// Why: the Gemini API key used to be bundled into the web app
// (VITE_GEMINI_API_KEY), so anyone who opened the site could copy it.
// The key now lives only in Supabase secrets:
//
//   supabase secrets set GEMINI_API_KEY=...        (once)
//   supabase functions deploy ocr-invoice          (JWT verification ON)
//
// Request:  POST { image: <base64 JPEG without data: prefix>, mimeType?: string }
//           Authorization: Bearer <signed-in user's access token>
// Response: 200 { data: <parsed invoice JSON> }
//           4xx/5xx { error, status } — status mirrors Gemini (429/503 = retry)
// =====================================================================

import { INVOICE_OCR_MODEL, INVOICE_OCR_PROMPT, INVOICE_OCR_SCHEMA } from "../_shared/invoiceOcrPrompt.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_IMAGE_BASE64_LENGTH = 8 * 1024 * 1024; // ~6 MB image; the app sends ≤500 KB

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // The platform verifies the JWT signature (verify_jwt = true). Require a user token,
  // not just the public anon key, so only signed-in family members can use OCR quota.
  const auth = req.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (payload?.role !== "authenticated") return json({ error: "Vui lòng đăng nhập lại." }, 401);
  } catch {
    return json({ error: "Vui lòng đăng nhập lại." }, 401);
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) return json({ error: "Máy chủ chưa cấu hình GEMINI_API_KEY." }, 500);

  let body: { image?: string; mimeType?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Dữ liệu gửi lên không hợp lệ." }, 400);
  }
  const image = String(body?.image || "");
  if (!image || image.length > MAX_IMAGE_BASE64_LENGTH || !/^[A-Za-z0-9+/=]+$/.test(image)) {
    return json({ error: "Ảnh hóa đơn không hợp lệ hoặc quá lớn." }, 400);
  }
  const mimeType = /^image\/(jpeg|png|webp)$/.test(String(body?.mimeType)) ? body.mimeType : "image/jpeg";

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${INVOICE_OCR_MODEL}:generateContent`;
  const geminiResponse = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: INVOICE_OCR_PROMPT }, { inlineData: { data: image, mimeType } }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: INVOICE_OCR_SCHEMA,
        temperature: 0.1,
      },
    }),
  });

  if (!geminiResponse.ok) {
    const detail = await geminiResponse.text().catch(() => "");
    console.error("Gemini error", geminiResponse.status, detail.slice(0, 500));
    return json({ error: `Gemini trả lỗi ${geminiResponse.status}`, status: geminiResponse.status }, geminiResponse.status === 429 || geminiResponse.status === 503 ? geminiResponse.status : 502);
  }

  const result = await geminiResponse.json();
  const text: string = result?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  try {
    const data = JSON.parse(start !== -1 && end !== -1 ? text.slice(start, end + 1) : text);
    return json({ data });
  } catch {
    return json({ error: "Không đọc được kết quả OCR (JSON lỗi)." }, 502);
  }
});
