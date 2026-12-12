/* تنظيف قناع العزل: حذف البقع المنفصلة وملء الثقوب والنتوءات الناقصة داخل الشخص */
(function (root) {
  'use strict';
  // توسيع (grow=true) أو تقليص مربع بنصف قطر r باستخدام مجاميع تراكمية
  function morph(src, w, h, r, grow) {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    const pass = (s, d, len, lines, step, stride) => {
      const acc = new Int32Array(len + 1);
      for (let l = 0; l < lines; l++) {
        const base = l * stride;
        for (let i = 0; i < len; i++) acc[i + 1] = acc[i] + s[base + i * step];
        for (let i = 0; i < len; i++) {
          const a = Math.max(0, i - r), b = Math.min(len, i + r + 1), sum = acc[b] - acc[a];
          d[base + i * step] = grow ? (sum > 0 ? 1 : 0) : (sum === b - a ? 1 : 0);
        }
      }
    };
    pass(src, tmp, w, h, 1, w);
    pass(tmp, out, h, w, w, 1);
    return out;
  }
  // المناطق المتصلة للبكسلات التي قيمتها val
  function regions(bin, w, h, val) {
    const n = w * h, label = new Int32Array(n), stack = new Int32Array(n), list = [];
    for (let s = 0; s < n; s++) {
      if (label[s] || bin[s] !== val) continue;
      const id = list.length + 1, info = { size: 0, open: false };
      let top = 0; stack[top++] = s; label[s] = id;
      const push = j => { if (!label[j] && bin[j] === val) { label[j] = id; stack[top++] = j; } };
      while (top) {
        const i = stack[--top], x = i % w, y = (i / w) | 0;
        info.size++;
        if (x === 0 || x === w - 1 || y === 0) info.open = true; // الحافة السفلية لا تُعد: الجسم مقطوع منها
        if (x > 0) push(i - 1);
        if (x < w - 1) push(i + 1);
        if (y > 0) push(i - w);
        if (y < h - 1) push(i + w);
      }
      list.push(info);
    }
    return { label, list };
  }
  // rgba: قناة الألفا تُعدَّل في مكانها
  function clean(rgba, w, h) {
    const n = w * h, bin = new Uint8Array(n);
    for (let i = 0; i < n; i++) bin[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0;
    // 1) إبقاء الأشخاص (المناطق الكبيرة) وحذف الشوائب المنفصلة
    const fg = regions(bin, w, h, 1);
    let max = 0; for (const c of fg.list) max = Math.max(max, c.size);
    if (!max) return;
    const keep = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (fg.label[i] && fg.list[fg.label[i] - 1].size >= max * 0.08) keep[i] = 1;
    const near = morph(keep, w, h, Math.max(2, Math.round(w * 0.006)), true); // الحواف الناعمة
    for (let i = 0; i < n; i++) if (!near[i]) rgba[i * 4 + 3] = 0;
    // 2) ملء الثقوب المغلقة تماماً فقط (دون توسيع الحواف)، ما لم يكن لونها لون الخلفية
    const bin2 = new Uint8Array(n);
    for (let i = 0; i < n; i++) bin2[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0;
    const bg = regions(bin2, w, h, 0);
    const mean = bg.list.map(() => [0, 0, 0]), all = [0, 0, 0]; let outside = 0;
    for (let i = 0; i < n; i++) {
      if (!bg.label[i]) continue;
      const id = bg.label[i] - 1;
      for (let c = 0; c < 3; c++) mean[id][c] += rgba[i * 4 + c];
      if (bg.list[id].open) { outside++; for (let c = 0; c < 3; c++) all[c] += rgba[i * 4 + c]; }
    }
    const fillable = bg.list.map((c, id) => !c.open && c.size < n * 0.04 &&
      (!outside || Math.hypot(...[0, 1, 2].map(k => mean[id][k] / c.size - all[k] / outside)) > 40));
    for (let i = 0; i < n; i++) if (bg.label[i] && fillable[bg.label[i] - 1]) rgba[i * 4 + 3] = 255;
    defringe(rgba, w, h);
  }
  // إزالة بقايا الخلفية الملتصقة بالحواف: بكسلات قريبة من الحافة ولونها كلون الخلفية المجاورة
  function defringe(rgba, w, h) {
    const r = Math.max(3, Math.round(w * 0.014)), W1 = w + 1;
    const sum = [0, 1, 2, 3].map(() => new Float64Array(W1 * (h + 1)));
    for (let y = 0; y < h; y++) {
      const row = [0, 0, 0, 0];
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4;
        if (rgba[k + 3] < 13) { row[0] += rgba[k]; row[1] += rgba[k + 1]; row[2] += rgba[k + 2]; row[3]++; }
        for (let c = 0; c < 4; c++) sum[c][(y + 1) * W1 + x + 1] = sum[c][y * W1 + x + 1] + row[c];
      }
    }
    const kill = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      if (rgba[k + 3] < 13) continue;
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      const q = c => sum[c][y1 * W1 + x1] - sum[c][y0 * W1 + x1] - sum[c][y1 * W1 + x0] + sum[c][y0 * W1 + x0];
      const cnt = q(3);
      if (cnt < r) continue;
      if (Math.hypot(rgba[k] - q(0) / cnt, rgba[k + 1] - q(1) / cnt, rgba[k + 2] - q(2) / cnt) < 38) kill.push(k);
    }
    for (const k of kill) rgba[k + 3] = 0;
  }
  // الممحاة الذكية: تبدأ من نقطة اللمس وتمتد على اللون المشابه وتتوقف عند الحواف
  function smartErase(rgba, w, h, sx, sy, tol) {
    sx = Math.round(sx); sy = Math.round(sy);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h || rgba[(sy * w + sx) * 4 + 3] < 16) return 0;
    const n = w * h, Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2], l = 0.299 * r + 0.587 * g + 0.114 * b;
      Y[i] = l; U[i] = b - l; V[i] = r - l;
    }
    // تنعيم خفيف حتى لا يوقف نسيج القماش الانتشار
    for (const P of [Y, U, V]) {
      const s = P.slice();
      for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
        let sum = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) sum += s[(y + dy) * w + x + dx];
        P[y * w + x] = sum / 25;
      }
    }
    // اللون أهم من الإضاءة
    const dist = (i, y, u, v) => Math.hypot((Y[i] - y) * 0.45, (U[i] - u) * 1.6, (V[i] - v) * 1.6);
    const s = sy * w + sx, seen = new Uint8Array(n), stack = [s], out = [];
    const sY = Y[s], sU = U[s], sV = V[s];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % w; out.push(i);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || seen[j] || rgba[j * 4 + 3] < 16) continue;
        if (dist(j, sY, sU, sV) > tol || dist(j, Y[i], U[i], V[i]) > tol * 0.35) continue;
        seen[j] = 1; stack.push(j);
      }
    }
    for (const i of out) rgba[i * 4 + 3] = 0;
    // إزالة خيط الحافة المتبقي (بكسلان)
    for (const i of out) {
      const x = i % w, y = (i / w) | 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const a = x + dx, b = y + dy;
        if (a < 0 || b < 0 || a >= w || b >= h) continue;
        const j = b * w + a;
        if (!seen[j] && dist(j, sY, sU, sV) < tol * 1.5) rgba[j * 4 + 3] = 0;
      }
    }
    return out.length;
  }
  const api = { clean, smartErase };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MaskCleanup = api;
})(typeof window !== 'undefined' ? window : globalThis);
