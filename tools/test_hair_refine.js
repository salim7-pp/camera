// اختبار صحة الخوارزمية على بيانات اصطناعية: node tools/test_hair_refine.js
const HR = require('../app/src/main/assets/hair_refine.js');
function run(w, h, opts, label) {
  const n = w * h, rgba = new Uint8ClampedArray(n * 4), gt = new Float32Array(n), coarse = new Float32Array(n);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cx = w / 2, cy = h / 2, R = h * 0.3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, d = Math.hypot(x - cx, y - cy);
    // شخص: قرص + "خيوط شعر" رفيعة نحو الخارج
    const ang = Math.atan2(y - cy, x - cx);
    const strand = d > R && d < R * 1.25 && (Math.sin(ang * 90) > 0.8) ? 1 : 0;
    const inside = d <= R ? 1 : strand;
    gt[i] = inside;
    const fg = [60, 40, 30], bg = [200 + rnd() * 20, 210, 190];
    const c = inside ? fg : bg;
    rgba[i * 4] = c[0]; rgba[i * 4 + 1] = c[1]; rgba[i * 4 + 2] = c[2]; rgba[i * 4 + 3] = 255;
    // قناع خشن مشوّش: قرص ناعم بلا خيوط
    coarse[i] = 1 / (1 + Math.exp((d - R * 1.08) / (R * 0.08))) + (rnd() - 0.5) * 0.05;
  }
  const mask = Float32Array.from(coarse, v => Math.min(1, Math.max(0, v)));
  const before = mask.reduce((s, v, i) => s + Math.abs(v - gt[i]), 0) / n;
  const t0 = process.hrtime.bigint();
  HR.process(rgba, mask, w, h, opts);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  let after = 0, bad = 0;
  for (let i = 0; i < n; i++) { const a = rgba[i * 4 + 3] / 255; after += Math.abs(a - gt[i]); if (!isFinite(a)) bad++; }
  after /= n;
  console.log(`${label} ${w}x${h}: خطأ قبل=${before.toFixed(4)} بعد=${after.toFixed(4)} | ${ms.toFixed(1)}ms | قيم غير صالحة=${bad}`);
  if (bad || after >= before) { console.error('فشل الاختبار'); process.exitCode = 1; }
}
run(480, 360, { radius: 6, eps: 0.0012, band: 9, temporal: 0.65, resetTemporal: true }, 'معاينة   ');
run(320, 240, { radius: 4, eps: 0.0012, band: 7 }, 'سريع     ');
run(1280, 960, { radius: 14, eps: 0.0006, band: 18, decontam: true, decontamRadius: 8 }, 'نهائي HQ ');
// الإعدادات الجديدة: تنظيف حواف 60% + منطقة شعر
run(1280, 960, { radius: 12, eps: 0.0003, lo: 0.412, hi: 0.708, loHair: 0.25, hiHair: 0.82, band: 18, decontam: true, decontamRadius: 9, soft: new Float32Array(1280 * 960).fill(0) }, 'HQ تنظيف ');
