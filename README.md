# HaritaCAD Web & Cloud Platform

HaritaCAD masaüstü yazılımı (`v80.0.0` Büyük Kilometre Taşı · **181 Python Modülü** · **Stabilite Sertifikası (`release_audit_v80.py`, JSON/TXT/PDF)** · **NCZ Yay/Daire/Sembol Tam Desteği (%98)** · **Parsel Sorgu Köprüsü (10'lu Kurumsal ZIP + SHA-256)** · **5 Sekmeli Mühendislik Hesap Merkezi (`HESAP_PAKET` 5/5)** · **Online Stüdyo HTML+SVG Proje Raporu** · **Canlı Uydu/OSM/Esri Akışı** · **Grid F7**) için modern tanıtım, indirme, **30 günlük ücretsiz deneme**, **KVKK / Kullanım Koşulları**, **Beta Geri Bildirim**, kullanıcı kotası, **Online Stüdyo** (`studio.html`) ve **API anahtarsız Harita AI Proxy** altyapısı.

## Klasör Yapısı
```
C:\HaritaCAD-Web\
├── index.html                           # Ana sayfa (Landing, AI Demo, Deneme, İndir, Auth, KVKK, Geri Bildirim)
├── styles.css                           # HaritaCAD logosuyla birebir uyumlu koyu mühendislik teması
├── app.js                               # Canlı koordinatlı CAD önizleme, AI demo, KVKK/Feedback & yerel üyelik
├── .gitignore
├── .github/workflows/pages.yml          # GitHub Pages otomatik yayınlama iş akışı
├── assets/
│   ├── favicon.ico                      # Orijinal HaritaCAD.ico
│   ├── haritacad-logo.png               # 256×256 dışa aktarılmış logo
│   └── haritacad-logo-128.png           # Navbar / modal logosu
└── supabase/
    ├── schema.sql                       # Auth, 30 gün ücretsiz deneme, AI kota & beta_feedback SQL
    └── functions/ai-proxy/index.ts      # Sunucu taraflı güvenli Gemini AI Proxy
```

## Yerelde Önizleme
```powershell
python -m http.server 8080 --bind 127.0.0.1 --directory C:\HaritaCAD-Web
```
Tarayıcıda `http://127.0.0.1:8080` adresini açın.

## Ücretsiz Canlıya Alma

### Seçenek A — GitHub Pages (Ücretsiz)
1. GitHub'da **`HaritaCAD-Web`** adında yeni boş bir depo oluşturun.
2. `C:\HaritaCAD-Web` içinde:
   ```powershell
   git remote add origin https://github.com/ahmetbugraucay/HaritaCAD-Web.git
   git push -u origin main
   ```
3. GitHub depo ayarlarından **Settings → Pages → Source: GitHub Actions** seçin. `.github/workflows/pages.yml` siteyi otomatik yayınlar.

### Seçenek B — Cloudflare Pages (Ücretsiz + En Hızlı CDN)
1. Cloudflare panelinde **Workers & Pages → Create → Pages → Connect to Git**.
2. `HaritaCAD-Web` deposunu seçin.
3. Build komutu boş bırakın, **Build output directory:** `.` yazın → **Deploy**.

## Supabase + AI Proxy Kurulumu
1. Ücretsiz bir Supabase projesi oluşturun.
2. **SQL Editor**'de `supabase/schema.sql` dosyasını çalıştırın (kayıtta otomatik **30 gün deneme + 100 AI hakkı** açılır).
3. Supabase CLI ile:
   ```powershell
   supabase secrets set GEMINI_API_KEY=SENIN_ANAHTARIN
   supabase functions deploy ai-proxy --no-verify-jwt=false
   ```
4. Masaüstü HaritaCAD uygulamasında **HaritaCAD Cloud Hesabım → Sunucu Ayarları** bölümüne `Supabase URL` ve `Anon Key` bilgilerinizi girin (AI Proxy URL otomatik türetilir).

## Beta Sonrası Ödeme (iyzico / PayTR)
`subscriptions` tablosundaki `payment_provider` ve `external_subscription_id` alanları abonelik entegrasyonuna hazırdır.
