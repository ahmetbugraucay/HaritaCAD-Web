/* HaritaCAD Web — Interactive CAD Preview, Supabase Auth/Quota/Feedback & AI Demo */
(() => {
  "use strict";

  const STORAGE_KEY = "haritacad_beta_account_v1";
  const FEEDBACK_KEY = "haritacad_beta_feedback_v1";
  const TOTAL_TRIAL_DAYS = 30;
  const TOTAL_AI_QUOTA = 100;

  /* ---------------- 0. Cloud Config (Safe Demo Fallback) ---------------- */
  const CFG = window.HARITACAD_CONFIG || {};
  const SUPABASE_URL = String(CFG.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const SUPABASE_ANON_KEY = String(CFG.SUPABASE_ANON_KEY || "").trim();
  const AI_PROXY_URL = String(CFG.AI_PROXY_URL || "").trim().replace(/\/+$/, "") ||
    (SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/ai-proxy` : "");
  const CLOUD_ENABLED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

  async function supabaseRequest(path, { method = "GET", body = null, token = "" } = {}) {
    const headers = {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "apikey": SUPABASE_ANON_KEY,
    };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(`${SUPABASE_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!res.ok) {
      const msg = data?.error_description || data?.msg || data?.error || data?.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function daysLeftFromIso(iso) {
    if (!iso) return TOTAL_TRIAL_DAYS;
    const ms = new Date(iso).getTime() - Date.now();
    if (Number.isNaN(ms)) return TOTAL_TRIAL_DAYS;
    return ms <= 0 ? 0 : Math.ceil(ms / 86400000);
  }

  async function refreshCloudSubscription(acc) {
    if (!CLOUD_ENABLED || !acc?.accessToken || !acc?.userId) return acc;
    try {
      const rows = await supabaseRequest(
        `/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(acc.userId)}&select=plan_id,status,trial_ends_at,ai_quota_limit,ai_quota_used`,
        { token: acc.accessToken },
      );
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (row) {
        acc.plan = row.plan_id || acc.plan || "beta_trial";
        acc.status = row.status || "trialing";
        acc.trialEndsAt = row.trial_ends_at || acc.trialEndsAt || "";
        acc.quotaLimit = Number(row.ai_quota_limit || TOTAL_AI_QUOTA);
        acc.quotaRemaining = Math.max(0, acc.quotaLimit - Number(row.ai_quota_used || 0));
        saveAccount(acc);
      }
    } catch (err) {
      if (err.status === 401 && acc.refreshToken) {
        await tryRefreshToken(acc);
      }
    }
    return acc;
  }

  async function tryRefreshToken(acc) {
    if (!CLOUD_ENABLED || !acc?.refreshToken) return null;
    try {
      const data = await supabaseRequest("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: { refresh_token: acc.refreshToken },
      });
      if (data?.access_token) {
        acc.accessToken = data.access_token;
        acc.refreshToken = data.refresh_token || acc.refreshToken;
        saveAccount(acc);
        return acc;
      }
    } catch {
      return null;
    }
    return null;
  }

  /* ---------------- 1. Mobile Nav ---------------- */
  const navbar = document.getElementById("navbar");
  const navToggle = document.getElementById("navToggle");
  if (navToggle && navbar) {
    navToggle.addEventListener("click", () => navbar.classList.toggle("menu-open"));
    navbar.querySelectorAll(".nav-links a").forEach((a) => {
      a.addEventListener("click", () => navbar.classList.remove("menu-open"));
    });
  }

  /* ---------------- 2. Live Interactive CAD Canvas ---------------- */
  const canvas = document.getElementById("cadCanvas");
  const hudCoords = document.getElementById("hudCoords");
  if (canvas && canvas.getContext) {
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    let mouse = { x: W * 0.52, y: H * 0.48, inside: false };
    let tick = 0;

    const parcel = [
      { name: "K1", x: 170, y: 270, z: 112.80 },
      { name: "K2", x: 385, y: 282, z: 113.45 },
      { name: "K3", x: 432, y: 120, z: 115.90 },
      { name: "K4", x: 205, y: 108, z: 114.62 },
    ];

    function drawFrame() {
      tick += 0.015;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#071320";
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = "rgba(147, 180, 200, 0.08)";
      ctx.lineWidth = 1;
      for (let x = 0; x <= W; x += 30) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y <= H; y += 30) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

      ctx.strokeStyle = "rgba(147, 180, 200, 0.25)";
      for (let x = 60; x < W; x += 120) {
        for (let y = 60; y < H; y += 90) {
          ctx.beginPath();
          ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y);
          ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5);
          ctx.stroke();
        }
      }

      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        const isMajor = i % 3 === 0;
        ctx.strokeStyle = isMajor ? "rgba(45, 212, 168, 0.36)" : "rgba(143, 178, 201, 0.16)";
        ctx.lineWidth = isMajor ? 1.5 : 1;
        const baseY = 55 + i * 54;
        for (let x = 0; x <= W; x += 12) {
          const wave = Math.sin(x * 0.012 + i * 0.8 + tick * 0.4) * 14 + Math.cos(x * 0.006 - i * 0.5) * 9;
          const y = baseY + wave;
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = "rgba(147, 180, 200, 0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(385, 282); ctx.lineTo(540, 290); ctx.lineTo(560, 128); ctx.lineTo(432, 120);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(60, 260); ctx.lineTo(170, 270); ctx.lineTo(205, 108); ctx.lineTo(80, 98);
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      parcel.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = "rgba(45, 212, 168, 0.13)";
      ctx.fill();
      ctx.strokeStyle = "#2dd4a8";
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.font = "600 10px 'JetBrains Mono', monospace";
      const edges = ["43.12 m", "33.65 m", "45.48 m", "32.89 m"];
      for (let i = 0; i < parcel.length; i++) {
        const a = parcel[i];
        const b = parcel[(i + 1) % parcel.length];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        ctx.fillStyle = "rgba(7, 19, 32, 0.85)";
        ctx.fillRect(mx - 26, my - 9, 52, 16);
        ctx.fillStyle = "#c8efe4";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(edges[i], mx, my - 1);
      }

      ctx.fillStyle = "rgba(7, 19, 32, 0.92)";
      ctx.fillRect(236, 174, 128, 42);
      ctx.strokeStyle = "rgba(83, 240, 193, 0.7)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(236, 174, 128, 42);
      ctx.fillStyle = "#eef6f9";
      ctx.font = "700 12px 'Inter', sans-serif";
      ctx.fillText("102 / 5", 300, 188);
      ctx.fillStyle = "#53f0c1";
      ctx.font = "500 10px 'JetBrains Mono', monospace";
      ctx.fillText("1 446.82 m²", 300, 204);

      parcel.forEach((p) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = "#071320";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#53f0c1";
        ctx.stroke();

        ctx.fillStyle = "#eef6f9";
        ctx.font = "600 10px 'JetBrains Mono', monospace";
        ctx.textAlign = "left";
        ctx.fillText(`${p.name} (${p.z.toFixed(2)})`, p.x + 9, p.y - 8);
      });

      ctx.save();
      ctx.translate(W - 42, 46);
      ctx.strokeStyle = "#93b4c8";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, 18); ctx.lineTo(0, -18);
      ctx.moveTo(0, -18); ctx.lineTo(-6, -6);
      ctx.moveTo(0, -18); ctx.lineTo(6, -6);
      ctx.stroke();
      ctx.fillStyle = "#53f0c1";
      ctx.font = "700 11px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText("K", 0, -25);
      ctx.restore();

      if (mouse.inside) {
        ctx.save();
        ctx.strokeStyle = "rgba(83, 240, 193, 0.35)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mouse.x, 0); ctx.lineTo(mouse.x, H);
        ctx.moveTo(0, mouse.y); ctx.lineTo(W, mouse.y);
        ctx.stroke();
        ctx.strokeRect(mouse.x - 6, mouse.y - 6, 12, 12);
        ctx.restore();
      }

      requestAnimationFrame(drawFrame);
    }

    canvas.addEventListener("mousemove", (e) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = ((e.clientX - r.left) / r.width) * W;
      mouse.y = ((e.clientY - r.top) / r.height) * H;
      mouse.inside = true;
      if (hudCoords) {
        const wx = 482000 + mouse.x * 0.48;
        const wy = 4419050 - mouse.y * 0.48;
        const wz = 112.0 + (H - mouse.y) * 0.012 + Math.sin(mouse.x * 0.02) * 0.45;
        hudCoords.textContent = `X: ${wx.toFixed(2)}  Y: ${wy.toFixed(2)}  Z: ${wz.toFixed(2)}`;
      }
    });
    canvas.addEventListener("mouseleave", () => { mouse.inside = false; });
    requestAnimationFrame(drawFrame);
  }

  /* ---------------- 3. Auth / 30-Day Trial State (Supabase + Demo Fallback) ---------------- */
  const authModal = document.getElementById("authModal");
  const authForm = document.getElementById("authForm");
  const accountView = document.getElementById("accountView");
  const authTabs = document.getElementById("authTabs");
  const nameField = document.getElementById("nameField");
  const authSubmit = document.getElementById("authSubmit");
  const authModeNote = document.getElementById("authModeNote");
  const modalTitle = document.getElementById("modalTitle");
  const modalSub = document.getElementById("modalSub");
  const navActions = document.getElementById("navActions");
  const demoQuotaBadge = document.getElementById("demoQuotaBadge");

  let mode = "signup";

  function loadAccount() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveAccount(acc) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(acc));
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[m]));
  }

  function syncUI() {
    if (authModeNote) {
      authModeNote.innerHTML = CLOUD_ENABLED
        ? "<span style='color:#53f0c1'>✓ Canlı Supabase Auth bağlantısı etkin.</span>"
        : "* <code>config.js</code> boş olduğu için yerel demo modunda çalışır; Supabase URL/Anon Key eklendiğinde gerçek bulut üyeliğine bağlanır.";
    }

    const acc = loadAccount();
    if (acc) {
      const limit = Number(acc.quotaLimit || TOTAL_AI_QUOTA);
      const remaining = Math.max(0, Number(acc.quotaRemaining ?? limit));
      const daysLeft = acc.trialEndsAt
        ? daysLeftFromIso(acc.trialEndsAt)
        : Math.max(0, TOTAL_TRIAL_DAYS - Math.floor((Date.now() - acc.createdAt) / 86400000));

      navActions.innerHTML = `<button class="btn btn-outline" id="btnOpenAcct" type="button">
        <span class="pulse-dot"></span> ${escapeHtml(acc.name || acc.email.split("@")[0])} · <span class="mono accent">${remaining} AI</span>
      </button>`;
      document.getElementById("btnOpenAcct")?.addEventListener("click", () => openModal("account"));

      if (demoQuotaBadge) demoQuotaBadge.textContent = `${CLOUD_ENABLED ? "CLOUD" : "DEMO"}: ${remaining} / ${limit} AI`;
      document.getElementById("acctName").textContent = `${acc.name} (${acc.email})`;
      document.getElementById("acctDays").textContent = `${daysLeft} gün`;
      document.getElementById("acctQuotaText").textContent = `${remaining} / ${limit}`;
      document.getElementById("acctQuotaFill").style.width = `${Math.round((remaining / Math.max(1, limit)) * 100)}%`;
    } else {
      navActions.innerHTML = `
        <button class="btn btn-ghost" id="btnLogin" type="button">Giriş Yap</button>
        <button class="btn btn-primary" id="btnSignup" type="button">30 Gün Ücretsiz Dene</button>`;
      document.getElementById("btnLogin")?.addEventListener("click", () => openModal("login"));
      document.getElementById("btnSignup")?.addEventListener("click", () => openModal("signup"));
      if (demoQuotaBadge) demoQuotaBadge.textContent = `BETA: ${TOTAL_AI_QUOTA} / ${TOTAL_AI_QUOTA} AI Hakkı`;
    }
  }

  function openModal(nextMode) {
    const acc = loadAccount();
    if (acc || nextMode === "account") {
      modalTitle.textContent = "HaritaCAD Hesabım";
      modalSub.textContent = CLOUD_ENABLED ? "Canlı Supabase Bulut Hesabı" : "Erken Erişim Beta · Yerel Önizleme";
      authTabs.hidden = true;
      authForm.hidden = true;
      accountView.hidden = false;
      if (acc && CLOUD_ENABLED) {
        refreshCloudSubscription(acc).then(syncUI);
      }
    } else {
      mode = nextMode === "login" ? "login" : "signup";
      authTabs.hidden = false;
      authForm.hidden = false;
      accountView.hidden = true;
      authTabs.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === mode));
      nameField.style.display = mode === "signup" ? "flex" : "none";
      modalTitle.textContent = mode === "signup" ? "30 Gün Ücretsiz Hesap Oluştur" : "HaritaCAD'e Giriş Yap";
      modalSub.textContent = mode === "signup" ? "Kredi kartı gerekmez · 100 Harita AI sorgusu dahil" : "Deneme süreniz ve AI kotanız otomatik eşitlenir";
      authSubmit.textContent = mode === "signup" ? "30 Gün Ücretsiz Başlat" : "Giriş Yap";
    }
    authModal.hidden = false;
  }

  function closeModal() { authModal.hidden = true; }

  document.getElementById("modalClose")?.addEventListener("click", closeModal);
  authModal?.addEventListener("click", (e) => { if (e.target === authModal) closeModal(); });
  document.getElementById("btnHeroTrial")?.addEventListener("click", () => openModal("signup"));
  document.getElementById("btnPlanTrial")?.addEventListener("click", () => openModal("signup"));
  document.getElementById("acctDownload")?.addEventListener("click", closeModal);

  authTabs?.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => openModal(btn.dataset.tab));
  });

  authForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("authEmail").value.trim();
    const password = document.getElementById("authPassword").value;
    const name = document.getElementById("authName").value.trim() || email.split("@")[0];
    if (!email || !password) return;

    if (!CLOUD_ENABLED) {
      saveAccount({
        name, email, createdAt: Date.now(), plan: "beta_trial",
        quotaLimit: TOTAL_AI_QUOTA, quotaRemaining: TOTAL_AI_QUOTA,
      });
      syncUI();
      openModal("account");
      return;
    }

    authSubmit.disabled = true;
    const origText = authSubmit.textContent;
    authSubmit.textContent = "Bağlanılıyor…";
    try {
      let data;
      if (mode === "signup") {
        data = await supabaseRequest("/auth/v1/signup", {
          method: "POST",
          body: { email, password, data: { full_name: name } },
        });
      } else {
        data = await supabaseRequest("/auth/v1/token?grant_type=password", {
          method: "POST",
          body: { email, password },
        });
      }
      const user = data.user || data;
      const session = data.session || data;
      if (!session?.access_token) {
        if (authModeNote) {
          authModeNote.innerHTML = "<span style='color:#53f0c1'>✓ Kayıt alındı! E-postanızı doğruladıktan sonra Giriş Yap'ı kullanın.</span>";
        }
        return;
      }
      const acc = {
        userId: user.id || "",
        name: user.user_metadata?.full_name || name,
        email: user.email || email,
        accessToken: session.access_token,
        refreshToken: session.refresh_token || "",
        createdAt: Date.now(),
        plan: "beta_trial",
        quotaLimit: TOTAL_AI_QUOTA,
        quotaRemaining: TOTAL_AI_QUOTA,
      };
      saveAccount(acc);
      await refreshCloudSubscription(acc);
      syncUI();
      openModal("account");
    } catch (err) {
      if (authModeNote) {
        authModeNote.innerHTML = `<span style='color:#f5c451'>⚠ ${escapeHtml(err.message)}</span>`;
      }
    } finally {
      authSubmit.disabled = false;
      authSubmit.textContent = origText;
    }
  });

  document.getElementById("btnLogout")?.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    syncUI();
    closeModal();
  });

  /* ---------------- 4. Interactive Harita AI Demo / Live Proxy ---------------- */
  const aiMessages = document.getElementById("aiMessages");
  const aiDemoForm = document.getElementById("aiDemoForm");
  const aiDemoInput = document.getElementById("aiDemoInput");

  const cannedReplies = [
    {
      match: ["10 m", "10 metre", "nokta çiz", "nokta ciz"],
      text: "✓ Yerel CAD motoruna 4 nokta (N1..N4, aralık = 10.00 m) eklendi — Ctrl+Z destekli. Sayısal koordinatlar doğrudan Python motorunda hesaplandı.",
    },
    {
      match: ["izohips", "eşyükselti", "esyukselti"],
      text: "✓ TIN yüzeyi kontrol edildi. 1 m ara / 5 m ana izohips eğrileri (IZOHIPS_ARA / IZOHIPS_ANA katmanları) oluşturuldu.",
    },
    {
      match: ["ek-2", "ek2", "kroki", "kaşe", "kase"],
      text: "✓ LİHKAB EK-2 Aplikasyon Krokisi düzenleyicisi hazır. Önizleme üzerinde sürükle-bırak not, ok ve PNG kaşe ekleyip vektör A4 PDF alabilirsiniz.",
    },
    {
      match: ["alan", "parsel"],
      text: "✓ Seçili parsel Gauss hesabı: Alan = 1 446.82 m² (1.4468 da) | Çevre = 155.14 m | Tecviz (1:1000) = ±1.72 m² (UYGUN).",
    },
  ];

  async function runDemoAI(query) {
    const q = String(query || "").trim();
    if (!q || !aiMessages) return;

    const u = document.createElement("div");
    u.className = "msg msg-user";
    u.textContent = q;
    aiMessages.appendChild(u);

    const acc = loadAccount();
    let answer = "";

    if (CLOUD_ENABLED && AI_PROXY_URL && acc?.accessToken) {
      try {
        const resp = await fetch(AI_PROXY_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${acc.accessToken}`,
          },
          body: JSON.stringify({ prompt: q, drawing_summary: "Web önizleme", app_version: "web" }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
        answer = data.text || "Yanıt alındı.";
        if (typeof data.remaining_quota === "number") {
          acc.quotaRemaining = data.remaining_quota;
          saveAccount(acc);
          syncUI();
        }
      } catch (err) {
        answer = `Bulut AI uyarısı: ${err.message}`;
      }
    } else {
      const low = q.toLocaleLowerCase("tr");
      const hit = cannedReplies.find((r) => r.match.some((k) => low.includes(k)));
      answer = hit
        ? hit.text
        : "Bulut AI Proxy (Gemini) yanıtı önizlemesi: HaritaCAD sunucusu hesabınızın kalan kotasını doğrulayıp bu isteği haritacad_draw JSON komutuna çevirerek tuvalde otomatik çizer.";
      if (acc && acc.quotaRemaining > 0) {
        acc.quotaRemaining -= 1;
        saveAccount(acc);
        syncUI();
      }
    }

    const b = document.createElement("div");
    b.className = "msg msg-bot";
    b.innerHTML = `<strong>Harita AI:</strong> ${escapeHtml(answer)}`;
    aiMessages.appendChild(b);
    aiMessages.scrollTop = aiMessages.scrollHeight;
  }

  document.querySelectorAll(".prompt-chip").forEach((chip) => {
    chip.addEventListener("click", () => runDemoAI(chip.dataset.prompt));
  });
  aiDemoForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    runDemoAI(aiDemoInput.value);
    aiDemoInput.value = "";
  });

  /* ---------------- 5. Legal (KVKK / Terms) & Beta Feedback ---------------- */
  const legalModal = document.getElementById("legalModal");
  const legalTitle = document.getElementById("legalTitle");
  const legalBody = document.getElementById("legalBody");
  const feedbackModal = document.getElementById("feedbackModal");
  const feedbackForm = document.getElementById("feedbackForm");
  const fbStatus = document.getElementById("fbStatus");

  const LEGAL_TEXTS = {
    kvkk: {
      title: "KVKK Aydınlatma Metni (6698 Sayılı Kanun)",
      html: `
        <p><strong>HaritaCAD</strong> erken erişim beta sürecinde kullanıcı gizliliğini korumayı taahhüt eder.</p>
        <h4>1. İşlenen Veriler</h4>
        <ul>
          <li>Hesap oluşturma ve giriş için e-posta adresi, ad/soyad veya büro adı.</li>
          <li>30 günlük deneme süresi ve bulut Harita AI kotası için kullanım kayıtları (tarih, karakter sayısı, sürüm).</li>
          <li>Çizimleriniz, parsel koordinatlarınız ve PDF/DXF dosyalarınız <strong>bilgisayarınızda yerel olarak işlenir</strong>; yalnızca Harita AI'ye bilerek soru gönderdiğinizde özet bağlam sunucuya iletilir.</li>
        </ul>
        <h4>2. Saklama ve Haklarınız</h4>
        <p>Kişisel verileriniz üçüncü kişilerle pazarlama amacıyla paylaşılmaz. KVKK'nın 11. maddesi uyarınca verilerinize erişme, düzeltme ve silme talebinizi iletebilirsiniz.</p>
      `,
    },
    terms: {
      title: "Kullanım Koşulları (Erken Erişim Beta)",
      html: `
        <p>Bu koşullar HaritaCAD masaüstü yazılımı ve HaritaCAD-Web erken erişim hizmetleri için geçerlidir.</p>
        <h4>1. Deneme Süresi ve AI Kotası</h4>
        <p>Erken erişim hesabı 30 gün boyunca ücretsizdir ve 100 bulut Harita AI sorgu hakkı içerir. Beta döneminde kredi kartı veya otomatik çekim uygulanmaz.</p>
        <h4>2. Mühendislik Sorumluluğu</h4>
        <p>HaritaCAD hesap motorları doğrulanmış formüllerle çalışır; ancak resmi kadastro, LİHKAB (EK-2/EK-15/EK-18) ve imar teslimlerinden önce nihai kontrol sorumluluğu yetkili harita mühendisine aittir.</p>
        <h4>3. Hizmet Değişiklikleri</h4>
        <p>Beta sonrası ücretli paketler (iyzico / PayTR) ayrıca duyurulacaktır; kullanıcı onayı olmadan hiçbir ücret tahsil edilmez.</p>
      `,
    },
  };

  function openLegal(kind) {
    const content = LEGAL_TEXTS[kind];
    if (!content || !legalModal) return;
    legalTitle.textContent = content.title;
    legalBody.innerHTML = content.html;
    legalModal.hidden = false;
  }

  document.getElementById("linkKvkk")?.addEventListener("click", (e) => { e.preventDefault(); openLegal("kvkk"); });
  document.getElementById("linkTerms")?.addEventListener("click", (e) => { e.preventDefault(); openLegal("terms"); });
  document.getElementById("legalClose")?.addEventListener("click", () => { legalModal.hidden = true; });
  legalModal?.addEventListener("click", (e) => { if (e.target === legalModal) legalModal.hidden = true; });

  document.getElementById("linkFeedback")?.addEventListener("click", (e) => {
    e.preventDefault();
    if (fbStatus) {
      fbStatus.textContent = CLOUD_ENABLED
        ? "✓ Canlı Supabase beta_feedback tablosuna kaydedilir."
        : "* config.js boşsa kayıtlar tarayıcıda saklanır; Supabase bağlandığında sunucuya aktarılır.";
    }
    feedbackModal.hidden = false;
  });
  document.getElementById("fbClose")?.addEventListener("click", () => { feedbackModal.hidden = true; });
  feedbackModal?.addEventListener("click", (e) => { if (e.target === feedbackModal) feedbackModal.hidden = true; });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (authModal) authModal.hidden = true;
      if (legalModal) legalModal.hidden = true;
      if (feedbackModal) feedbackModal.hidden = true;
    }
  });

  feedbackForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const acc = loadAccount();
    const entry = {
      email: document.getElementById("fbEmail").value.trim() || acc?.email || null,
      category: document.getElementById("fbCategory").value,
      message: document.getElementById("fbMessage").value.trim(),
      app_version: "web",
    };
    if (!entry.message) return;

    if (CLOUD_ENABLED) {
      try {
        await supabaseRequest("/rest/v1/beta_feedback", {
          method: "POST",
          body: { ...entry, user_id: acc?.userId || null },
          token: acc?.accessToken || "",
        });
        feedbackForm.reset();
        if (fbStatus) fbStatus.innerHTML = "<span style='color:#53f0c1'>✓ Teşekkürler! Geri bildiriminiz Supabase'e kaydedildi.</span>";
        return;
      } catch (err) {
        if (fbStatus) fbStatus.innerHTML = `<span style='color:#f5c451'>⚠ Sunucuya ulaşılamadı (${escapeHtml(err.message)}); yerelde saklandı.</span>`;
      }
    }

    try {
      const list = JSON.parse(localStorage.getItem(FEEDBACK_KEY) || "[]");
      list.push({ ...entry, createdAt: new Date().toISOString() });
      localStorage.setItem(FEEDBACK_KEY, JSON.stringify(list));
    } catch { /* ignore */ }
    feedbackForm.reset();
    if (fbStatus && !CLOUD_ENABLED) {
      fbStatus.innerHTML = "<span style='color:#53f0c1'>✓ Teşekkürler! Geri bildiriminiz kaydedildi (yerel demo).</span>";
    }
  });

  /* ---------------- 6. Haritacı Bul (Beta Directory) ---------------- */
  const DIR_OFFICES = [
    { name: "Çankaya Harita & LİHKAB (Örnek)", city: "Ankara", district: "Çankaya", services: ["LİHKAB / Aplikasyon", "İfraz / Tevhit"], note: "EK-2, EK-15, EK-18 ve aplikasyon işlemleri." },
    { name: "Boğaziçi Jeodezi Bürosu (Örnek)", city: "İstanbul", district: "Kadıköy", services: ["İmar / 18. Madde", "İfraz / Tevhit"], note: "Kentsel dönüşüm, plankote ve parselasyon." },
    { name: "Ege Fotogrametri & İHA (Örnek)", city: "İzmir", district: "Bornova", services: ["İHA / Halihazır", "LİHKAB / Aplikasyon"], note: "Ortofoto, DSM, kübaj ve halihazır harita." },
    { name: "Uludağ Kadastro Mühendislik (Örnek)", city: "Bursa", district: "Nilüfer", services: ["LİHKAB / Aplikasyon", "İmar / 18. Madde"], note: "Yola terk, ihdas ve yapı aplikasyon." },
    { name: "Akdeniz Planlama & Harita (Örnek)", city: "Antalya", district: "Muratpaşa", services: ["İfraz / Tevhit", "İHA / Halihazır"], note: "Saha RTK ölçümü ve arazi düzenlemesi." },
    { name: "Marmara Altyapı & GIS (Örnek)", city: "İstanbul", district: "Üsküdar", services: ["İHA / Halihazır", "İmar / 18. Madde"], note: "Güzergâh, boru profili ve CBS entegrasyonu." },
  ];

  const dirGrid = document.getElementById("dirGrid");
  const dirSearch = document.getElementById("dirSearch");
  const dirCity = document.getElementById("dirCity");
  const dirService = document.getElementById("dirService");

  function renderDirectory() {
    if (!dirGrid) return;
    const q = (dirSearch?.value || "").trim().toLocaleLowerCase("tr");
    const c = dirCity?.value || "";
    const s = dirService?.value || "";
    const list = DIR_OFFICES.filter((o) => {
      if (c && o.city !== c) return false;
      if (s && !o.services.includes(s)) return false;
      if (q) {
        const hay = `${o.name} ${o.city} ${o.district} ${o.note} ${o.services.join(" ")}`.toLocaleLowerCase("tr");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (!list.length) {
      dirGrid.innerHTML = `<p class="muted" style="grid-column:1/-1;text-align:center;">Aramanızla eşleşen örnek büro bulunamadı.</p>`;
      return;
    }
    dirGrid.innerHTML = list.map((o) => `
      <article class="dir-card">
        <div class="dir-meta mono">${escapeHtml(o.city)} / ${escapeHtml(o.district)}</div>
        <h4>${escapeHtml(o.name)}</h4>
        <p style="margin:0;font-size:0.86rem;color:var(--text-muted);">${escapeHtml(o.note)}</p>
        <div class="dir-tags">${o.services.map((sv) => `<span>${escapeHtml(sv)}</span>`).join("")}</div>
      </article>`).join("");
  }

  dirSearch?.addEventListener("input", renderDirectory);
  dirCity?.addEventListener("change", renderDirectory);
  dirService?.addEventListener("change", renderDirectory);
  renderDirectory();

  syncUI();
})();
