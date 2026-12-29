/* HaritaCAD Online Stüdyo — 100% Client-Side 2D CAD, Formats & Surveying Engine */
(() => {
  "use strict";

  const PALETTE = ["#2dd4a8", "#38bdf8", "#f59e0b", "#fb7185", "#a78bfa", "#4ade80", "#f97316", "#e2e8f0"];
  const IFRAZ_COLORS = ["#10b981", "#0ea5e9", "#f59e0b", "#8b5cf6", "#ef4444", "#06b6d4", "#84cc16", "#ec4899", "#6366f1", "#ea580c"];

  const state = {
    entities: [],
    layers: {
      "0": { color: "#e2e8f0", visible: true, locked: false },
      "PARSEL": { color: "#2dd4a8", visible: true, locked: false },
      "NOKTA": { color: "#38bdf8", visible: true, locked: false },
      "YAZI": { color: "#f59e0b", visible: true, locked: false },
    },
    activeLayer: "PARSEL",
    tool: "select",
    selectedIndex: -1,
    pending: [],
    previewParts: null,
    osnap: true,
    showGrid: true,
    basemap: "none",
    basemapOriginLon: 32.8597,
    basemapOriginLat: 39.9334,
    scale: 6.0,
    offsetX: 0,
    offsetY: 0,
    cursorWorld: { x: 0, y: 0 },
    snapPoint: null,
    panStart: null,
    undoStack: [],
    redoStack: [],
  };

  const canvas = document.getElementById("studioCanvas");
  const stage = document.getElementById("canvasStage");
  const ctx = canvas.getContext("2d");

  const statusMsg = document.getElementById("statusMsg");
  const statusCoords = document.getElementById("statusCoords");
  const statusCount = document.getElementById("statusCount");
  const statusZoom = document.getElementById("statusZoom");
  const statusOsnap = document.getElementById("statusOsnap");
  const stageHint = document.getElementById("stageHint");

  function setStatus(txt) { if (statusMsg) statusMsg.textContent = txt; }
  function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function recordUndo() {
    state.undoStack.push(deepClone({ entities: state.entities, layers: state.layers }));
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack = [];
  }

  function undo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(deepClone({ entities: state.entities, layers: state.layers }));
    const prev = state.undoStack.pop();
    state.entities = prev.entities;
    state.layers = prev.layers;
    state.selectedIndex = -1;
    state.previewParts = null;
    refreshLayers(); refreshProps(); render();
    setStatus("Geri alındı.");
  }

  function redo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(deepClone({ entities: state.entities, layers: state.layers }));
    const nxt = state.redoStack.pop();
    state.entities = nxt.entities;
    state.layers = nxt.layers;
    state.selectedIndex = -1;
    refreshLayers(); refreshProps(); render();
    setStatus("Yinelendi.");
  }

  function ensureLayer(name, color) {
    const key = String(name || "0");
    if (!state.layers[key]) {
      const idx = Object.keys(state.layers).length;
      state.layers[key] = { color: color || PALETTE[idx % PALETTE.length], visible: true, locked: false };
    }
    return state.layers[key];
  }

  /* ---------------- Coordinate Transforms ---------------- */
  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const r = stage.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(r.width * dpr));
    canvas.height = Math.max(1, Math.floor(r.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    render();
  }

  function viewSize() {
    const r = stage.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }

  function toScreen(wx, wy) {
    const { w, h } = viewSize();
    return { x: w * 0.5 + state.offsetX + wx * state.scale, y: h * 0.5 + state.offsetY - wy * state.scale };
  }

  function toWorld(sx, sy) {
    const { w, h } = viewSize();
    return { x: (sx - w * 0.5 - state.offsetX) / state.scale, y: -(sy - h * 0.5 - state.offsetY) / state.scale };
  }

  function fitAll() {
    const pts = [];
    for (const e of state.entities) {
      if (e.type === "circle" && e.points.length >= 2) {
        const [c, r] = e.points;
        pts.push([c[0] - r, c[1] - r], [c[0] + r, c[1] + r]);
      } else {
        for (const p of (e.points || [])) if (Array.isArray(p)) pts.push(p);
      }
    }
    if (!pts.length) { state.scale = 6; state.offsetX = 0; state.offsetY = 0; render(); return; }
    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (const p of pts) {
      minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]);
      miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]);
    }
    const { w, h } = viewSize();
    const spanX = Math.max(maxx - minx, 5);
    const spanY = Math.max(maxy - miny, 5);
    state.scale = Math.min((w - 110) / spanX, (h - 110) / spanY);
    const cx = (minx + maxx) * 0.5, cy = (miny + maxy) * 0.5;
    state.offsetX = -cx * state.scale;
    state.offsetY = cy * state.scale;
    render();
  }

  /* ---------------- Geometry Math (Turkish Surveying) ---------------- */
  function signedArea(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return 0.5 * s;
  }

  function polyPerimeter(pts) {
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return sum;
  }

  function polyCentroid(pts) {
    const a = signedArea(pts);
    if (Math.abs(a) < 1e-9) {
      return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
    }
    let cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
      const x1 = pts[i][0], y1 = pts[i][1];
      const x2 = pts[(i + 1) % pts.length][0], y2 = pts[(i + 1) % pts.length][1];
      const c = x1 * y2 - x2 * y1;
      cx += (x1 + x2) * c; cy += (y1 + y2) * c;
    }
    return [cx / (6 * a), cy / (6 * a)];
  }

  function tecvizLimit(area, scaleDenom = 1000) {
    const f = Math.max(0, area);
    return 0.0004 * f + 0.03 * Math.sqrt(f) * Math.sqrt(scaleDenom / 1000);
  }

  function inverseGon(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    // Surveying azimuth: North=0, clockwise in gon [0, 400)
    let gon = (Math.atan2(dx, dy) * 200) / Math.PI;
    if (gon < 0) gon += 400;
    return { dx, dy, dist, gon };
  }

  function clipHalfplane(poly, nx, ny, c, keepLe) {
    const out = [];
    const val = (p) => (keepLe ? (nx * p[0] + ny * p[1] - c) : -(nx * p[0] + ny * p[1] - c));
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i], nxt = poly[(i + 1) % poly.length];
      const vc = val(cur), vn = val(nxt);
      const ic = vc <= 1e-10, inc = vn <= 1e-10;
      if (ic && inc) out.push(nxt);
      else if (ic && !inc) {
        const t = vc / (vc - vn);
        out.push([cur[0] + t * (nxt[0] - cur[0]), cur[1] + t * (nxt[1] - cur[1])]);
      } else if (!ic && inc) {
        const t = vc / (vc - vn);
        out.push([cur[0] + t * (nxt[0] - cur[0]), cur[1] + t * (nxt[1] - cur[1])]);
        out.push(nxt);
      }
    }
    return out.length >= 3 ? out : [];
  }

  function subdivideEqual(pts, nParts, angleGon) {
    const n = Math.max(2, Math.min(10, Math.round(nParts)));
    const rad = (angleGon * Math.PI) / 200;
    const nx = Math.cos(rad), ny = Math.sin(rad);
    const total = Math.abs(signedArea(pts));
    const projs = pts.map((p) => nx * p[0] + ny * p[1]);
    const cMin = Math.min(...projs), cMax = Math.max(...projs);
    const cuts = [cMin];
    for (let k = 1; k < n; k++) {
      const target = (total * k) / n;
      let lo = cuts[cuts.length - 1], hi = cMax;
      for (let it = 0; it < 50; it++) {
        const mid = 0.5 * (lo + hi);
        const sub = clipHalfplane(pts, nx, ny, mid, true);
        if (Math.abs(signedArea(sub)) < target) lo = mid; else hi = mid;
      }
      cuts.push(0.5 * (lo + hi));
    }
    cuts.push(cMax);
    const parts = [];
    for (let k = 0; k < n; k++) {
      const left = clipHalfplane(pts, nx, ny, cuts[k], false);
      const band = clipHalfplane(left, nx, ny, cuts[k + 1], true);
      if (band.length >= 3) {
        parts.push({
          label: String.fromCharCode(65 + k),
          points: band,
          area: Math.abs(signedArea(band)),
          perimeter: polyPerimeter(band),
          centroid: polyCentroid(band),
          color: IFRAZ_COLORS[k % IFRAZ_COLORS.length],
        });
      }
    }
    return parts;
  }

  /* ---------------- OSNAP & Hit Test ---------------- */
  function findSnap(sx, sy) {
    if (!state.osnap) return null;
    let best = null, bestD = 14;
    for (const e of state.entities) {
      const lyr = state.layers[e.layer || "0"];
      if (lyr && !lyr.visible) continue;
      if (e.type === "point" && e.points[0]) {
        const sp = toScreen(e.points[0][0], e.points[0][1]);
        const d = Math.hypot(sp.x - sx, sp.y - sy);
        if (d < bestD) { bestD = d; best = { x: e.points[0][0], y: e.points[0][1], kind: "NOKTA" }; }
      } else if ((e.type === "line" || e.type === "polyline") && e.points.length >= 2) {
        for (const p of e.points) {
          const sp = toScreen(p[0], p[1]);
          const d = Math.hypot(sp.x - sx, sp.y - sy);
          if (d < bestD) { bestD = d; best = { x: p[0], y: p[1], kind: "UÇ" }; }
        }
        const pairs = [];
        for (let i = 0; i < e.points.length - 1; i++) pairs.push([e.points[i], e.points[i + 1]]);
        if (e.type === "polyline" && e.closed && e.points.length > 2) pairs.push([e.points[e.points.length - 1], e.points[0]]);
        for (const [a, b] of pairs) {
          const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
          const sp = toScreen(mx, my);
          const d = Math.hypot(sp.x - sx, sp.y - sy);
          if (d < bestD) { bestD = d; best = { x: mx, y: my, kind: "ORTA" }; }
        }
      }
    }
    return best;
  }

  function distToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function hitTest(sx, sy) {
    let bestIdx = -1, bestD = 12;
    for (let i = state.entities.length - 1; i >= 0; i--) {
      const e = state.entities[i];
      const lyr = state.layers[e.layer || "0"];
      if (lyr && (!lyr.visible || lyr.locked)) continue;
      let d = Infinity;
      if (e.type === "point" || e.type === "text") {
        const sp = toScreen(e.points[0][0], e.points[0][1]);
        d = Math.hypot(sp.x - sx, sp.y - sy);
      } else if (e.type === "line" && e.points.length >= 2) {
        const a = toScreen(e.points[0][0], e.points[0][1]);
        const b = toScreen(e.points[1][0], e.points[1][1]);
        d = distToSeg(sx, sy, a.x, a.y, b.x, b.y);
      } else if (e.type === "polyline" && e.points.length >= 2) {
        for (let k = 0; k < e.points.length - 1; k++) {
          const a = toScreen(e.points[k][0], e.points[k][1]);
          const b = toScreen(e.points[k + 1][0], e.points[k + 1][1]);
          d = Math.min(d, distToSeg(sx, sy, a.x, a.y, b.x, b.y));
        }
        if (e.closed && e.points.length > 2) {
          const a = toScreen(e.points[e.points.length - 1][0], e.points[e.points.length - 1][1]);
          const b = toScreen(e.points[0][0], e.points[0][1]);
          d = Math.min(d, distToSeg(sx, sy, a.x, a.y, b.x, b.y));
        }
      } else if (e.type === "circle" && e.points.length >= 2) {
        const sp = toScreen(e.points[0][0], e.points[0][1]);
        d = Math.abs(Math.hypot(sp.x - sx, sp.y - sy) - e.points[1] * state.scale);
      }
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    return bestIdx;
  }

  /* ---------------- Basemap Slippy Tiles (Optional) ---------------- */
  const tileCache = new Map();
  const BASEMAP_URLS = {
    osm: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    sat: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    carto: (z, x, y) => `https://a.basemaps.cartocdn.com/light_all/${z}/${x}/${y}.png`,
  };

  function drawBasemap(w, h) {
    if (!state.basemap || state.basemap === "none" || !BASEMAP_URLS[state.basemap]) return;
    const z = Math.max(12, Math.min(18, Math.round(14 + Math.log2(Math.max(state.scale, 0.2)))));
    const n = Math.pow(2, z);
    const mPerTile = (156543.03392 * Math.cos((state.basemapOriginLat * Math.PI) / 180) * 256) / n;
    const tilePx = mPerTile * state.scale;
    if (tilePx < 40 || tilePx > 1200) return;

    const lonToTileX = (lon) => ((lon + 180) / 360) * n;
    const latToTileY = (lat) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
    const baseTx = lonToTileX(state.basemapOriginLon);
    const baseTy = latToTileY(state.basemapOriginLat);

    const tl = toWorld(0, 0), br = toWorld(w, h);
    const minTx = Math.floor(baseTx + tl.x / mPerTile);
    const maxTx = Math.floor(baseTx + br.x / mPerTile);
    const minTy = Math.floor(baseTy - tl.y / mPerTile);
    const maxTy = Math.floor(baseTy - br.y / mPerTile);

    ctx.save();
    ctx.globalAlpha = state.basemap === "sat" ? 0.52 : 0.42;
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        const key = `${state.basemap}:${z}:${tx}:${ty}`;
        let img = tileCache.get(key);
        if (!img) {
          img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => render();
          img.src = BASEMAP_URLS[state.basemap](z, ((tx % n) + n) % n, Math.max(0, Math.min(n - 1, ty)));
          tileCache.set(key, img);
        }
        if (img.complete && img.naturalWidth > 0) {
          const wx = (tx - baseTx) * mPerTile;
          const wy = (baseTy - ty) * mPerTile;
          const sp = toScreen(wx, wy);
          ctx.drawImage(img, sp.x, sp.y, tilePx + 1, tilePx + 1);
        }
      }
    }
    ctx.restore();
  }

  /* ---------------- Rendering ---------------- */
  function render() {
    const { w, h } = viewSize();
    ctx.fillStyle = "#071320";
    ctx.fillRect(0, 0, w, h);
    drawBasemap(w, h);

    if (state.showGrid) {
      const targetPx = 70;
      const rawStep = targetPx / Math.max(state.scale, 1e-6);
      const pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
      const norm = rawStep / pow;
      const step = (norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * pow;
      const tl = toWorld(0, 0), br = toWorld(w, h);
      ctx.strokeStyle = "rgba(147,180,200,0.08)";
      ctx.lineWidth = 1;
      for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
        const sx = toScreen(x, 0).x;
        ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke();
      }
      for (let y = Math.floor(br.y / step) * step; y <= tl.y; y += step) {
        const sy = toScreen(0, y).y;
        ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke();
      }
      // Axes
      const org = toScreen(0, 0);
      ctx.strokeStyle = "rgba(45,212,168,0.22)";
      ctx.beginPath(); ctx.moveTo(0, org.y); ctx.lineTo(w, org.y); ctx.moveTo(org.x, 0); ctx.lineTo(org.x, h); ctx.stroke();
    }

    // Draw entities
    state.entities.forEach((e, idx) => {
      const lyr = state.layers[e.layer || "0"] || { color: "#e2e8f0", visible: true };
      if (!lyr.visible) return;
      const isSel = idx === state.selectedIndex;
      const col = isSel ? "#53f0c1" : (e.color || lyr.color || "#e2e8f0");
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.lineWidth = isSel ? 2.6 : 1.7;

      if (e.type === "point" && e.points[0]) {
        const sp = toScreen(e.points[0][0], e.points[0][1]);
        ctx.beginPath();
        ctx.moveTo(sp.x - 5, sp.y); ctx.lineTo(sp.x + 5, sp.y);
        ctx.moveTo(sp.x, sp.y - 5); ctx.lineTo(sp.x, sp.y + 5);
        ctx.stroke();
        if (e.name) {
          ctx.font = "600 10.5px 'JetBrains Mono', monospace";
          ctx.fillText(e.name, sp.x + 7, sp.y - 6);
        }
      } else if (e.type === "line" && e.points.length >= 2) {
        const a = toScreen(e.points[0][0], e.points[0][1]);
        const b = toScreen(e.points[1][0], e.points[1][1]);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      } else if (e.type === "polyline" && e.points.length >= 2) {
        ctx.beginPath();
        e.points.forEach((p, k) => {
          const sp = toScreen(p[0], p[1]);
          if (k === 0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y);
        });
        if (e.closed) {
          ctx.closePath();
          ctx.fillStyle = isSel ? "rgba(83,240,193,0.16)" : "rgba(45,212,168,0.08)";
          ctx.fill();
        }
        ctx.stroke();
      } else if (e.type === "circle" && e.points.length >= 2) {
        const sp = toScreen(e.points[0][0], e.points[0][1]);
        ctx.beginPath(); ctx.arc(sp.x, sp.y, Math.abs(e.points[1] * state.scale), 0, Math.PI * 2); ctx.stroke();
      } else if (e.type === "text" && e.points[0]) {
        const sp = toScreen(e.points[0][0], e.points[0][1]);
        const pxH = Math.max(9, Math.min(48, (e.height || 2) * state.scale));
        ctx.font = `700 ${pxH}px 'Inter', sans-serif`;
        const lines = String(e.text || "").split("\n");
        const mw = Math.max(...lines.map((l) => ctx.measureText(l).width), 10);
        const lh = pxH * 1.3;
        const bx = e.align === "center" ? sp.x - mw * 0.5 : sp.x;
        const by = sp.y - pxH;
        if (e.bg_mask) {
          ctx.fillStyle = "rgba(7,19,32,0.9)";
          ctx.fillRect(bx - 5, by - 3, mw + 10, lh * lines.length + 6);
        }
        if (e.box_frame) {
          ctx.strokeStyle = col; ctx.lineWidth = 1.2;
          ctx.strokeRect(bx - 5, by - 3, mw + 10, lh * lines.length + 6);
        }
        ctx.fillStyle = col;
        lines.forEach((l, li) => ctx.fillText(l, bx, sp.y + li * lh));
      }
    });

    // Live Ifraz preview
    if (state.previewParts) {
      for (const p of state.previewParts) {
        ctx.beginPath();
        p.points.forEach((pt, k) => {
          const sp = toScreen(pt[0], pt[1]);
          if (k === 0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y);
        });
        ctx.closePath();
        ctx.fillStyle = p.color + "44"; ctx.fill();
        ctx.strokeStyle = p.color; ctx.lineWidth = 2; ctx.stroke();
        const cp = toScreen(p.centroid[0], p.centroid[1]);
        ctx.fillStyle = "#eef6f9"; ctx.font = "700 11px 'JetBrains Mono', monospace";
        ctx.textAlign = "center";
        ctx.fillText(`${p.label}: ${p.area.toFixed(1)} m²`, cp.x, cp.y);
        ctx.textAlign = "left";
      }
    }

    // Active rubberband
    if (state.pending.length) {
      const cur = state.snapPoint || state.cursorWorld;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "#53f0c1"; ctx.lineWidth = 1.5;
      if (state.tool === "circle") {
        const sp = toScreen(state.pending[0][0], state.pending[0][1]);
        const r = Math.hypot(cur.x - state.pending[0][0], cur.y - state.pending[0][1]) * state.scale;
        ctx.beginPath(); ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2); ctx.stroke();
      } else {
        ctx.beginPath();
        state.pending.forEach((p, k) => {
          const sp = toScreen(p[0], p[1]);
          if (k === 0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y);
        });
        const spc = toScreen(cur.x, cur.y);
        ctx.lineTo(spc.x, spc.y); ctx.stroke();
      }
      ctx.restore();
    }

    // OSNAP marker
    if (state.snapPoint) {
      const sp = toScreen(state.snapPoint.x, state.snapPoint.y);
      ctx.strokeStyle = "#53f0c1"; ctx.lineWidth = 2;
      ctx.strokeRect(sp.x - 5, sp.y - 5, 10, 10);
      ctx.fillStyle = "#53f0c1"; ctx.font = "600 10px 'JetBrains Mono', monospace";
      ctx.fillText(state.snapPoint.kind, sp.x + 8, sp.y - 8);
    }

    if (statusCount) statusCount.textContent = `${state.entities.length} nesne`;
    if (statusZoom) statusZoom.textContent = `${Math.round(state.scale * 16)}%`;
  }

  /* ---------------- Mouse & Keyboard ---------------- */
  function getCanvasPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  canvas.addEventListener("mousemove", (e) => {
    const pos = getCanvasPos(e);
    if (state.panStart) {
      state.offsetX += pos.x - state.panStart.x;
      state.offsetY += pos.y - state.panStart.y;
      state.panStart = pos;
      render();
      return;
    }
    state.snapPoint = findSnap(pos.x, pos.y);
    state.cursorWorld = state.snapPoint ? { x: state.snapPoint.x, y: state.snapPoint.y } : toWorld(pos.x, pos.y);
    if (statusCoords) statusCoords.textContent = `X: ${state.cursorWorld.x.toFixed(2)}  Y: ${state.cursorWorld.y.toFixed(2)}`;
    if (state.pending.length || state.snapPoint) render();
  });

  canvas.addEventListener("mousedown", (e) => {
    const pos = getCanvasPos(e);
    if (e.button === 1 || (e.button === 0 && state.tool === "pan")) {
      state.panStart = pos;
      return;
    }
    if (e.button === 2) {
      if (state.tool === "polyline" && state.pending.length >= 2) {
        recordUndo();
        state.entities.push({ type: "polyline", points: state.pending.slice(), closed: state.pending.length >= 3, layer: state.activeLayer });
        state.pending = []; render(); setStatus("Polyline/Parsel eklendi.");
      }
      return;
    }
    if (e.button !== 0) return;

    const pt = state.snapPoint ? [state.snapPoint.x, state.snapPoint.y] : [state.cursorWorld.x, state.cursorWorld.y];
    if (state.tool === "select") {
      state.selectedIndex = hitTest(pos.x, pos.y);
      state.previewParts = null;
      refreshProps(); render();
    } else if (state.tool === "point") {
      recordUndo();
      const idx = state.entities.filter((x) => x.type === "point").length + 1;
      state.entities.push({ type: "point", points: [pt], name: `N${idx}`, layer: "NOKTA" });
      ensureLayer("NOKTA", "#38bdf8");
      refreshLayers(); render(); setStatus(`Nokta N${idx} eklendi.`);
    } else if (state.tool === "line") {
      state.pending.push(pt);
      if (state.pending.length === 2) {
        recordUndo();
        state.entities.push({ type: "line", points: state.pending.slice(), layer: state.activeLayer });
        state.pending = []; render(); setStatus("Çizgi eklendi.");
      }
    } else if (state.tool === "polyline") {
      state.pending.push(pt);
      setStatus(`${state.pending.length} köşe seçildi · Sağ tık / Enter: kapat`);
      render();
    } else if (state.tool === "circle") {
      state.pending.push(pt);
      if (state.pending.length === 2) {
        const r = Math.hypot(state.pending[1][0] - state.pending[0][0], state.pending[1][1] - state.pending[0][1]);
        if (r > 1e-4) {
          recordUndo();
          state.entities.push({ type: "circle", points: [state.pending[0], r], layer: state.activeLayer });
          setStatus(`Daire eklendi (R = ${r.toFixed(2)} m).`);
        }
        state.pending = []; render();
      }
    } else if (state.tool === "text") {
      const val = prompt("Yazı içeriği (çok satır için \\n):", "Parsel Notu");
      if (val && val.trim()) {
        recordUndo();
        state.entities.push({
          type: "text", points: [pt], text: val.replace(/\\n/g, "\n"),
          height: Math.max(1.2, 16 / Math.max(state.scale, 0.2)), align: "center",
          bg_mask: true, box_frame: true, layer: "YAZI",
        });
        ensureLayer("YAZI", "#f59e0b");
        refreshLayers(); render(); setStatus("Maskeli çerçeveli yazı eklendi.");
      }
    } else if (state.tool === "measure") {
      state.pending.push(pt);
      if (state.pending.length === 2) {
        const [a, b] = state.pending;
        const inv = inverseGon(a[0], a[1], b[0], b[1]);
        setStatus(`Mesafe: ${inv.dist.toFixed(3)} m  |  Semt: ${inv.gon.toFixed(4)} gon  |  ΔX: ${inv.dx.toFixed(3)}  ΔY: ${inv.dy.toFixed(3)}`);
        state.pending = []; render();
      }
    }
  });

  window.addEventListener("mouseup", () => { state.panStart = null; });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const pos = getCanvasPos(e);
    const before = toWorld(pos.x, pos.y);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    state.scale = Math.max(0.05, Math.min(200, state.scale * factor));
    const after = toScreen(before.x, before.y);
    state.offsetX += pos.x - after.x;
    state.offsetY += pos.y - after.y;
    render();
  }, { passive: false });

  function setTool(t) {
    state.tool = t; state.pending = [];
    document.querySelectorAll(".tool-btn[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === t));
    const prompts = {
      select: "Seçim modu · Nesneye tıklayın",
      pan: "Kaydır modu · Sürükleyerek gezinin",
      point: "Nokta eklemek için tıklayın",
      line: "Başlangıç ve bitiş noktalarını tıklayın",
      polyline: "Köşeleri tıklayın · Sağ tık / Enter ile kapatın",
      circle: "Merkez ve yarıçap noktası tıklayın",
      text: "Yazı konumunu tıklayın (maske + çerçeve)",
      measure: "İki nokta tıklayarak mesafe & semt (gon) ölçün",
    };
    if (stageHint) stageHint.textContent = prompts[t] || t;
    render();
  }

  document.querySelectorAll(".tool-btn[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
  document.getElementById("btnDeleteSel").addEventListener("click", deleteSelected);

  function deleteSelected() {
    if (state.selectedIndex < 0) return;
    recordUndo();
    state.entities.splice(state.selectedIndex, 1);
    state.selectedIndex = -1;
    state.previewParts = null;
    refreshProps(); render(); setStatus("Seçili nesne silindi.");
  }

  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
    else if (e.key === "Delete" || e.key === "Backspace") deleteSelected();
    else if (e.key === "Escape") { state.pending = []; state.previewParts = null; setTool("select"); }
    else if (e.key === "Enter" && state.tool === "polyline" && state.pending.length >= 2) {
      recordUndo();
      state.entities.push({ type: "polyline", points: state.pending.slice(), closed: state.pending.length >= 3, layer: state.activeLayer });
      state.pending = []; render(); setStatus("Parsel kapatıldı.");
    } else if (e.key === "F3") { e.preventDefault(); toggleOsnap(); }
  });

  function toggleOsnap() {
    state.osnap = !state.osnap;
    document.getElementById("btnOsnap").classList.toggle("active", state.osnap);
    statusOsnap.textContent = `OSNAP: ${state.osnap ? "AÇIK" : "KAPALI"}`;
  }

  /* ---------------- Top Buttons & Dropdown ---------------- */
  document.getElementById("btnUndo").addEventListener("click", undo);
  document.getElementById("btnRedo").addEventListener("click", redo);
  document.getElementById("btnFit").addEventListener("click", fitAll);
  document.getElementById("btnOsnap").addEventListener("click", toggleOsnap);
  document.getElementById("btnGrid").addEventListener("click", (e) => {
    state.showGrid = !state.showGrid; e.currentTarget.classList.toggle("active", state.showGrid); render();
  });
  document.getElementById("btnNew").addEventListener("click", () => {
    recordUndo(); state.entities = []; state.selectedIndex = -1; state.previewParts = null; refreshProps(); render();
    setStatus("Yeni boş çizim oluşturuldu.");
  });
  document.getElementById("btnSample").addEventListener("click", loadSampleProject);

  const saveMenuWrap = document.getElementById("btnSaveMenu").parentElement;
  document.getElementById("btnSaveMenu").addEventListener("click", (e) => {
    e.stopPropagation(); saveMenuWrap.classList.toggle("open");
  });
  document.addEventListener("click", () => saveMenuWrap.classList.remove("open"));
  document.querySelectorAll("#saveMenu button").forEach((b) => {
    b.addEventListener("click", () => exportFile(b.dataset.fmt));
  });

  /* ---------------- Inspector Tabs ---------------- */
  document.querySelectorAll(".itab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".itab").forEach((x) => x.classList.toggle("active", x === btn));
      document.querySelectorAll(".itab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    });
  });

  function refreshLayers() {
    const el = document.getElementById("layerList");
    const q = (document.getElementById("layerSearchInput")?.value || "").trim().toLowerCase();
    el.innerHTML = "";
    Object.keys(state.layers).forEach((name) => {
      if (q && !name.toLowerCase().includes(q)) return;
      const l = state.layers[name];
      const row = document.createElement("div");
      row.className = "layer-row" + (state.activeLayer === name ? " active" : "");
      row.innerHTML = `
        <span class="layer-dot" style="background:${l.color}"></span>
        <span class="layer-name">${name}</span>
        <button class="layer-icon" title="Görünürlük">${l.visible ? "👁" : "◌"}</button>
        <button class="layer-icon" title="Kilitle">${l.locked ? "🔒" : "🔓"}</button>`;
      const [visBtn, lockBtn] = row.querySelectorAll("button");
      row.addEventListener("click", (e) => { if (e.target.tagName !== "BUTTON") { state.activeLayer = name; refreshLayers(); } });
      visBtn.addEventListener("click", () => { l.visible = !l.visible; refreshLayers(); render(); });
      lockBtn.addEventListener("click", () => { l.locked = !l.locked; refreshLayers(); });
      el.appendChild(row);
    });
  }

  document.getElementById("layerSearchInput")?.addEventListener("input", refreshLayers);

  document.getElementById("btnAddLayer").addEventListener("click", () => {
    const inp = document.getElementById("newLayerName");
    const name = inp.value.trim();
    if (!name) return;
    ensureLayer(name); state.activeLayer = name; inp.value = "";
    refreshLayers();
  });

  function refreshProps() {
    const el = document.getElementById("propsContent");
    if (state.selectedIndex < 0 || !state.entities[state.selectedIndex]) {
      el.innerHTML = `<p class="tiny">Özelliklerini görmek için tuvalden bir nesne seçin.</p>`;
      return;
    }
    const e = state.entities[state.selectedIndex];
    let extra = "";
    if (e.type === "polyline" && e.closed && e.points.length >= 3) {
      const a = Math.abs(signedArea(e.points));
      extra = `<div class="calc-out mono">Alan: ${a.toFixed(2)} m² (${(a / 1000).toFixed(4)} da)\nÇevre: ${polyPerimeter(e.points).toFixed(2)} m\nKöşe: ${e.points.length}</div>`;
    } else if (e.type === "circle") {
      extra = `<div class="calc-out mono">Yarıçap: ${Number(e.points[1]).toFixed(3)} m</div>`;
    } else if (e.type === "text") {
      extra = `<div class="prop-field"><label>Yazı</label><input id="propText" type="text" value="${String(e.text || "").replace(/"/g, "&quot;")}" /></div>`;
    } else if (e.type === "point") {
      extra = `<div class="calc-out mono">X: ${e.points[0][0].toFixed(3)}\nY: ${e.points[0][1].toFixed(3)}${e.z != null ? `\nZ: ${e.z.toFixed(3)}` : ""}</div>`;
    }
    el.innerHTML = `
      <div class="prop-field"><label>Tür</label><input type="text" readonly value="${e.type.toUpperCase()}" /></div>
      <div class="prop-field"><label>Katman</label><input id="propLayer" type="text" value="${e.layer || "0"}" /></div>
      ${extra}
      <button class="btn-sec btn-sm" id="btnApplyProp">Uygula</button>`;
    document.getElementById("btnApplyProp").addEventListener("click", () => {
      recordUndo();
      const nl = document.getElementById("propLayer").value.trim() || "0";
      ensureLayer(nl); e.layer = nl;
      const pt = document.getElementById("propText");
      if (pt) e.text = pt.value;
      refreshLayers(); render(); setStatus("Özellikler güncellendi.");
    });
  }

  /* ---------------- Survey Tools Panel ---------------- */
  function getSelectedClosedParcel() {
    const sel = state.entities[state.selectedIndex];
    if (sel && sel.type === "polyline" && sel.closed && sel.points.length >= 3) return sel;
    return state.entities.find((e) => e.type === "polyline" && e.closed && e.points.length >= 3) || null;
  }

  document.getElementById("btnCalcParcel").addEventListener("click", () => {
    const p = getSelectedClosedParcel();
    const out = document.getElementById("parcelOut");
    if (!p) { out.textContent = "Çizimde kapalı bir parsel bulunamadı."; return; }
    const area = Math.abs(signedArea(p.points));
    const perim = polyPerimeter(p.points);
    const tecv = tecvizLimit(area, 1000);
    const tapu = parseFloat(document.getElementById("tapuAreaInput").value);
    let txt = `Köşe: ${p.points.length}\nAlan: ${area.toFixed(2)} m² (${(area / 1000).toFixed(4)} da)\nÇevre: ${perim.toFixed(2)} m\nTecviz (1:1000): ±${tecv.toFixed(2)} m²`;
    if (!Number.isNaN(tapu) && tapu > 0) {
      const diff = area - tapu;
      txt += `\nFark: ${diff >= 0 ? "+" : ""}${diff.toFixed(2)} m² (${Math.abs(diff) <= tecv ? "UYGUN" : "TECVİZ DIŞI"})`;
    }
    out.textContent = txt;
  });

  document.getElementById("btnIfrazPreview").addEventListener("click", () => {
    const p = getSelectedClosedParcel();
    const out = document.getElementById("ifrazOut");
    if (!p) { out.textContent = "Önce kapalı bir parsel seçin."; return; }
    const n = parseInt(document.getElementById("ifrazN").value, 10) || 2;
    const ang = parseFloat(document.getElementById("ifrazAngle").value) || 0;
    const parts = subdivideEqual(p.points, n, ang);
    state.previewParts = parts;
    out.textContent = parts.map((x) => `Parsel ${x.label}: ${x.area.toFixed(2)} m²`).join("\n");
    render();
  });

  document.getElementById("btnIfrazApply").addEventListener("click", () => {
    if (!state.previewParts || !state.previewParts.length) {
      document.getElementById("btnIfrazPreview").click();
    }
    if (!state.previewParts || !state.previewParts.length) return;
    recordUndo();
    ensureLayer("IFRAZ_PARCA", "#38bdf8");
    for (const part of state.previewParts) {
      state.entities.push({ type: "polyline", points: part.points, closed: true, color: part.color, layer: "IFRAZ_PARCA" });
      state.entities.push({
        type: "text", points: [part.centroid], text: `${part.label}\n${part.area.toFixed(1)} m²`,
        height: 1.8, align: "center", bg_mask: true, box_frame: true, color: part.color, layer: "YAZI",
      });
    }
    const cnt = state.previewParts.length;
    state.previewParts = null;
    refreshLayers(); render(); setStatus(`${cnt} ifraz parçası çizime eklendi.`);
  });

  document.getElementById("btnInverse").addEventListener("click", () => {
    const x1 = +document.getElementById("gX1").value, y1 = +document.getElementById("gY1").value;
    const x2 = +document.getElementById("gX2").value, y2 = +document.getElementById("gY2").value;
    const r = inverseGon(x1, y1, x2, y2);
    document.getElementById("geodOut").textContent = `S = ${r.dist.toFixed(3)} m\nSemt = ${r.gon.toFixed(4)} gon\nΔX = ${r.dx.toFixed(3)}  ΔY = ${r.dy.toFixed(3)}`;
  });

  document.getElementById("btnPolar").addEventListener("click", () => {
    const x1 = +document.getElementById("gX1").value, y1 = +document.getElementById("gY1").value;
    const dist = +document.getElementById("gX2").value, gon = +document.getElementById("gY2").value;
    const rad = (gon * Math.PI) / 200;
    const nx = x1 + dist * Math.sin(rad), ny = y1 + dist * Math.cos(rad);
    recordUndo();
    const idx = state.entities.filter((e) => e.type === "point").length + 1;
    ensureLayer("NOKTA", "#38bdf8");
    state.entities.push({ type: "point", points: [[nx, ny]], name: `K${idx}`, layer: "NOKTA" });
    document.getElementById("geodOut").textContent = `Yeni Nokta K${idx}:\nX = ${nx.toFixed(3)}  Y = ${ny.toFixed(3)}`;
    refreshLayers(); render(); fitAll();
  });

  /* ---------------- File Import / Export (100% Local) ---------------- */
  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function exportFile(fmt) {
    if (fmt === "hcad") {
      downloadBlob(JSON.stringify({ app: "HaritaCAD Online Studio", entities: state.entities, layers: state.layers }, null, 2), "proje.hcad", "application/json");
    } else if (fmt === "dxf") {
      const lines = ["0", "SECTION", "2", "ENTITIES"];
      for (const e of state.entities) {
        const lyr = e.layer || "0";
        if (e.type === "point" && e.points[0]) {
          lines.push("0", "POINT", "8", lyr, "10", e.points[0][0], "20", e.points[0][1], "30", e.z || 0);
        } else if (e.type === "line" && e.points.length >= 2) {
          lines.push("0", "LINE", "8", lyr, "10", e.points[0][0], "20", e.points[0][1], "11", e.points[1][0], "21", e.points[1][1]);
        } else if (e.type === "polyline" && e.points.length >= 2) {
          lines.push("0", "LWPOLYLINE", "8", lyr, "90", e.points.length, "70", e.closed ? 1 : 0);
          for (const p of e.points) lines.push("10", p[0], "20", p[1]);
        } else if (e.type === "circle" && e.points.length >= 2) {
          lines.push("0", "CIRCLE", "8", lyr, "10", e.points[0][0], "20", e.points[0][1], "40", e.points[1]);
        } else if (e.type === "text" && e.points[0]) {
          lines.push("0", "TEXT", "8", lyr, "10", e.points[0][0], "20", e.points[0][1], "40", e.height || 2, "1", String(e.text || "").replace(/\n/g, " "));
        }
      }
      lines.push("0", "ENDSEC", "0", "EOF");
      downloadBlob(lines.join("\n"), "proje.dxf", "application/dxf");
    } else if (fmt === "ncn") {
      const rows = state.entities.filter((e) => e.type === "point").map((e, i) => `${e.name || `P${i + 1}`} ${e.points[0][0].toFixed(3)} ${e.points[0][1].toFixed(3)} ${(e.z || 0).toFixed(3)} ${e.code || ""}`.trim());
      downloadBlob(rows.join("\n"), "noktalar.ncn", "text/plain");
    } else if (fmt === "csv") {
      const rows = ["Ad;X;Y;Z;Kod"];
      state.entities.filter((e) => e.type === "point").forEach((e, i) => rows.push(`${e.name || `P${i + 1}`};${e.points[0][0].toFixed(3)};${e.points[0][1].toFixed(3)};${(e.z || 0).toFixed(3)};${e.code || ""}`));
      downloadBlob(rows.join("\n"), "noktalar.csv", "text/csv;charset=utf-8");
    } else if (fmt === "geojson") {
      const features = [];
      for (const e of state.entities) {
        if (e.type === "point") features.push({ type: "Feature", properties: { name: e.name || "", layer: e.layer }, geometry: { type: "Point", coordinates: [e.points[0][0], e.points[0][1]] } });
        else if (e.type === "line") features.push({ type: "Feature", properties: { layer: e.layer }, geometry: { type: "LineString", coordinates: e.points } });
        else if (e.type === "polyline") {
          const coords = e.closed ? [...e.points, e.points[0]] : e.points;
          features.push({ type: "Feature", properties: { layer: e.layer }, geometry: { type: e.closed ? "Polygon" : "LineString", coordinates: e.closed ? [coords] : coords } });
        }
      }
      downloadBlob(JSON.stringify({ type: "FeatureCollection", features }, null, 2), "proje.geojson", "application/geo+json");
    } else if (fmt === "kml") {
      const pms = state.entities.filter((e) => e.type === "point").map((e, i) => `<Placemark><name>${e.name || `P${i + 1}`}</name><Point><coordinates>${e.points[0][0]},${e.points[0][1]},${e.z || 0}</coordinates></Point></Placemark>`).join("\n");
      downloadBlob(`<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${pms}</Document></kml>`, "proje.kml", "application/vnd.google-earth.kml+xml");
    }
    setStatus(`${fmt.toUpperCase()} dosyası indirildi.`);
  }

  document.getElementById("btnOpen").addEventListener("click", () => document.getElementById("fileInput").click());
  document.getElementById("fileInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const ext = file.name.split(".").pop().toLowerCase();
    recordUndo();
    let added = 0;
    try {
      if (ext === "hcad" || ext === "json") {
        const obj = JSON.parse(text);
        if (Array.isArray(obj.entities)) {
          state.entities = obj.entities; added = obj.entities.length;
          if (obj.layers) state.layers = obj.layers;
        } else if (obj.type === "FeatureCollection") { added = importGeoJSON(obj); }
      } else if (ext === "geojson") {
        added = importGeoJSON(JSON.parse(text));
      } else if (ext === "ncn" || ext === "csv" || ext === "txt") {
        const lines = text.split(/\r?\n/).filter((l) => l.trim());
        ensureLayer("NOKTA", "#38bdf8");
        lines.forEach((ln, idx) => {
          const cols = ln.trim().split(/[;,\s\t]+/);
          if (cols.length >= 3 && !Number.isNaN(+cols[1]) && !Number.isNaN(+cols[2])) {
            state.entities.push({ type: "point", name: cols[0], points: [[+cols[1], +cols[2]]], z: cols[3] && !Number.isNaN(+cols[3]) ? +cols[3] : undefined, layer: "NOKTA" });
            added++;
          } else if (idx === 0) { /* skip header */ }
        });
      } else if (ext === "dxf") {
        added = importSimpleDXF(text);
      } else if (ext === "kml") {
        const matches = [...text.matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/gi)];
        ensureLayer("KML", "#f59e0b");
        for (const m of matches) {
          const coords = m[1].trim().split(/\s+/).map((tok) => tok.split(",").map(Number)).filter((c) => c.length >= 2 && !Number.isNaN(c[0]));
          if (coords.length === 1) { state.entities.push({ type: "point", points: [[coords[0][0], coords[0][1]]], layer: "KML" }); added++; }
          else if (coords.length >= 2) { state.entities.push({ type: "polyline", points: coords.map((c) => [c[0], c[1]]), closed: false, layer: "KML" }); added++; }
        }
      }
      refreshLayers(); fitAll(); setStatus(`${file.name} yüklendi (${added} nesne).`);
    } catch (err) {
      setStatus(`Dosya okunamadı: ${err.message}`);
    }
    e.target.value = "";
  });

  function importGeoJSON(obj) {
    let n = 0; ensureLayer("GIS", "#38bdf8");
    for (const f of (obj.features || [])) {
      const g = f.geometry; if (!g) continue;
      if (g.type === "Point") { state.entities.push({ type: "point", name: f.properties?.name || "", points: [[g.coordinates[0], g.coordinates[1]]], layer: "GIS" }); n++; }
      else if (g.type === "LineString") { state.entities.push({ type: "polyline", points: g.coordinates.map((c) => [c[0], c[1]]), closed: false, layer: "GIS" }); n++; }
      else if (g.type === "Polygon" && g.coordinates[0]) { state.entities.push({ type: "polyline", points: g.coordinates[0].slice(0, -1).map((c) => [c[0], c[1]]), closed: true, layer: "GIS" }); n++; }
    }
    return n;
  }

  function importSimpleDXF(text) {
    const lines = text.split(/\r?\n/).map((s) => s.trim());
    let i = 0, added = 0;
    while (i < lines.length - 1) {
      if (lines[i] === "0" && ["POINT", "LINE", "LWPOLYLINE", "CIRCLE", "TEXT"].includes(lines[i + 1])) {
        const kind = lines[i + 1]; i += 2;
        const pairs = [];
        while (i < lines.length - 1 && lines[i] !== "0") { pairs.push([lines[i], lines[i + 1]]); i += 2; }
        const get = (c) => (pairs.find((p) => p[0] === c) || [])[1];
        const lyr = get("8") || "0"; ensureLayer(lyr);
        if (kind === "POINT") { state.entities.push({ type: "point", points: [[+get("10"), +get("20")]], layer: lyr }); added++; }
        else if (kind === "LINE") { state.entities.push({ type: "line", points: [[+get("10"), +get("20")], [+get("11"), +get("21")]], layer: lyr }); added++; }
        else if (kind === "CIRCLE") { state.entities.push({ type: "circle", points: [[+get("10"), +get("20")], +get("40")], layer: lyr }); added++; }
        else if (kind === "TEXT") { state.entities.push({ type: "text", points: [[+get("10"), +get("20")]], text: get("1") || "", height: +(get("40") || 2), layer: lyr }); added++; }
        else if (kind === "LWPOLYLINE") {
          const pts = [];
          for (let k = 0; k < pairs.length; k++) {
            if (pairs[k][0] === "10" && pairs[k + 1] && pairs[k + 1][0] === "20") pts.push([+pairs[k][1], +pairs[k + 1][1]]);
          }
          if (pts.length >= 2) { state.entities.push({ type: "polyline", points: pts, closed: (+(get("70") || 0) & 1) === 1, layer: lyr }); added++; }
        }
      } else { i++; }
    }
    return added;
  }

  /* ---------------- Official A4 EK-2 / EK-15 / EK-18 Print / PDF ---------------- */
  function printOfficialForm(formCode) {
    const p = getSelectedClosedParcel();
    if (!p) { setStatus(`${formCode} için önce kapalı bir parsel çizin veya seçin.`); return; }
    const pts = p.points;
    const area = Math.abs(signedArea(pts));
    const perim = polyPerimeter(pts);
    const tecv = tecvizLimit(area, 1000);
    const xs = pts.map((v) => v[0]), ys = pts.map((v) => v[1]);
    const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
    const pad = Math.max(maxx - minx, maxy - miny) * 0.2 + 2;
    const vb = `${minx - pad} ${-(maxy + pad)} ${(maxx - minx) + 2 * pad} ${(maxy - miny) + 2 * pad}`;
    const polyStr = pts.map((v) => `${v[0]},${-v[1]}`).join(" ");
    const labels = pts.map((v, i) => `<circle cx="${v[0]}" cy="${-v[1]}" r="${pad * 0.04}" fill="#fff" stroke="#dc2626" stroke-width="${pad * 0.015}"/><text x="${v[0] + pad * 0.06}" y="${-v[1] - pad * 0.04}" font-size="${pad * 0.1}" fill="#b91c1c" font-weight="bold">K${i + 1}</text>`).join("");

    let title = "APLİKASYON KROKİSİ";
    let tableHtml = "";
    let noteHtml = `<strong>Gauss Alanı:</strong> ${area.toFixed(2)} m² (${(area / 1000).toFixed(4)} da) &nbsp;|&nbsp; <strong>Çevre:</strong> ${perim.toFixed(2)} m &nbsp;|&nbsp; <strong>Tecviz (1:1000):</strong> ±${tecv.toFixed(2)} m²`;

    if (formCode === "EK-2") {
      const rows = pts.map((v, i) => {
        const n = pts[(i + 1) % pts.length];
        return `<tr><td>K${i + 1}</td><td>${v[0].toFixed(3)}</td><td>${v[1].toFixed(3)}</td><td>${Math.hypot(n[0] - v[0], n[1] - v[1]).toFixed(3)}</td></tr>`;
      }).join("");
      tableHtml = `<table class="ek2-table"><thead><tr><th>Köşe</th><th>X (m)</th><th>Y (m)</th><th>Sonraki Kenar (m)</th></tr></thead><tbody>${rows}</tbody></table>`;
    } else if (formCode === "EK-15") {
      title = "ÖLÇÜ / SINIR TESPİT KROKİSİ";
      const rows = pts.map((v, i) => {
        const n = pts[(i + 1) % pts.length];
        const inv = inverseGon(v[0], v[1], n[0], n[1]);
        return `<tr><td>S${i + 1}</td><td>K${i + 1} → K${((i + 1) % pts.length) + 1}</td><td>${inv.dist.toFixed(3)}</td><td>${inv.gon.toFixed(4)}</td><td>${(inv.gon * 0.9).toFixed(4)}</td></tr>`;
      }).join("");
      tableHtml = `<table class="ek2-table"><thead><tr><th>Kenar</th><th>Bağlantı</th><th>Mesafe (m)</th><th>Semt (gon)</th><th>Semt (°)</th></tr></thead><tbody>${rows}</tbody></table>`;
    } else {
      title = "YÜZÖLÇÜMÜ HESAP VE TECVİZ KONTROL RAPORU";
      const ox = minx, oy = miny;
      let sumXY = 0, sumYX = 0;
      const rows = pts.map((v, i) => {
        const n = pts[(i + 1) % pts.length];
        const t1 = (v[0] - ox) * (n[1] - oy);
        const t2 = (v[1] - oy) * (n[0] - ox);
        sumXY += t1; sumYX += t2;
        return `<tr><td>K${i + 1}</td><td>${v[0].toFixed(3)}</td><td>${v[1].toFixed(3)}</td><td>${t1.toFixed(2)}</td><td>${t2.toFixed(2)}</td></tr>`;
      }).join("");
      tableHtml = `<table class="ek2-table"><thead><tr><th>Köşe</th><th>Xᵢ (m)</th><th>Yᵢ (m)</th><th>Xᵢ·Yᵢ₊₁</th><th>Yᵢ·Xᵢ₊₁</th></tr></thead><tbody>${rows}</tbody></table>`;
      noteHtml = `<strong>Σ(Xᵢ·Yᵢ₊₁ − Yᵢ·Xᵢ₊₁):</strong> ${Math.abs(sumXY - sumYX).toFixed(3)} m² &nbsp;|&nbsp; ${noteHtml}`;
    }

    const edgeLabels = formCode === "EK-15" ? pts.map((v, i) => {
      const n = pts[(i + 1) % pts.length];
      const inv = inverseGon(v[0], v[1], n[0], n[1]);
      return `<text x="${(v[0] + n[0]) * 0.5}" y="${-((v[1] + n[1]) * 0.5)}" font-size="${pad * 0.085}" fill="#0f172a" text-anchor="middle">${inv.dist.toFixed(1)}m (${inv.gon.toFixed(1)}g)</text>`;
    }).join("") : "";

    document.getElementById("printEk2").innerHTML = `
      <div class="ek2-box">
        <div class="ek2-head"><strong>${formCode}</strong><strong style="font-size:15px;">${title}</strong><span>${new Date().toLocaleDateString("tr-TR")}</span></div>
        <div style="text-align:center;margin:14px 0;border:1px solid #94a3b8;padding:10px;">
          <svg viewBox="${vb}" width="100%" height="${formCode === "EK-18" ? 210 : 285}">
            <polygon points="${polyStr}" fill="rgba(16,185,129,0.14)" stroke="#047857" stroke-width="${pad * 0.018}"/>
            ${edgeLabels}${labels}
          </svg>
        </div>
        ${tableHtml}
        <p style="font-size:11.5px;margin-top:12px;">${noteHtml}</p>
        <div class="ek2-sig"><div><strong>Hazırlayan</strong><br/><br/>________________</div><div><strong>Kontrol Eden</strong><br/><br/>________________</div><div><strong>Onay / Mühür</strong><br/><br/>________________</div></div>
      </div>`;
    window.print();
  }

  const printMenuWrap = document.getElementById("btnPrintMenu").parentElement;
  document.getElementById("btnPrintMenu").addEventListener("click", (e) => {
    e.stopPropagation(); printMenuWrap.classList.toggle("open");
  });
  document.addEventListener("click", () => printMenuWrap.classList.remove("open"));
  document.querySelectorAll("#printMenu button").forEach((b) => {
    b.addEventListener("click", () => printOfficialForm(b.dataset.form));
  });

  document.getElementById("basemapSelect").addEventListener("change", (e) => {
    state.basemap = e.target.value;
    setStatus(state.basemap === "none" ? "Harita altlığı kapatıldı." : `Altlık etkinleştirildi (${e.target.options[e.target.selectedIndex].text}) — yerel metre koordinatları Ankara merkezine göre gösterilir.`);
    render();
  });

  /* ---------------- Harita AI (Local Deterministic + Mevzuat RAG + Cloud Proxy) ---------------- */
  const STUDIO_MEVZUAT = [
    { keys: ["dop", "madde 18", "18. madde", "45"], text: "[3194 Sayılı İmar Kanunu — Madde 18] Düzenleme Ortaklık Payı (DOP) düzenleme öncesi yüzölçümünün en fazla %45'i olabilir ve yalnızca umumi/kamu hizmet alanları için kesilir." },
    { keys: ["3402", "madde 41", "tecviz", "hata duzelt"], text: "[3402 Sayılı Kadastro Kanunu — Madde 41] Ölçü, sınırlandırma ve tersimat hataları kadastro müdürlüğünce düzeltilip tebliğ edilir; 30 gün içinde dava açılmazsa kesinleşir." },
    { keys: ["taks", "kaks", "emsal", "cekme"], text: "[Planlı Alanlar İmar Yönetmeliği] Genel uygulamada ön bahçe en az 5 m, yan bahçe en az 3 m (4 kata kadar) uygulanır; TAKS taban alanı/parsel alanı, KAKS toplam inşaat/parsel alanı oranıdır." },
    { keys: ["lihkab", "ek-2", "ek-15", "ek-18"], text: "[5368 / LİHKAB Yönetmeliği] EK-2 aplikasyon, EK-11 sınırlandırma, EK-15 ölçü/semt krokisi ve EK-18 yüzölçümü/tecviz kontrol cetveli resmi belgelerdir." },
    { keys: ["bohhbuy", "turef", "itrf", "gnss"], text: "[BÖHHBÜY] Ulusal datum TUREF (ITRF96, 2005.00 epok) ve 3° dilimli TM projeksiyonu esas alınır; GNSS/RTK ölçülerinde Fix/PDOP kayıtları tutulmalıdır." },
  ];

  const aiChat = document.getElementById("studioAiChat");
  const aiForm = document.getElementById("studioAiForm");
  const aiInput = document.getElementById("studioAiInput");
  const aiModePill = document.getElementById("studioAiMode");
  const CFG = window.HARITACAD_CONFIG || {};
  const cloudReady = Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  if (aiModePill) aiModePill.textContent = cloudReady ? "BULUT+YEREL" : "YEREL";

  function aiAppend(role, txt) {
    if (!aiChat) return;
    const div = document.createElement("div");
    div.className = `ai-msg ${role}`;
    div.innerHTML = role === "bot" ? `<b>Harita AI:</b> ${String(txt).replace(/</g, "&lt;")}` : String(txt).replace(/</g, "&lt;");
    aiChat.appendChild(div);
    aiChat.scrollTop = aiChat.scrollHeight;
  }

  function foldTr(s) {
    return String(s || "").toLocaleLowerCase("tr").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ş/g, "s").replace(/ü/g, "u");
  }

  async function runStudioAI(raw) {
    const q = String(raw || "").trim();
    if (!q) return;
    aiAppend("user", q);
    const f = foldTr(q);

    // 1. Offline Mevzuat RAG
    const mevHit = STUDIO_MEVZUAT.find((m) => m.keys.some((k) => f.includes(k)));
    if (mevHit && (f.includes("nedir") || f.includes("sinir") || f.includes("madde") || f.includes("mevzuat") || f.includes("kanun") || f.includes("3402") || f.includes("bohhbuy") || f.includes("taks") || f.includes("kaks"))) {
      aiAppend("bot", mevHit.text);
      return;
    }

    // 2. Rectangle draw: "45 m x 30 m dikdörtgen çiz"
    const rectM = f.match(/(\d+(?:[.,]\d+)?)\s*(?:m|metre)?\s*[x×]\s*(\d+(?:[.,]\d+)?)/);
    if (rectM && (f.includes("dikdortgen") || f.includes("ciz") || f.includes("parsel"))) {
      const rw = parseFloat(rectM[1].replace(",", "."));
      const rh = parseFloat(rectM[2].replace(",", "."));
      recordUndo();
      ensureLayer("PARSEL", "#2dd4a8");
      state.entities.push({ type: "polyline", closed: true, layer: "PARSEL", points: [[0, 0], [rw, 0], [rw, rh], [0, rh]] });
      state.selectedIndex = state.entities.length - 1;
      refreshLayers(); refreshProps(); fitAll();
      aiAppend("bot", `✓ ${rw} × ${rh} m dikdörtgen parsel çizildi (Alan = ${(rw * rh).toFixed(2)} m², Ctrl+Z destekli).`);
      return;
    }

    // 3. Evenly spaced points: "10 m arayla 4 nokta çiz"
    if (f.includes("nokta") && (f.includes("ciz") || f.includes("ekle"))) {
      const nums = (f.match(/\d+(?:[.,]\d+)?/g) || []).map((v) => parseFloat(v.replace(",", ".")));
      if (nums.length >= 2) {
        const step = nums[0], count = Math.min(50, Math.max(2, Math.round(nums[1])));
        recordUndo();
        ensureLayer("NOKTA", "#38bdf8");
        for (let i = 0; i < count; i++) {
          state.entities.push({ type: "point", name: `N${i + 1}`, points: [[i * step, 0]], layer: "NOKTA" });
        }
        refreshLayers(); fitAll();
        aiAppend("bot", `✓ Birbirine ${step} m uzaklıkta ${count} nokta eklendi (Ctrl+Z destekli).`);
        return;
      }
    }

    // 4. Equal-area subdivision: "seçili parseli 3 eşit parçaya böl"
    if (f.includes("ifraz") || (f.includes("bol") && f.includes("parca"))) {
      const p = getSelectedClosedParcel();
      if (!p) { aiAppend("bot", "Önce kapalı bir parsel seçin veya çizin."); return; }
      const nM = f.match(/\b([2-9]|10)\b/);
      const n = nM ? parseInt(nM[1], 10) : 2;
      document.getElementById("ifrazN").value = n;
      const parts = subdivideEqual(p.points, n, parseFloat(document.getElementById("ifrazAngle").value) || 0);
      state.previewParts = parts;
      render();
      aiAppend("bot", `✓ Seçili parsel ${n} eşit parçaya bölündü (önizlemede).\n` + parts.map((x) => `• ${x.label}: ${x.area.toFixed(2)} m²`).join("\n"));
      return;
    }

    // 5. Area calculation
    if (f.includes("alan") || f.includes("tecviz") || f.includes("cevre")) {
      const p = getSelectedClosedParcel();
      if (!p) { aiAppend("bot", "Çizimde kapalı bir parsel bulunamadı."); return; }
      const area = Math.abs(signedArea(p.points));
      const perim = polyPerimeter(p.points);
      aiAppend("bot", `✓ Gauss Alanı: ${area.toFixed(2)} m² (${(area / 1000).toFixed(4)} da) | Çevre: ${perim.toFixed(2)} m | Tecviz (1:1000): ±${tecvizLimit(area, 1000).toFixed(2)} m²`);
      return;
    }

    // 6. Print triggers
    if (f.includes("ek-15") || f.includes("ek15")) { printOfficialForm("EK-15"); aiAppend("bot", "EK-15 Ölçü/Semt Krokisi yazdırma penceresi açıldı."); return; }
    if (f.includes("ek-18") || f.includes("ek18")) { printOfficialForm("EK-18"); aiAppend("bot", "EK-18 Gauss Hesap Cetveli yazdırma penceresi açıldı."); return; }
    if (f.includes("ek-2") || f.includes("ek2") || f.includes("kroki")) { printOfficialForm("EK-2"); aiAppend("bot", "EK-2 Aplikasyon Krokisi yazdırma penceresi açıldı."); return; }

    // 7. Cloud AI Proxy fallback (when config.js + logged-in session exist)
    try {
      const rawAcc = localStorage.getItem("haritacad_beta_account_v1");
      const acc = rawAcc ? JSON.parse(rawAcc) : null;
      const proxyUrl = String(CFG.AI_PROXY_URL || "").trim() || (CFG.SUPABASE_URL ? `${String(CFG.SUPABASE_URL).replace(/\/+$/, "")}/functions/v1/ai-proxy` : "");
      if (cloudReady && proxyUrl && acc?.accessToken) {
        const resp = await fetch(proxyUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: CFG.SUPABASE_ANON_KEY, Authorization: `Bearer ${acc.accessToken}` },
          body: JSON.stringify({ prompt: q, drawing_summary: `${state.entities.length} nesne`, app_version: "online-studio" }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
        aiAppend("bot", data.text || "Bulut yanıtı alındı.");
        return;
      }
    } catch (err) {
      aiAppend("bot", `Bulut AI hatası: ${err.message}`);
      return;
    }

    aiAppend("bot", "Bu komutu yerel kurallarla eşleştiremedim. Örnek: '45 m x 30 m dikdörtgen çiz', 'seçili parseli 3 eşit parçaya böl', 'parsel alanını hesapla' veya 'DOP sınırı nedir'.");
  }

  document.querySelectorAll(".ai-chip").forEach((c) => c.addEventListener("click", () => runStudioAI(c.dataset.cmd)));
  aiForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    runStudioAI(aiInput.value);
    aiInput.value = "";
  });

  /* ---------------- Quick Engineering Calculator (v63.0.0) ---------------- */
  function initQuickCalc() {
    const angVal = document.getElementById("qcAngVal");
    const angUnit = document.getElementById("qcAngUnit");
    const angOut = document.getElementById("qcAngOut");
    const areaVal = document.getElementById("qcAreaVal");
    const areaUnit = document.getElementById("qcAreaUnit");
    const areaOut = document.getElementById("qcAreaOut");
    const tecArea = document.getElementById("qcTecArea");
    const tecOut = document.getElementById("qcTecOut");
    const curveR = document.getElementById("qcCurveR");
    const curveD = document.getElementById("qcCurveD");
    const curveOut = document.getElementById("qcCurveOut");
    if (!angVal || !angOut) return;

    const updAng = () => {
      const v = parseFloat(angVal.value) || 0;
      const isGon = angUnit.value === "gon";
      const deg = isGon ? v * 0.9 : v;
      const gon = isGon ? v : v / 0.9;
      const rad = (deg * Math.PI) / 180;
      angOut.innerHTML = `deg: <b>${deg.toFixed(4)}°</b><br/>gon: <b>${gon.toFixed(4)}</b> | rad: ${rad.toFixed(5)}`;
    };
    const updArea = () => {
      const v = Math.max(0, parseFloat(areaVal.value) || 0);
      const m2 = areaUnit.value === "da" ? v * 1000 : areaUnit.value === "ha" ? v * 10000 : v;
      areaOut.innerHTML = `m²: <b>${m2.toFixed(2)}</b><br/>da: <b>${(m2 / 1000).toFixed(4)}</b> | ha: <b>${(m2 / 10000).toFixed(5)}</b>`;
    };
    const updTec = () => {
      const a = Math.max(0, parseFloat(tecArea.value) || 0);
      const lim = 0.0004 * 1000 * Math.sqrt(a) + 0.0003 * a;
      tecOut.innerHTML = `1:1000 Tecviz: <b>±${lim.toFixed(2)} m²</b>`;
    };
    const updCurve = () => {
      const r = Math.max(1, parseFloat(curveR.value) || 1);
      const dGon = Math.max(0.01, Math.min(199.9, parseFloat(curveD.value) || 0.01));
      const dRad = (dGon * Math.PI) / 200;
      const T = r * Math.tan(dRad / 2);
      const K = r * dRad;
      curveOut.innerHTML = `Teğet T: <b>${T.toFixed(2)} m</b><br/>Yay K: <b>${K.toFixed(2)} m</b>`;
    };

    const imarArea = document.getElementById("qcImarArea");
    const imarTaks = document.getElementById("qcTaks");
    const imarKaks = document.getElementById("qcKaks");
    const imarDop = document.getElementById("qcDopPct");
    const imarOut = document.getElementById("qcImarOut");
    const updImar = () => {
      if (!imarArea || !imarOut) return;
      const a = Math.max(0, parseFloat(imarArea.value) || 0);
      const t = Math.max(0, parseFloat(imarTaks.value) || 0);
      const k = Math.max(0, parseFloat(imarKaks.value) || 0);
      const dop = Math.max(0, parseFloat(imarDop.value) || 0);
      const taban = a * t;
      const insaat = a * k;
      const kat = taban > 0 ? insaat / taban : 0;
      const durum = dop <= 45 ? "<b style='color:#34d399'>UYGUN</b>" : "<b style='color:#fb7185'>AŞILDI</b>";
      imarOut.innerHTML = `Taban: <b>${taban.toFixed(1)} m²</b> | İnşaat: <b>${insaat.toFixed(1)} m²</b> (~${kat.toFixed(1)} kat)<br/>DOP %${dop.toFixed(1)} → ${durum} (Sınır: %45)`;
    };

    const uavAlt = document.getElementById("qcUavAlt");
    const uavFoc = document.getElementById("qcUavFoc");
    const uavSw = document.getElementById("qcUavSw");
    const uavIw = document.getElementById("qcUavIw");
    const uavOut = document.getElementById("qcUavOut");
    const updUav = () => {
      if (!uavAlt || !uavOut) return;
      const h = Math.max(1, parseFloat(uavAlt.value) || 100);
      const f = Math.max(1, parseFloat(uavFoc.value) || 24);
      const sw = Math.max(1, parseFloat(uavSw.value) || 36);
      const iw = Math.max(100, parseFloat(uavIw.value) || 6000);
      const gsdM = (h * (sw / 1000)) / ((f / 1000) * iw);
      const footW = gsdM * iw;
      uavOut.innerHTML = `GSD: <b>${(gsdM * 100).toFixed(2)} cm/px</b><br/>Genişlik Ayak İzi: <b>${footW.toFixed(1)} m</b>`;
    };

    [angVal, angUnit].forEach((el) => el.addEventListener("input", updAng));
    [areaVal, areaUnit].forEach((el) => el.addEventListener("input", updArea));
    tecArea.addEventListener("input", updTec);
    [curveR, curveD].forEach((el) => el.addEventListener("input", updCurve));
    [imarArea, imarTaks, imarKaks, imarDop].filter(Boolean).forEach((el) => el.addEventListener("input", updImar));
    [uavAlt, uavFoc, uavSw, uavIw].filter(Boolean).forEach((el) => el.addEventListener("input", updUav));
    updAng(); updArea(); updTec(); updCurve(); updImar(); updUav();

    const btnCopy = document.getElementById("btnCopyQuickCalc");
    const copyMsg = document.getElementById("qcCopyMsg");
    btnCopy?.addEventListener("click", async () => {
      const strip = (el) => (el ? el.innerText.replace(/\n+/g, " | ").trim() : "");
      const txt = [
        "HaritaCAD Online Stüdyo — Hızlı Hesap Özeti (v65.0.0)",
        "----------------------------------------------------",
        `Açı: ${strip(angOut)}`,
        `Alan: ${strip(areaOut)}`,
        `Tecviz: ${strip(tecOut)}`,
        `Yatay Kurp: ${strip(curveOut)}`,
        `İmar & DOP: ${strip(imarOut)}`,
        `İHA GSD: ${strip(uavOut)}`,
      ].join("\n");
      try {
        await navigator.clipboard.writeText(txt);
        if (copyMsg) copyMsg.textContent = "Panoya kopyalandı.";
        setStatus("Hızlı hesap özeti panoya kopyalandı.");
      } catch {
        if (copyMsg) copyMsg.textContent = "Kopyalama izni verilemedi.";
      }
    });

    const btnCsv = document.getElementById("btnCsvQuickCalc");
    btnCsv?.addEventListener("click", () => {
      const strip = (el) => (el ? el.innerText.replace(/\n+/g, " | ").replace(/;/g, ",").trim() : "");
      const rows = [
        ["Bölüm", "Sonuç"],
        ["Açı", strip(angOut)],
        ["Alan", strip(areaOut)],
        ["1:1000 Tecviz", strip(tecOut)],
        ["Yatay Kurp (T/K)", strip(curveOut)],
        ["İmar TAKS/KAKS & DOP", strip(imarOut)],
        ["İHA Fotogrametri (GSD)", strip(uavOut)],
      ];
      const csv = "\uFEFF" + rows.map((r) => r.join(";")).join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "haritacad_hizli_hesap_v67.csv";
      a.click();
      URL.revokeObjectURL(a.href);
      if (copyMsg) copyMsg.textContent = "CSV dosyası indirildi.";
      setStatus("Hızlı hesap CSV dosyası indirildi.");
    });

    const btnAddUav = document.getElementById("btnAddUavFootprint");
    btnAddUav?.addEventListener("click", () => {
      const h = Math.max(1, parseFloat(uavAlt?.value) || 100);
      const f = Math.max(1, parseFloat(uavFoc?.value) || 24);
      const sw = Math.max(1, parseFloat(uavSw?.value) || 36);
      const iw = Math.max(100, parseFloat(uavIw?.value) || 6000);
      const gsdM = (h * (sw / 1000)) / ((f / 1000) * iw);
      const fw = gsdM * iw;
      const fh = fw * 0.667;
      recordUndo();
      ensureLayer("IHA_AYAKIZI", "#f59e0b");
      state.entities.push({
        type: "polyline",
        closed: true,
        layer: "IHA_AYAKIZI",
        points: [[0, 0], [fw, 0], [fw, fh], [0, fh]],
      });
      state.entities.push({
        type: "text",
        name: "",
        text: `IHA AYAK IZI ${fw.toFixed(1)}×${fh.toFixed(1)} m\nGSD ${(gsdM * 100).toFixed(2)} cm/px`,
        points: [[fw * 0.5, fh * 0.5]],
        height: Math.max(1.8, fh * 0.05),
        align: "center",
        bg_mask: true,
        box_frame: true,
        layer: "IHA_AYAKIZI",
      });
      refreshLayers(); refreshProps(); fitAll();
      setStatus(`IHA_AYAKIZI eklendi (${fw.toFixed(1)}×${fh.toFixed(1)} m) — Ctrl+Z ile geri alınabilir.`);
    });

    const btnStampParcel = document.getElementById("btnStampParcel");
    btnStampParcel?.addEventListener("click", () => {
      const e = state.entities[state.selectedIndex];
      if (!e || e.type !== "polyline" || !e.closed || !Array.isArray(e.points) || e.points.length < 3) {
        setStatus("OZET_TABLO için önce kapalı bir parsel (polyline) seçin.");
        return;
      }
      let area2 = 0, perim = 0, cx = 0, cy = 0;
      const pts = e.points;
      for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
        area2 += p1[0] * p2[1] - p2[0] * p1[1];
        perim += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        cx += p1[0]; cy += p1[1];
      }
      const area = Math.abs(area2) * 0.5;
      cx /= pts.length; cy /= pts.length;
      const lim = 0.0004 * 1000 * Math.sqrt(area) + 0.0003 * area;
      recordUndo();
      ensureLayer("OZET_TABLO", "#38bdf8");
      state.entities.push({
        type: "text",
        name: "",
        text: `PARSEL OZETI\nAlan: ${area.toFixed(2)} m² (${(area / 1000).toFixed(3)} da)\nÇevre: ${perim.toFixed(2)} m\n1:1000 Tecviz: ±${lim.toFixed(2)} m²`,
        points: [[cx, cy]],
        height: 1.8,
        align: "center",
        bg_mask: true,
        box_frame: true,
        layer: "OZET_TABLO",
      });
      refreshLayers(); refreshProps(); render();
      setStatus(`OZET_TABLO eklendi (${area.toFixed(2)} m²) — Ctrl+Z ile geri alınabilir.`);
    });

    const btnClearSummary = document.getElementById("btnClearSummaryLayers");
    btnClearSummary?.addEventListener("click", () => {
      const targetLayers = new Set(["OZET_TABLO", "IHA_AYAKIZI"]);
      const before = state.entities.length;
      const kept = state.entities.filter((ent) => !targetLayers.has(ent.layer));
      const removed = before - kept.length;
      if (removed === 0) {
        setStatus("Temizlenecek özet katmanı (OZET_TABLO / IHA_AYAKIZI) bulunamadı.");
        return;
      }
      recordUndo();
      state.entities = kept;
      state.selectedIndex = -1;
      refreshLayers(); refreshProps(); render();
      setStatus(`${removed} özet nesnesi temizlendi — Ctrl+Z ile geri alınabilir.`);
    });

    const btnOpenOfficialParcel = document.getElementById("btnOpenOfficialParcel");
    const btnImportParcelBridge = document.getElementById("btnImportParcelBridge");
    const parcelBridgeFile = document.getElementById("parcelBridgeFile");
    const parcelBridgeMsg = document.getElementById("parcelBridgeMsg");

    btnOpenOfficialParcel?.addEventListener("click", () => {
      window.open("https://parselsorgu.tkgm.gov.tr/", "_blank", "noopener,noreferrer");
      if (parcelBridgeMsg) parcelBridgeMsg.textContent = "Resmî sayfa açıldı. İndirdiğiniz .geojson/.kml dosyasını seçebilirsiniz.";
      setStatus("Resmî parsel sorgu sayfası yeni sekmede açıldı.");
    });

    btnImportParcelBridge?.addEventListener("click", () => parcelBridgeFile?.click());

    parcelBridgeFile?.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const ext = file.name.toLowerCase().split(".").pop();
        const rawRings = [];
        if (ext === "geojson" || ext === "json") {
          const data = JSON.parse(text);
          const feats = Array.isArray(data.features) ? data.features : [data];
          feats.forEach((f, idx) => {
            const g = f.geometry || f;
            const label = (f.properties && (f.properties.parsel || f.properties.name || f.properties.id)) || `Parsel_${idx + 1}`;
            if (g?.type === "Polygon" && g.coordinates?.[0]?.length >= 3) {
              rawRings.push({ label, pts: g.coordinates[0].map((c) => [Number(c[0]), Number(c[1])]) });
            } else if (g?.type === "MultiPolygon" && Array.isArray(g.coordinates)) {
              g.coordinates.forEach((poly, pi) => {
                if (poly?.[0]?.length >= 3) rawRings.push({ label: `${label}_${pi + 1}`, pts: poly[0].map((c) => [Number(c[0]), Number(c[1])]) });
              });
            }
          });
        } else if (ext === "kml") {
          const doc = new DOMParser().parseFromString(text, "application/xml");
          const nodes = doc.getElementsByTagName("coordinates");
          for (let i = 0; i < nodes.length; i++) {
            const pts = (nodes[i].textContent || "").trim().split(/\s+/).map((tok) => tok.split(",").slice(0, 2).map(Number)).filter((p) => p.length === 2 && !isNaN(p[0]) && !isNaN(p[1]));
            if (pts.length >= 3) rawRings.push({ label: `KML_Parsel_${i + 1}`, pts });
          }
        }
        if (!rawRings.length) throw new Error("Dosyada kapalı parsel poligonu bulunamadı.");

        const first = rawRings[0].pts;
        const isWgs = first.every(([x, y]) => x >= -180 && x <= 180 && y >= -90 && y <= 90);
        let lon0 = 0, lat0 = 0;
        if (isWgs) {
          lon0 = first.reduce((s, p) => s + p[0], 0) / first.length;
          lat0 = first.reduce((s, p) => s + p[1], 0) / first.length;
        }
        const cosLat = Math.cos((lat0 * Math.PI) / 180);
        const toLocal = ([x, y]) => isWgs ? [(x - lon0) * 111320 * cosLat, (y - lat0) * 110540] : [x, y];

        recordUndo();
        ensureLayer("PARSEL_AKTAR", "#2dd4a8");
        let totalArea = 0;
        rawRings.forEach(({ label, pts }) => {
          const clean = pts.map(toLocal);
          if (clean.length > 2 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 1e-6) clean.pop();
          if (clean.length < 3) return;
          let area2 = 0, perim = 0, cx = 0, cy = 0;
          for (let i = 0; i < clean.length; i++) {
            const p1 = clean[i], p2 = clean[(i + 1) % clean.length];
            area2 += p1[0] * p2[1] - p2[0] * p1[1];
            perim += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
            cx += p1[0]; cy += p1[1];
          }
          const area = Math.abs(area2) * 0.5;
          totalArea += area;
          cx /= clean.length; cy /= clean.length;
          const lim = 0.0004 * 1000 * Math.sqrt(area) + 0.0003 * area;
          state.entities.push({ type: "polyline", closed: true, layer: "PARSEL_AKTAR", name: label, points: clean });
          state.entities.push({
            type: "text", name: "", layer: "PARSEL_AKTAR", align: "center", bg_mask: true, box_frame: true, height: 1.6,
            points: [[cx, cy]],
            text: `${label}\n${area.toFixed(2)} m² (${(area / 1000).toFixed(3)} da)\nÇ:${perim.toFixed(1)}m | ±${lim.toFixed(2)}m²`,
          });
        });
        refreshLayers(); refreshProps(); fitAll();
        const msg = `${rawRings.length} parsel eklendi (${totalArea.toFixed(2)} m²) — PARSEL_AKTAR`;
        if (parcelBridgeMsg) parcelBridgeMsg.textContent = msg;
        setStatus(msg);
      } catch (err) {
        if (parcelBridgeMsg) parcelBridgeMsg.textContent = `Hata: ${err.message}`;
        setStatus(`Parsel aktarma hatası: ${err.message}`);
      }
    });
  }

  /* ---------------- Live Drawing Stats Card (v71.0.0) ---------------- */
  function updateStudioStats() {
    const out = document.getElementById("studioStatsOut");
    if (!out) return;
    const total = state.entities.length;
    const layers = Object.keys(state.layers).length;
    let pts = 0, totalLen = 0, totalArea = 0;
    for (const e of state.entities) {
      if (e.type === "point") pts += 1;
      else if (e.type === "line" && Array.isArray(e.points) && e.points.length >= 2) {
        totalLen += Math.hypot(e.points[1][0] - e.points[0][0], e.points[1][1] - e.points[0][1]);
      } else if (e.type === "polyline" && Array.isArray(e.points) && e.points.length >= 2) {
        const p = e.points;
        const n = e.closed ? p.length : p.length - 1;
        let a2 = 0;
        for (let i = 0; i < n; i++) {
          const p1 = p[i], p2 = p[(i + 1) % p.length];
          totalLen += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
          if (e.closed) a2 += p1[0] * p2[1] - p2[0] * p1[1];
        }
        if (e.closed && p.length >= 3) totalArea += Math.abs(a2) * 0.5;
      }
    }
    out.innerHTML =
      `Nesne: <b>${total}</b> | Katman: <b>${layers}</b> | Nokta: <b>${pts}</b><br/>` +
      `Kapalı Alan: <b>${totalArea.toFixed(1)} m²</b> (${(totalArea / 1000).toFixed(3)} da)<br/>` +
      `Toplam Uzunluk: <b>${totalLen.toFixed(1)} m</b>`;
    out.dataset.summary = JSON.stringify({ total, layers, pts, totalArea: Number(totalArea.toFixed(2)), totalLen: Number(totalLen.toFixed(2)) });
  }

  document.getElementById("btnExportParcelNcn")?.addEventListener("click", () => {
    const e = state.entities[state.selectedIndex];
    if (!e || e.type !== "polyline" || !Array.isArray(e.points) || e.points.length < 3) {
      setStatus("NCN indirmek için önce kapalı bir parsel (polyline) seçin.");
      return;
    }
    const code = String(e.name || e.layer || "PARSEL").replace(/\s+/g, "_");
    const lines = e.points.map((p, i) => `P${i + 1} ${Number(p[0]).toFixed(3)} ${Number(p[1]).toFixed(3)} 0.000 ${code}`);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8;" }));
    a.download = `${code.toLowerCase()}_v73.ncn`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Seçili parsel NCN indirildi (${e.points.length} köşe).`);
  });

  document.getElementById("btnExportParcelGeoJson")?.addEventListener("click", () => {
    const e = state.entities[state.selectedIndex];
    if (!e || e.type !== "polyline" || !Array.isArray(e.points) || e.points.length < 3) {
      setStatus("GeoJSON indirmek için önce kapalı bir parsel (polyline) seçin.");
      return;
    }
    const name = String(e.name || e.layer || "PARSEL");
    const ring = e.points.map((p) => [Number(p[0]), Number(p[1])]);
    ring.push([...ring[0]]);
    const payload = {
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { parsel: name, layer: e.layer || "PARSEL" }, geometry: { type: "Polygon", coordinates: [ring] } }],
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/geo+json;charset=utf-8;" }));
    a.download = `${name.replace(/\s+/g, "_").toLowerCase()}_v74.geojson`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Seçili parsel GeoJSON indirildi (${e.points.length} köşe).`);
  });

  document.getElementById("btnExportParcelKml")?.addEventListener("click", () => {
    const e = state.entities[state.selectedIndex];
    if (!e || e.type !== "polyline" || !Array.isArray(e.points) || e.points.length < 3) {
      setStatus("KML indirmek için önce kapalı bir parsel (polyline) seçin.");
      return;
    }
    const name = String(e.name || e.layer || "PARSEL");
    const coords = [...e.points, e.points[0]].map((p) => `${Number(p[0]).toFixed(6)},${Number(p[1]).toFixed(6)},0`).join(" ");
    const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>${name}</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${coords}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([kml], { type: "application/vnd.google-earth.kml+xml;charset=utf-8;" }));
    a.download = `${name.replace(/\s+/g, "_").toLowerCase()}_v75.kml`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Seçili parsel KML indirildi (${e.points.length} köşe).`);
  });

  document.getElementById("btnExportParcelDxf")?.addEventListener("click", () => {
    const e = state.entities[state.selectedIndex];
    if (!e || e.type !== "polyline" || !Array.isArray(e.points) || e.points.length < 3) {
      setStatus("DXF indirmek için önce kapalı bir parsel (polyline) seçin.");
      return;
    }
    const layer = String(e.layer || "PARSEL_AKTAR").replace(/\s+/g, "_");
    const name = String(e.name || layer).replace(/\s+/g, "_").toLowerCase();
    const lines = ["0", "SECTION", "2", "ENTITIES", "0", "POLYLINE", "8", layer, "66", "1", "70", "1"];
    e.points.forEach((p) => {
      lines.push("0", "VERTEX", "8", layer, "10", Number(p[0]).toFixed(3), "20", Number(p[1]).toFixed(3), "30", "0.0");
    });
    lines.push("0", "SEQEND", "0", "ENDSEC", "0", "EOF");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "application/dxf;charset=utf-8;" }));
    a.download = `${name}_v76.dxf`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Seçili parsel DXF indirildi (${e.points.length} köşe).`);
  });

  document.getElementById("btnExportParcelCornerCsv")?.addEventListener("click", () => {
    const e = state.entities[state.selectedIndex];
    if (!e || e.type !== "polyline" || !Array.isArray(e.points) || e.points.length < 3) {
      setStatus("Köşe cetveli için önce kapalı bir parsel (polyline) seçin.");
      return;
    }
    const pts = e.points;
    let a2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
      a2 += p1[0] * p2[1] - p2[0] * p1[1];
    }
    const area = Math.abs(a2) * 0.5;
    const lim = 0.0004 * 1000 * Math.sqrt(area) + 0.0003 * area;
    const name = String(e.name || e.layer || "PARSEL");
    const rows = [["Parsel", "Köşe", "Y / Doğu (m)", "X / Kuzey (m)", "Kenar (m)", "Alan (m²)", "1:1000 Tecviz (±m²)"]];
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      rows.push([name, `K${i + 1}`, Number(p1[0]).toFixed(3), Number(p1[1]).toFixed(3), len.toFixed(3), area.toFixed(2), lim.toFixed(2)]);
    }
    const csv = "\uFEFF" + rows.map((r) => r.join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    a.download = `${name.replace(/\s+/g, "_").toLowerCase()}_kose_cetveli_v77.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Köşe cetveli CSV indirildi (${pts.length} köşe).`);
  });

  document.getElementById("btnExportAllDxf")?.addEventListener("click", () => {
    if (!state.entities.length) {
      setStatus("DXF olarak dışa aktarılacak nesne yok.");
      return;
    }
    const lines = ["0", "SECTION", "2", "ENTITIES"];
    for (const e of state.entities) {
      const layer = String(e.layer || "0").replace(/\s+/g, "_");
      if (e.type === "point" && e.points?.[0]) {
        const p = e.points[0];
        lines.push("0", "POINT", "8", layer, "10", Number(p[0]).toFixed(3), "20", Number(p[1]).toFixed(3), "30", Number(e.z || 0).toFixed(3));
      } else if (e.type === "line" && e.points?.length >= 2) {
        const [a, b] = e.points;
        lines.push("0", "LINE", "8", layer, "10", Number(a[0]).toFixed(3), "20", Number(a[1]).toFixed(3), "30", "0.0", "11", Number(b[0]).toFixed(3), "21", Number(b[1]).toFixed(3), "31", "0.0");
      } else if (e.type === "polyline" && e.points?.length >= 2) {
        lines.push("0", "POLYLINE", "8", layer, "66", "1", "70", e.closed ? "1" : "0");
        for (const p of e.points) lines.push("0", "VERTEX", "8", layer, "10", Number(p[0]).toFixed(3), "20", Number(p[1]).toFixed(3), "30", "0.0");
        lines.push("0", "SEQEND");
      } else if (e.type === "circle" && e.points?.length >= 2) {
        const [c, r] = e.points;
        lines.push("0", "CIRCLE", "8", layer, "10", Number(c[0]).toFixed(3), "20", Number(c[1]).toFixed(3), "30", "0.0", "40", Number(r).toFixed(3));
      } else if (e.type === "text" && e.points?.[0]) {
        const p = e.points[0];
        const txt = String(e.text || e.name || "").replace(/\r?\n/g, " ");
        lines.push("0", "TEXT", "8", layer, "10", Number(p[0]).toFixed(3), "20", Number(p[1]).toFixed(3), "30", "0.0", "40", Number(e.height || 1.6).toFixed(2), "1", txt);
      }
    }
    lines.push("0", "ENDSEC", "0", "EOF");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "application/dxf;charset=utf-8;" }));
    a.download = "haritacad_tum_cizim_v78.dxf";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Tüm çizim DXF olarak indirildi (${state.entities.length} nesne).`);
  });

  document.getElementById("btnExportProjectHtml")?.addEventListener("click", () => {
    updateStudioStats();
    const out = document.getElementById("studioStatsOut");
    const s = out?.dataset.summary ? JSON.parse(out.dataset.summary) : { total: 0, layers: 0, pts: 0, totalArea: 0, totalLen: 0 };
    const xs = [], ys = [];
    for (const e of state.entities) {
      if (e.type === "circle" && e.points?.length >= 2) {
        const [c, r] = e.points;
        xs.push(c[0] - r, c[0] + r); ys.push(c[1] - r, c[1] + r);
      } else {
        for (const p of (e.points || [])) if (Array.isArray(p) && p.length >= 2) { xs.push(Number(p[0])); ys.push(Number(p[1])); }
      }
    }
    let svgBody = '<text x="20" y="40" fill="#64748b">Çizim boş</text>';
    if (xs.length && ys.length) {
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const w = 640, h = 340, pad = 28;
      const sc = Math.min((w - 2 * pad) / Math.max(1e-6, maxX - minX), (h - 2 * pad) / Math.max(1e-6, maxY - minY));
      const ox = w * 0.5 - ((minX + maxX) * 0.5) * sc;
      const oy = h * 0.5 + ((minY + maxY) * 0.5) * sc;
      const parts = [];
      for (const e of state.entities) {
        const col = (state.layers[e.layer] && state.layers[e.layer].color) || "#0f766e";
        if (e.type === "polyline" && e.points?.length >= 2) {
          const pts = e.points.map((p) => `${(ox + p[0] * sc).toFixed(1)},${(oy - p[1] * sc).toFixed(1)}`).join(" ");
          parts.push(e.closed
            ? `<polygon points="${pts}" fill="rgba(45,212,168,0.22)" stroke="${col}" stroke-width="2"/>`
            : `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.8"/>`);
        } else if (e.type === "line" && e.points?.length >= 2) {
          const [a, b] = e.points;
          parts.push(`<line x1="${(ox + a[0] * sc).toFixed(1)}" y1="${(oy - a[1] * sc).toFixed(1)}" x2="${(ox + b[0] * sc).toFixed(1)}" y2="${(oy - b[1] * sc).toFixed(1)}" stroke="${col}" stroke-width="1.6"/>`);
        } else if (e.type === "circle" && e.points?.length >= 2) {
          const [c, r] = e.points;
          parts.push(`<circle cx="${(ox + c[0] * sc).toFixed(1)}" cy="${(oy - c[1] * sc).toFixed(1)}" r="${(Math.abs(r) * sc).toFixed(1)}" fill="none" stroke="${col}" stroke-width="1.6"/>`);
        } else if (e.type === "point" && e.points?.[0]) {
          const p = e.points[0];
          parts.push(`<circle cx="${(ox + p[0] * sc).toFixed(1)}" cy="${(oy - p[1] * sc).toFixed(1)}" r="3" fill="${col}"/>`);
        }
      }
      svgBody = parts.join("");
    }
    const html = `<!DOCTYPE html><html lang="tr"><head><meta charset="UTF-8"/><title>HaritaCAD v80.0.0 — Proje Özeti</title><style>body{font-family:Segoe UI,system-ui,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0}header{background:#0f172a;color:#fff;padding:18px 22px;border-radius:12px;margin-bottom:18px}header h1{margin:0 0 4px;color:#34d399;font-size:20px}.kpi{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px}.box{background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:10px 14px;font-size:13px}.box b{display:block;font-size:16px;color:#0f766e}svg{width:100%;max-width:760px;background:#0b1120;border-radius:12px;display:block}</style></head><body><header><h1>HaritaCAD Online Stüdyo — Proje Özeti Raporu</h1><p>Sürüm: v80.0.0 · Tarih: ${new Date().toLocaleString("tr-TR")}</p></header><div class="kpi"><div class="box">Toplam Nesne<b>${s.total}</b></div><div class="box">Katman<b>${s.layers}</b></div><div class="box">Nokta<b>${s.pts}</b></div><div class="box">Kapalı Alan<b>${s.totalArea} m² (${(s.totalArea / 1000).toFixed(3)} da)</b></div><div class="box">Toplam Uzunluk<b>${s.totalLen} m</b></div></div><svg viewBox="0 0 640 340">${svgBody}</svg></body></html>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8;" }));
    a.download = "haritacad_proje_ozeti_v80.html";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus("Proje özeti raporu (HTML + SVG) indirildi.");
  });

  document.getElementById("btnExportAllHcad")?.addEventListener("click", () => {
    const payload = {
      format: "haritacad-project",
      version: "79.0.0",
      saved_at: new Date().toISOString(),
      layers: state.layers,
      entities: state.entities,
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8;" }));
    a.download = "haritacad_proje_v79.hcad";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Proje .HCAD indirildi (${state.entities.length} nesne).`);
  });

  document.getElementById("btnExportParcelSvg")?.addEventListener("click", () => {
    const e = state.entities[state.selectedIndex];
    if (!e || e.type !== "polyline" || !Array.isArray(e.points) || e.points.length < 3) {
      setStatus("SVG indirmek için önce kapalı bir parsel (polyline) seçin.");
      return;
    }
    const pts = e.points;
    const xs = pts.map((p) => Number(p[0])), ys = pts.map((p) => Number(p[1]));
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = 640, h = 400, pad = 40;
    const sc = Math.min((w - 2 * pad) / Math.max(1e-6, maxX - minX), (h - 2 * pad) / Math.max(1e-6, maxY - minY));
    const ox = w * 0.5 - ((minX + maxX) * 0.5) * sc;
    const oy = h * 0.5 + ((minY + maxY) * 0.5) * sc;
    const polyPts = pts.map((p) => `${(ox + p[0] * sc).toFixed(1)},${(oy - p[1] * sc).toFixed(1)}`).join(" ");
    const labels = pts.map((p, i) => {
      const sx = ox + p[0] * sc, sy = oy - p[1] * sc;
      return `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4" fill="#0f172a"/><text x="${(sx + 6).toFixed(1)}" y="${(sy - 5).toFixed(1)}" font-family="Segoe UI,sans-serif" font-size="12" font-weight="700" fill="#0f172a">K${i + 1}</text>`;
    }).join("");
    const name = String(e.name || e.layer || "PARSEL").replace(/\s+/g, "_").toLowerCase();
    const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#ffffff"/><polygon points="${polyPts}" fill="rgba(45,212,168,0.28)" stroke="#0f766e" stroke-width="2.5"/>${labels}</svg>\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8;" }));
    a.download = `${name}_v81.svg`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Seçili parsel SVG indirildi (${pts.length} köşe).`);
  });

  document.getElementById("btnExportAllSvg")?.addEventListener("click", () => {
    if (!state.entities.length) {
      setStatus("SVG olarak dışa aktarılacak nesne yok.");
      return;
    }
    const xs = [], ys = [];
    for (const e of state.entities) {
      if (e.type === "circle" && e.points?.length >= 2) {
        const [c, r] = e.points;
        xs.push(c[0] - r, c[0] + r); ys.push(c[1] - r, c[1] + r);
      } else {
        for (const p of (e.points || [])) if (Array.isArray(p) && p.length >= 2) { xs.push(Number(p[0])); ys.push(Number(p[1])); }
      }
    }
    const w = 960, h = 600, pad = 36;
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const sc = Math.min((w - 2 * pad) / Math.max(1e-6, maxX - minX), (h - 2 * pad) / Math.max(1e-6, maxY - minY));
    const ox = w * 0.5 - ((minX + maxX) * 0.5) * sc;
    const oy = h * 0.5 + ((minY + maxY) * 0.5) * sc;
    const parts = [`<rect width="${w}" height="${h}" fill="#0b1120"/>`];
    for (const e of state.entities) {
      const col = (state.layers[e.layer] && state.layers[e.layer].color) || "#2dd4a8";
      if (e.type === "polyline" && e.points?.length >= 2) {
        const pts = e.points.map((p) => `${(ox + p[0] * sc).toFixed(1)},${(oy - p[1] * sc).toFixed(1)}`).join(" ");
        parts.push(e.closed
          ? `<polygon points="${pts}" fill="rgba(45,212,168,0.18)" stroke="${col}" stroke-width="2"/>`
          : `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.8"/>`);
      } else if (e.type === "line" && e.points?.length >= 2) {
        const [a, b] = e.points;
        parts.push(`<line x1="${(ox + a[0] * sc).toFixed(1)}" y1="${(oy - a[1] * sc).toFixed(1)}" x2="${(ox + b[0] * sc).toFixed(1)}" y2="${(oy - b[1] * sc).toFixed(1)}" stroke="${col}" stroke-width="1.6"/>`);
      } else if (e.type === "circle" && e.points?.length >= 2) {
        const [c, r] = e.points;
        parts.push(`<circle cx="${(ox + c[0] * sc).toFixed(1)}" cy="${(oy - c[1] * sc).toFixed(1)}" r="${(Math.abs(r) * sc).toFixed(1)}" fill="none" stroke="${col}" stroke-width="1.6"/>`);
      } else if (e.type === "point" && e.points?.[0]) {
        const p = e.points[0];
        parts.push(`<circle cx="${(ox + p[0] * sc).toFixed(1)}" cy="${(oy - p[1] * sc).toFixed(1)}" r="3.2" fill="${col}"/>`);
      }
    }
    const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${parts.join("")}</svg>\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8;" }));
    a.download = "haritacad_tum_cizim_v82.svg";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Tüm çizim SVG indirildi (${state.entities.length} nesne).`);
  });

  document.getElementById("btnExportAllNcn")?.addEventListener("click", () => {
    const lines = [];
    let idx = 0;
    for (const e of state.entities) {
      const code = String(e.layer || "NOKTA").replace(/\s+/g, "_");
      if (e.type === "point" && e.points?.[0]) {
        idx += 1;
        const p = e.points[0];
        const name = String(e.name || `P${idx}`).replace(/\s+/g, "_");
        lines.push(`${name} ${Number(p[0]).toFixed(3)} ${Number(p[1]).toFixed(3)} ${Number(e.z || 0).toFixed(3)} ${code}`);
      } else if ((e.type === "polyline" || e.type === "line") && Array.isArray(e.points)) {
        for (const p of e.points) {
          idx += 1;
          lines.push(`P${idx} ${Number(p[0]).toFixed(3)} ${Number(p[1]).toFixed(3)} 0.000 ${code}`);
        }
      }
    }
    if (!lines.length) {
      setStatus("NCN olarak dışa aktarılacak nokta veya köşe yok.");
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8;" }));
    a.download = "haritacad_tum_noktalar_v83.ncn";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Tüm çizim NCN indirildi (${lines.length} nokta).`);
  });

  document.getElementById("btnExportAllGeoJson")?.addEventListener("click", () => {
    const features = [];
    for (const e of state.entities) {
      const props = { layer: e.layer || "0", name: e.name || "", type: e.type };
      if (e.type === "point" && e.points?.[0]) {
        features.push({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: [Number(e.points[0][0]), Number(e.points[0][1])] } });
      } else if (e.type === "line" && e.points?.length >= 2) {
        features.push({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: e.points.map((p) => [Number(p[0]), Number(p[1])]) } });
      } else if (e.type === "polyline" && e.points?.length >= 2) {
        const coords = e.points.map((p) => [Number(p[0]), Number(p[1])]);
        if (e.closed && coords.length >= 3) {
          coords.push([...coords[0]]);
          features.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [coords] } });
        } else {
          features.push({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: coords } });
        }
      }
    }
    if (!features.length) {
      setStatus("GeoJSON olarak dışa aktarılacak nesne yok.");
      return;
    }
    const fc = { type: "FeatureCollection", name: "HaritaCAD_v84", features };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(fc, null, 2)], { type: "application/geo+json;charset=utf-8;" }));
    a.download = "haritacad_tum_cizim_v84.geojson";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Tüm çizim GeoJSON indirildi (${features.length} feature).`);
  });

  document.getElementById("btnExportAllKml")?.addEventListener("click", () => {
    const marks = [];
    for (const e of state.entities) {
      const name = String(e.name || e.layer || e.type).replace(/[<>&]/g, "");
      if (e.type === "point" && e.points?.[0]) {
        const p = e.points[0];
        marks.push(`<Placemark><name>${name}</name><Point><coordinates>${Number(p[0]).toFixed(6)},${Number(p[1]).toFixed(6)},${Number(e.z || 0).toFixed(3)}</coordinates></Point></Placemark>`);
      } else if (e.type === "line" && e.points?.length >= 2) {
        const c = e.points.map((p) => `${Number(p[0]).toFixed(6)},${Number(p[1]).toFixed(6)},0`).join(" ");
        marks.push(`<Placemark><name>${name}</name><LineString><coordinates>${c}</coordinates></LineString></Placemark>`);
      } else if (e.type === "polyline" && e.points?.length >= 2) {
        const pts = e.closed && e.points.length >= 3 ? [...e.points, e.points[0]] : e.points;
        const c = pts.map((p) => `${Number(p[0]).toFixed(6)},${Number(p[1]).toFixed(6)},0`).join(" ");
        if (e.closed && e.points.length >= 3) {
          marks.push(`<Placemark><name>${name}</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${c}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`);
        } else {
          marks.push(`<Placemark><name>${name}</name><LineString><coordinates>${c}</coordinates></LineString></Placemark>`);
        }
      }
    }
    if (!marks.length) {
      setStatus("KML olarak dışa aktarılacak nesne yok.");
      return;
    }
    const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>HaritaCAD v85.0.0</name>${marks.join("")}</Document></kml>\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([kml], { type: "application/vnd.google-earth.kml+xml;charset=utf-8;" }));
    a.download = "haritacad_tum_cizim_v85.kml";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Tüm çizim KML indirildi (${marks.length} placemark).`);
  });

  document.getElementById("btnExportLayersCsv")?.addEventListener("click", () => {
    const names = Object.keys(state.layers).sort();
    const rows = [["Katman", "Renk", "Görünürlük", "Kilit"]];
    for (const n of names) {
      const l = state.layers[n] || {};
      rows.push([n, l.color || "#e2e8f0", l.visible === false ? "Gizli" : "Açık", l.locked ? "Kilitli" : "Serbest"]);
    }
    const csv = "\uFEFF" + rows.map((r) => r.join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    a.download = "haritacad_katmanlar_v86.csv";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Katman listesi CSV indirildi (${names.length} katman).`);
  });

  document.getElementById("btnExportLayersJson")?.addEventListener("click", () => {
    const colors = {}, visibility = {}, locked = {};
    for (const [k, l] of Object.entries(state.layers)) {
      colors[k] = (l && l.color) || "#e2e8f0";
      visibility[k] = !(l && l.visible === false);
      locked[k] = Boolean(l && l.locked);
    }
    const payload = {
      format: "haritacad-layer-preset",
      version: "87.0.0",
      saved_at: new Date().toISOString(),
      layers: { colors, visibility, locked },
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8;" }));
    a.download = "haritacad_katman_sablonu_v87.json";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Katman şablonu JSON indirildi (${Object.keys(colors).length} katman).`);
  });

  const layerPresetFile = document.getElementById("layerPresetFile");
  document.getElementById("btnImportLayersJson")?.addEventListener("click", () => layerPresetFile?.click());
  layerPresetFile?.addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const lay = data && typeof data.layers === "object" ? data.layers : data;
      const colors = lay.colors || {};
      const vis = lay.visibility || {};
      const locked = lay.locked || {};
      const keys = new Set([...Object.keys(colors), ...Object.keys(vis), ...Object.keys(locked)]);
      if (!keys.size) throw new Error("Geçerli katman tanımı bulunamadı.");
      recordUndo();
      let updated = 0;
      keys.forEach((k) => {
        ensureLayer(k, colors[k] || "#e2e8f0");
        if (k in colors) state.layers[k].color = String(colors[k]);
        if (k in vis) state.layers[k].visible = Boolean(vis[k]);
        if (k in locked) state.layers[k].locked = Boolean(locked[k]);
        updated += 1;
      });
      refreshLayers(); render();
      setStatus(`Katman şablonu uygulandı (${updated} katman) — Ctrl+Z ile geri alınabilir.`);
    } catch (err) {
      setStatus(`Katman şablonu hatası: ${err.message}`);
    }
  });

  document.getElementById("btnExportLayersHtml")?.addEventListener("click", () => {
    const names = Object.keys(state.layers).sort();
    const rows = names.map((n) => {
      const l = state.layers[n] || {};
      const col = l.color || "#e2e8f0";
      const vis = l.visible === false ? "Gizli" : "Açık";
      const lk = l.locked ? "Kilitli" : "Serbest";
      return `<tr><td>${n}</td><td><span class="sw" style="background:${col};"></span>${col}</td><td>${vis}</td><td>${lk}</td></tr>`;
    }).join("");
    const html = `<!DOCTYPE html><html lang="tr"><head><meta charset="UTF-8"/><title>HaritaCAD v89.0.0 — Katman Lejantı</title><style>body{font-family:Segoe UI,system-ui,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0}header{background:#0f172a;color:#fff;padding:18px 22px;border-radius:12px;margin-bottom:18px}header h1{margin:0 0 6px;color:#34d399;font-size:20px}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #cbd5e1;font-size:13px}th,td{padding:8px 12px;border-bottom:1px solid #e2e8f0;text-align:left}th{background:#1e293b;color:#f8fafc}.sw{display:inline-block;width:14px;height:14px;border:1px solid #334155;border-radius:3px;vertical-align:middle;margin-right:8px}</style></head><body><header><h1>HaritaCAD Online Stüdyo — Katman Lejantı</h1><p>v89.0.0 · Toplam: ${names.length} katman</p></header><table><thead><tr><th>Katman Adı</th><th>Renk</th><th>Görünürlük</th><th>Kilit</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8;" }));
    a.download = "haritacad_katman_lejanti_v89.html";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Katman lejantı HTML indirildi (${names.length} katman).`);
  });

  document.getElementById("btnCopyLayersTxt")?.addEventListener("click", async () => {
    const names = Object.keys(state.layers).sort();
    const lines = [
      `HaritaCAD Online Stüdyo v90.0.0 — Katman Özeti (${names.length} katman)`,
      "Katman\tRenk\tGörünürlük\tKilit",
      ...names.map((n) => {
        const l = state.layers[n] || {};
        const col = l.color || "#e2e8f0";
        const vis = l.visible === false ? "Gizli" : "Açık";
        const lk = l.locked ? "Kilitli" : "Serbest";
        return `${n}\t${col}\t${vis}\t${lk}`;
      }),
    ];
    const txt = lines.join("\n");
    try {
      await navigator.clipboard.writeText(txt);
      setStatus(`Katman özeti panoya kopyalandı (${names.length} katman).`);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      setStatus(`Katman özeti kopyalandı (${names.length} katman).`);
    }
  });

  document.getElementById("btnExportStatsCsv")?.addEventListener("click", () => {
    updateStudioStats();
    const out = document.getElementById("studioStatsOut");
    const s = out?.dataset.summary ? JSON.parse(out.dataset.summary) : { total: 0, layers: 0, pts: 0, totalArea: 0, totalLen: 0 };
    const rows = [
      ["Metrik", "Değer"],
      ["Toplam Nesne", s.total],
      ["Katman Sayısı", s.layers],
      ["Nokta Sayısı", s.pts],
      ["Kapalı Parsel Alanı (m²)", s.totalArea],
      ["Kapalı Parsel Alanı (da)", (s.totalArea / 1000).toFixed(4)],
      ["Toplam Çizgi Uzunluğu (m)", s.totalLen],
    ];
    const csv = "\uFEFF" + rows.map((r) => r.join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    a.download = "haritacad_cizim_istatistik_v72.csv";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus("Çizim istatistik raporu (CSV) indirildi.");
  });

  /* ---------------- Sample Project ---------------- */
  function loadSampleProject() {
    state.entities = [
      { type: "polyline", closed: true, layer: "PARSEL", points: [[0, 0], [45, 0], [48, 30], [5, 34]] },
      { type: "point", name: "K1", points: [[0, 0]], z: 112.40, layer: "NOKTA" },
      { type: "point", name: "K2", points: [[45, 0]], z: 113.10, layer: "NOKTA" },
      { type: "point", name: "K3", points: [[48, 30]], z: 115.65, layer: "NOKTA" },
      { type: "point", name: "K4", points: [[5, 34]], z: 114.80, layer: "NOKTA" },
      { type: "text", name: "", text: "102 / 5\n1 482.5 m²", points: [[24, 17]], height: 2.2, align: "center", bg_mask: true, box_frame: true, layer: "YAZI" },
    ];
    state.selectedIndex = 0;
    refreshLayers(); refreshProps(); fitAll();
    document.getElementById("btnCalcParcel").click();
    setStatus("Örnek parsel yüklendi — İfraz, EK-2 PDF veya DXF indirmeyi deneyebilirsiniz.");
  }

  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();
  initQuickCalc();
  loadSampleProject();
  updateStudioStats();
  setInterval(updateStudioStats, 1200);
})();
