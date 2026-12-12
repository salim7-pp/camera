// يتحقق أن المعالجة بالشرائح (دقة الحساس الكاملة) تعطي نفس نتيجة المعالجة الكاملة بلا خطوط التحام:
//   node tools/test_strips.js
const HR = require('../app/src/main/assets/hair_refine.js');
const W = 640, H = 900, n = W * H;
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function makeScene() {
  const rgba = new Uint8ClampedArray(n * 4), mask = new Float32Array(n), hair = new Float32Array(n);
  const cx = W / 2, cy = H / 2, R = H * 0.28;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, d = Math.hypot(x - cx, y - cy), ang = Math.atan2(y - cy, x - cx);
    const strand = d > R && d < R * 1.3 && Math.sin(ang * 70) > 0.85;
    const inside = d <= R || strand;
    const c = inside ? [60 + 20 * Math.sin(x / 9), 40, 30] : [200 + rnd() * 25, 210, 190];
    rgba[i * 4] = c[0]; rgba[i * 4 + 1] = c[1]; rgba[i * 4 + 2] = c[2]; rgba[i * 4 + 3] = 255;
    mask[i] = Math.min(1, Math.max(0, 1 / (1 + Math.exp((d - R * 1.08) / (R * 0.08))) + (rnd() - 0.5) * 0.05));
    hair[i] = d > R * 0.9 && d < R * 1.35 ? 0.9 : 0;
  }
  return { rgba, mask, hair };
}

function opts(hasSoft, soft) {
  return { guided: true, radius: 12, eps: 0.0003, lo: 0.41, hi: 0.71, loHair: 0.25, hiHair: 0.82, band: 18,
           decontam: true, decontamRadius: 11, choke: 2, temporal: 0, resetTemporal: true,
           soft: hasSoft ? soft : null, hasSoft, extraMargin: 3 };
}

let fail = false;
for (const hasSoft of [false, true]) {
  const sc = makeScene();
  // المرجع: معالجة الصورة كاملة دفعة واحدة
  const full = Uint8ClampedArray.from(sc.rgba);
  HR.process(full, sc.mask, W, H, opts(hasSoft, sc.hair));

  // الشرائح
  const o = opts(hasSoft, null);
  const plan = HR.planStrips(W, H, o, W * 260);   // شرائح صغيرة عمداً لإظهار أي التحام
  const out = new Uint8ClampedArray(n * 4);
  for (const { y0, y1, s } of plan.strips) {
    const sl = new Uint8ClampedArray(W * plan.SH * 4);
    sl.set(sc.rgba.subarray(s * W * 4, (s + plan.SH) * W * 4));
    const m = new Float32Array(W * plan.SH); m.set(sc.mask.subarray(s * W, (s + plan.SH) * W));
    let hs = null; if (hasSoft) { hs = new Float32Array(W * plan.SH); hs.set(sc.hair.subarray(s * W, (s + plan.SH) * W)); }
    HR.process(sl, m, W, plan.SH, Object.assign({}, o, { soft: hs }));
    out.set(sl.subarray((y0 - s) * W * 4, (y1 - s) * W * 4), y0 * W * 4);
  }
  let maxA = 0, maxC = 0, bad = 0;
  for (let i = 0; i < n; i++) {
    maxA = Math.max(maxA, Math.abs(out[i * 4 + 3] - full[i * 4 + 3]));
    if (full[i * 4 + 3] > 0) for (let c = 0; c < 3; c++) maxC = Math.max(maxC, Math.abs(out[i * 4 + c] - full[i * 4 + c]));
    if (out[i * 4 + 3] !== full[i * 4 + 3]) bad++;
  }
  console.log(`soft=${hasSoft} | شرائح=${plan.strips.length} SH=${plan.SH} M=${plan.M} | أقصى فرق ألفا=${maxA} لون=${maxC} | بكسلات مختلفة=${bad}`);
  if (maxA > 1 || maxC > 1) { console.error('فشل: التحام ظاهر بين الشرائح'); fail = true; }
}

// resizeMaskRegion يطابق صفوف resizeMask
{
  const sw = 37, sh = 29, src = Float32Array.from({ length: sw * sh }, () => rnd());
  const dw = 211, dh = 173, ref = new Float32Array(dw * dh);
  HR.resizeMask(src, sw, sh, ref, dw, dh, false);
  const ys = 40, rh = 55, part = new Float32Array(dw * rh);
  HR.resizeMaskRegion(src, sw, sh, part, dw, dh, ys, rh, false);
  let d = 0; for (let j = 0; j < rh; j++) for (let x = 0; x < dw; x++) d = Math.max(d, Math.abs(part[j * dw + x] - ref[(ys + j) * dw + x]));
  console.log(`resizeMaskRegion أقصى فرق=${d}`);
  if (d > 1e-6) { console.error('فشل resizeMaskRegion'); fail = true; }
}
// تغطية كل الصفوف بلا ثقوب
{
  const o = opts(true, null), plan = HR.planStrips(3072, 4096, o, 2.4e6);
  let next = 0, ok = true;
  for (const t of plan.strips) { if (t.y0 !== next) ok = false; next = t.y1; if (t.s < 0 || t.s + plan.SH > 4096) ok = false; if (t.y0 - t.s < Math.min(plan.M, t.y0) ) ok = false; }
  if (next !== 4096) ok = false;
  console.log(`تغطية 3072×4096: شرائح=${plan.strips.length} SH=${plan.SH} M=${plan.M} ${ok ? 'سليمة' : 'معطوبة'}`);
  if (!ok) fail = true;
}
process.exitCode = fail ? 1 : 0;
