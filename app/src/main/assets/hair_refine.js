/* GENIUS AI PHOTO STUDIO — Hair Refine Engine v1.4 (Offline, بدون أي مكتبة خارجية)
 * يأخذ قناع العزل الخشن من MediaPipe ويحسّنه عند حواف الشعر عبر:
 *  1) تقوية تباين القناع
 *  2) Guided Filter (فلتر موجَّه بالصورة) ليتبع خيوط الشعر الحقيقية
 *  3) تثبيت داخل/خارج الشخص لمنع التسرّب
 *  4) تنعيم زمني للمعاينة الحية
 *  5) إزالة لون الخلفية القديمة من حواف الشعر (Decontamination)
 */
(function (root) {
  'use strict';

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function smoothstep(lo, hi, x) {
    if (hi <= lo) return x >= hi ? 1 : 0;
    const t = clamp01((x - lo) / (hi - lo));
    return t * t * (3 - 2 * t);
  }

  // Mean filter (separable running sum), edge-normalised.
  function box(src, dst, w, h, r, tmp) {
    if (r < 1) { dst.set(src); return; }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      const init = Math.min(r, w - 1);
      for (let x = 0; x <= init; x++) sum += src[row + x];
      for (let x = 0; x < w; x++) {
        if (x > 0) {
          const hi = x + r, lo = x - r - 1;
          if (hi < w) sum += src[row + hi];
          if (lo >= 0) sum -= src[row + lo];
        }
        const a = x - r < 0 ? 0 : x - r, b = x + r > w - 1 ? w - 1 : x + r;
        tmp[row + x] = sum / (b - a + 1);
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      const init = Math.min(r, h - 1);
      for (let y = 0; y <= init; y++) sum += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        if (y > 0) {
          const hi = y + r, lo = y - r - 1;
          if (hi < h) sum += tmp[hi * w + x];
          if (lo >= 0) sum -= tmp[lo * w + x];
        }
        const a = y - r < 0 ? 0 : y - r, b = y + r > h - 1 ? h - 1 : y + r;
        dst[y * w + x] = sum / (b - a + 1);
      }
    }
  }

  const cache = { n: 0, b: null };
  function buffers(n) {
    if (cache.n !== n) {
      const mk = () => new Float32Array(n);
      cache.n = n;
      cache.b = { I: mk(), p: mk(), m: mk(), t: mk(), u: mk(), mI: mk(), mP: mk(), cI: mk(), cIp: mk(), a: mk(), b: mk(), q: mk(), prev: null };
    }
    return cache.b;
  }

  // يستخرج قيمة القناع 0..1 من بيانات RGBA الخاصة بـ segmentationMask.
  // MediaPipe قد يضع القيمة في ألفا أو في القناة الحمراء، لذلك نكتشف ذلك تلقائياً.
  function extractMask(rgba, out) {
    const n = out.length;
    let minA = 255;
    for (let i = 0; i < n; i++) { const a = rgba[i * 4 + 3]; if (a < minA) minA = a; }
    const useAlpha = minA < 250;
    const off = useAlpha ? 3 : 0;
    for (let i = 0; i < n; i++) out[i] = rgba[i * 4 + off] / 255;
  }

  /**
   * rgba: Uint8ClampedArray (w*h*4) إطار الكاميرا — يُعدَّل في مكانه (الألفا + إزالة التلوّن)
   * mask: Float32Array (w*h) قناع MediaPipe 0..1
   * o: {guided, radius, eps, lo, hi, band, decontam, temporal, resetTemporal}
   */
  function process(rgba, mask, w, h, o) {
    const n = w * h;
    const B = buffers(n);
    const I = B.I, p = B.p, q = B.q;
    o = o || {};
    const lo = o.lo == null ? 0.22 : o.lo;
    const hi = o.hi == null ? 0.82 : o.hi;

    // 1) تقوية تباين القناع الأولي
    for (let i = 0; i < n; i++) p[i] = smoothstep(0.18, 0.82, mask[i]);

    if (o.guided === false) {
      for (let i = 0; i < n; i++) q[i] = p[i];
    } else {
      // دليل الإضاءة
      for (let i = 0; i < n; i++) {
        const k = i * 4;
        I[i] = (0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2]) / 255;
      }
      const r = Math.max(1, Math.round(o.radius || 6));
      const eps = o.eps || 0.0012;
      const t = B.t, u = B.u;
      for (let i = 0; i < n; i++) { u[i] = I[i] * I[i]; }
      box(I, B.mI, w, h, r, t);
      box(p, B.mP, w, h, r, t);
      box(u, B.cI, w, h, r, t);
      for (let i = 0; i < n; i++) u[i] = I[i] * p[i];
      box(u, B.cIp, w, h, r, t);
      for (let i = 0; i < n; i++) {
        const varI = B.cI[i] - B.mI[i] * B.mI[i];
        const cov = B.cIp[i] - B.mI[i] * B.mP[i];
        const a = cov / (varI + eps);
        B.a[i] = a;
        B.b[i] = B.mP[i] - a * B.mI[i];
      }
      box(B.a, u, w, h, r, t); B.a.set(u);
      box(B.b, u, w, h, r, t); B.b.set(u);
      for (let i = 0; i < n; i++) q[i] = B.a[i] * I[i] + B.b[i];
    }

    // 3) تثبيت الداخل والخارج حتى لا يتسرّب الفلتر بعيداً عن الشخص
    // منطقة الشعر (اختياري): هناك نسمح بحافة أنعم، وخارجها نقطع الحافة بحدّة
    let soft = null;
    if (o.soft) { soft = new Float32Array(n); box(o.soft, soft, w, h, Math.max(2, Math.round(w * 0.008)), B.t); }
    const loH = o.loHair == null ? lo : o.loHair, hiH = o.hiHair == null ? hi : o.hiHair;
    const bandR = Math.max(2, Math.round(o.band || 9));
    for (let i = 0; i < n; i++) B.m[i] = mask[i];
    box(B.m, B.u, w, h, bandR, B.t);
    const wide = B.u;
    for (let i = 0; i < n; i++) {
      let al;
      if (wide[i] < 0.01) al = 0;
      else if (wide[i] > 0.985) al = 1;
      else if (soft && soft[i] > 0.08) al = smoothstep(loH, hiH, q[i]);
      else al = smoothstep(lo, hi, q[i]);
      q[i] = al;
    }

    // 3b) تضييق الحافة خارج الشعر لإزالة الهالة الفاتحة (للصورة النهائية)
    if (o.choke) {
      const m2 = B.u;
      box(q, m2, w, h, Math.max(1, Math.round(o.choke)), B.t);
      for (let i = 0; i < n; i++) {
        if (soft && soft[i] > 0.08) continue;
        if (q[i] > 0 && q[i] < 1) q[i] = q[i] * smoothstep(0.35, 0.8, m2[i]);
      }
    }

    // 4) تنعيم زمني (معاينة فقط)
    if (o.temporal && !o.resetTemporal && B.prev && B.prev.length === n) {
      const pr = B.prev, k = o.temporal;
      for (let i = 0; i < n; i++) {
        const d = q[i] - pr[i];
        const kk = (d > 0.4 || d < -0.4) ? 1 : k;
        q[i] = pr[i] + d * kk;
      }
    }
    if (o.temporal) { if (!B.prev || B.prev.length !== n) B.prev = new Float32Array(n); B.prev.set(q); }
    else B.prev = null;

    // 5) إزالة تلوّن حواف الشعر (للصورة النهائية)
    if (o.decontam) {
      const dr = Math.max(2, Math.round(o.decontamRadius || 5));
      const R = new Float32Array(n), G = new Float32Array(n), Bl = new Float32Array(n), H = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const hard = q[i] > 0.92 ? 1 : 0, k = i * 4;
        H[i] = hard; R[i] = rgba[k] * hard; G[i] = rgba[k + 1] * hard; Bl[i] = rgba[k + 2] * hard;
      }
      const o1 = new Float32Array(n), o2 = new Float32Array(n), o3 = new Float32Array(n), o4 = new Float32Array(n);
      box(R, o1, w, h, dr, B.t); box(G, o2, w, h, dr, B.t); box(Bl, o3, w, h, dr, B.t); box(H, o4, w, h, dr, B.t);
      for (let i = 0; i < n; i++) {
        const al = q[i];
        if (al > 0.02 && al < 0.98 && o4[i] > 0.004) {
          const k = i * 4, kk = Math.min(0.97, (1 - al) * 1.4 + 0.35), inv = 1 / o4[i];
          rgba[k] = rgba[k] * (1 - kk) + o1[i] * inv * kk;
          rgba[k + 1] = rgba[k + 1] * (1 - kk) + o2[i] * inv * kk;
          rgba[k + 2] = rgba[k + 2] * (1 - kk) + o3[i] * inv * kk;
        }
      }
    }

    for (let i = 0; i < n; i++) rgba[i * 4 + 3] = (q[i] * 255 + 0.5) | 0;
  }


  // يدمج قناع نموذج الشعر المتخصص مع قناع الشخص، ويقبل الشعر فقط بالقرب من الشخص.
  function fuse(person, hair, w, h) {
    const n = w * h, B = buffers(n);
    B.m.set(person);
    box(B.m, B.u, w, h, Math.max(3, Math.round(w * 0.03)), B.t);
    for (let i = 0; i < n; i++) {
      if (B.u[i] > 0.12) { const v = hair[i]; if (v > person[i]) person[i] = v; }
    }
  }

  // تحويل قناع بأبعاد مختلفة (تكبير ثنائي الخطي). invert: 1 - القيمة (للخلفية ← الشخص)
  function resizeMask(src, sw, sh, dst, dw, dh, invert) {
    for (let y = 0; y < dh; y++) {
      const fy = (y + 0.5) * sh / dh - 0.5, y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy))), y1 = Math.min(sh - 1, y0 + 1), ty = Math.max(0, fy - y0);
      for (let x = 0; x < dw; x++) {
        const fx = (x + 0.5) * sw / dw - 0.5, x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx))), x1 = Math.min(sw - 1, x0 + 1), tx = Math.max(0, fx - x0);
        const a = src[y0 * sw + x0], b = src[y0 * sw + x1], c = src[y1 * sw + x0], d = src[y1 * sw + x1];
        const v = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
        dst[y * dw + x] = invert ? 1 - v : v;
      }
    }
  }

  // نفس resizeMask لكن لشريط أفقي فقط من الهدف: الصفوف [ys, ys+rh) من لوحة dw×dh.
  // يسمح بتكبير القناع الخشن إلى دقة الحساس الكاملة شريحةً شريحة دون تخصيص مصفوفة ضخمة.
  function resizeMaskRegion(src, sw, sh, dst, dw, dh, ys, rh, invert) {
    const xa = new Int32Array(dw), xb = new Int32Array(dw), xt = new Float32Array(dw);
    for (let x = 0; x < dw; x++) {
      const fx = (x + 0.5) * sw / dw - 0.5, x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
      xa[x] = x0; xb[x] = Math.min(sw - 1, x0 + 1); xt[x] = Math.max(0, fx - x0);
    }
    for (let j = 0; j < rh; j++) {
      const fy = (ys + j + 0.5) * sh / dh - 0.5, y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy))), y1 = Math.min(sh - 1, y0 + 1), ty = Math.max(0, fy - y0);
      const r0 = y0 * sw, r1 = y1 * sw, o = j * dw;
      for (let x = 0; x < dw; x++) {
        const tx = xt[x], a = src[r0 + xa[x]], b = src[r0 + xb[x]], c = src[r1 + xa[x]], d = src[r1 + xb[x]];
        const v = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
        dst[o + x] = invert ? 1 - v : v;
      }
    }
  }

  // أكبر مسافة يعتمد عليها ناتج بكسل واحد في process (بالبكسل): الفلتر الموجَّه (2×نصف القطر) أو الحزام أو منطقة الشعر،
  // ثم choke ثم إزالة التلوّن ثم أي شحذ لاحق (o.extraMargin).
  function stripMargin(o, w) {
    const r = Math.max(1, Math.round(o.radius || 6)), band = Math.max(2, Math.round(o.band || 9));
    const soft = o.hasSoft ? Math.max(2, Math.round(w * 0.008)) : 0;
    const ch = o.choke ? Math.max(1, Math.round(o.choke)) : 0;
    const dr = o.decontam ? Math.max(2, Math.round(o.decontamRadius || 5)) : 0;
    return Math.max(2 * r, band, soft) + ch + dr + Math.round(o.extraMargin || 0) + 8;
  }

  // يقسّم صورة FW×FH إلى شرائح أفقية متداخلة. كل الشرائح بالارتفاع نفسه SH (فلا يُعاد تخصيص مصفوفات process)،
  // ونُكتب فقط الصفوف [y0,y1) من كل شريحة؛ s هو صف بداية نافذة المعالجة.
  function planStrips(FW, FH, o, maxPixels) {
    const M = stripMargin(o, FW);
    const SH = Math.max(Math.floor((maxPixels || 2.4e6) / FW), 2 * M + 128);
    if (SH >= FH) return { M: 0, SH: FH, strips: [{ y0: 0, y1: FH, s: 0 }] };
    const core = SH - 2 * M, strips = [];
    for (let y0 = 0; y0 < FH; y0 += core) {
      strips.push({ y0, y1: Math.min(FH, y0 + core), s: Math.min(Math.max(0, y0 - M), FH - SH) });
    }
    return { M, SH, strips };
  }

  const api = { process, extractMask, smoothstep, fuse, resizeMask, resizeMaskRegion, stripMargin, planStrips };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HairRefine = api;
})(typeof window !== 'undefined' ? window : globalThis);
