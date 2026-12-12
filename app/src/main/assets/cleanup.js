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
    // 2) إغلاق الشقوق ثم ملء الثقوب المحاطة بالشخص
    const r = Math.max(2, Math.round(w * 0.018));
    const closed = morph(morph(keep, w, h, r, true), w, h, r, false);
    for (let i = 0; i < n; i++) if (keep[i]) closed[i] = 1;
    const bg = regions(closed, w, h, 0);
    const fill = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const c = bg.label[i] ? bg.list[bg.label[i] - 1] : null;
      if ((closed[i] && !keep[i]) || (c && !c.open && c.size < n * 0.04)) fill[i] = 1;
    }
    const wide = morph(fill, w, h, 2, true);
    for (let i = 0; i < n; i++) if (fill[i] || (wide[i] && (keep[i] || closed[i]))) rgba[i * 4 + 3] = 255;
  }
  const api = { clean };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MaskCleanup = api;
})(typeof window !== 'undefined' ? window : globalThis);
