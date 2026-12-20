// HaritaCAD-Web — Tek Nokta Supabase Yapılandırması
// Not: SUPABASE_ANON_KEY yalnızca tarayıcı için tasarlanmış "public/anon" anahtardır.
// Gizli GEMINI_API_KEY veya service_role anahtarını ASLA bu dosyaya yazmayın!
// Değerler boş bırakıldığında site otomatik olarak güvenli yerel DEMO modunda çalışır.

window.HARITACAD_CONFIG = {
  SUPABASE_URL: "",       // Örn: "https://xxxxx.supabase.co"
  SUPABASE_ANON_KEY: "",  // Örn: "eyJhbGciOiJIUzI1NiIsInR5cCI6..."
  AI_PROXY_URL: "",       // Opsiyonel — boşsa <SUPABASE_URL>/functions/v1/ai-proxy kullanılır
};
