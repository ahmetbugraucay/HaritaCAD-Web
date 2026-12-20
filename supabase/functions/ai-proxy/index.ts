// HaritaCAD Cloud — Supabase Edge Function: AI Proxy (Zero Client API Keys!)
// Deploy with: supabase functions deploy ai-proxy --no-verify-jwt=false
// Required secret: supabase secrets set GEMINI_API_KEY=...

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SYSTEM_PROMPT = `Sen HaritaCAD içinde çalışan Türkçe harita mühendisliği ve CAD yapay zekâ asistanısın.
• Kısa, net ve mühendislik açısından doğru Türkçe yanıt ver.
• Kullanıcı çizime şekil/nokta eklenmesini isterse yanıtına şu JSON bloğunu ekle:
\`\`\`haritacad_draw
{"draw": [{"type": "point", "x": 0, "y": 0, "name": "N1"}]}
\`\`\``;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Giriş yapmanız gerekiyor (JWT eksik)." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const geminiKey = Deno.env.get("GEMINI_API_KEY");
    const geminiModel = Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash";

    if (!geminiKey) {
      return json({ error: "Sunucu AI anahtarı yapılandırılmamış." }, 500);
    }

    // Verify user token
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) {
      return json({ error: "Geçersiz veya süresi dolmuş oturum." }, 401);
    }

    const body = await req.json();
    const prompt = String(body?.prompt ?? "").trim();
    const drawingSummary = String(body?.drawing_summary ?? "").trim();
    const appVersion = String(body?.app_version ?? "unknown").trim();

    if (!prompt || prompt.length > 4000) {
      return json({ error: "Geçersiz soru uzunluğu." }, 400);
    }

    // Check trial & decrement quota atomically
    const adminClient = createClient(supabaseUrl, serviceKey);
    const { data: quotaRows, error: quotaErr } = await adminClient.rpc("consume_ai_quota", {
      p_user_id: user.id,
    });
    if (quotaErr || !quotaRows?.[0]) {
      return json({ error: "Kota kontrolü başarısız." }, 500);
    }
    const q = quotaRows[0];
    if (!q.allowed) {
      return json({ error: q.reason, remaining_quota: 0, trial_ends_at: q.trial_ends_at }, 402);
    }

    // Forward prompt to Gemini API server-side
    const fullContext = drawingSummary ? `${SYSTEM_PROMPT}\n\nAktif çizim özeti:\n${drawingSummary}` : SYSTEM_PROMPT;
    const gResp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: fullContext }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
      },
    );

    if (!gResp.ok) {
      return json({ error: `AI sağlayıcı hatası (${gResp.status}).` }, 502);
    }
    const gData = await gResp.json();
    const text = (gData?.candidates?.[0]?.content?.parts ?? [])
      .map((p: { text?: string }) => p.text ?? "")
      .join("\n")
      .trim();

    await adminClient.from("ai_usage_logs").insert({
      user_id: user.id,
      prompt_chars: prompt.length,
      response_chars: text.length,
      model: geminiModel,
      app_version: appVersion,
    });

    return json({
      engine: `HaritaCAD Cloud (${geminiModel})`,
      text,
      remaining_quota: q.remaining,
      trial_ends_at: q.trial_ends_at,
    });
  } catch (err) {
    return json({ error: String(err) }, 500);
  }
});

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}
