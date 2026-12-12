// يشغّل renderStill الحقيقية (مقتطعة من index.html) على Canvas مُحاكى:  node tools/test_render_still.js
// 1) الشرائح المتعددة == شريحة واحدة (هندسة المصدر/القناع/putImageData)   2) المرآة للكاميرا الأمامية   3) أبعاد الإخراج
const fs = require('fs'), path = require('path'), vm = require('vm');
const HairRefine = require('../app/src/main/assets/hair_refine.js');
const html = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/index.html'), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1];
const cut = (a, b) => { const i = script.indexOf(a), j = script.indexOf(b); if (i < 0 || j < 0 || j < i) throw new Error('marker ' + a); return script.slice(i, j); };
const code = cut('function boxBlur1(', 'function onFrame(') + cut('async function modnetMatte(', 'async function saveCanvas(');

// ---------- Canvas مُحاكى (قلب أفقي فقط، أخذ عينات الأقرب) ----------
class MockCanvas {
  constructor() { this._w = 300; this._h = 150; this.data = new Uint8ClampedArray(this._w * this._h * 4); this.ctx = new Ctx(this); }
  set width(v) { this._w = v; this.data = new Uint8ClampedArray(this._w * this._h * 4); }
  get width() { return this._w; }
  set height(v) { this._h = v; this.data = new Uint8ClampedArray(this._w * this._h * 4); }
  get height() { return this._h; }
  getContext() { return this.ctx; }
}
class Ctx {
  constructor(c) { this.c = c; this.st = []; this.reset(); }
  reset() { this.a = 1; this.e = 0; this.d = 1; this.f = 0; }
  save() { this.st.push([this.a, this.e, this.d, this.f]); }
  restore() { [this.a, this.e, this.d, this.f] = this.st.pop(); }
  setTransform() { this.reset(); }
  translate(x, y) { this.e += this.a * x; this.f += this.d * y; }
  scale(x, y) { this.a *= x; this.d *= y; }
  clearRect() { this.c.data.fill(0); }
  getImageData(x, y, w, h) { const o = new Uint8ClampedArray(w * h * 4), W = this.c._w; for (let j = 0; j < h; j++) o.set(this.c.data.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4); return { data: o, width: w, height: h }; }
  putImageData(img, dx, dy, ux = 0, uy = 0, uw = img.width, uh = img.height) {
    const W = this.c._w; for (let j = uy; j < uy + uh; j++) for (let i = ux; i < ux + uw; i++) { const s = (j * img.width + i) * 4, t = ((dy + j) * W + dx + i) * 4; for (let k = 0; k < 4; k++) this.c.data[t + k] = img.data[s + k]; }
  }
  drawImage(src, ...r) {
    let sx = 0, sy = 0, sw = src.width, sh = src.height, dx, dy, dw, dh;
    if (r.length === 4) [dx, dy, dw, dh] = r; else if (r.length === 8) [sx, sy, sw, sh, dx, dy, dw, dh] = r; else throw new Error('drawImage args');
    const D = this.c, W = D._w, H = D._h, X0 = this.a * dx + this.e, X1 = this.a * (dx + dw) + this.e;
    const xa = Math.max(0, Math.floor(Math.min(X0, X1))), xb = Math.min(W, Math.ceil(Math.max(X0, X1)));
    const Y0 = this.d * dy + this.f, Y1 = this.d * (dy + dh) + this.f, ya = Math.max(0, Math.floor(Math.min(Y0, Y1))), yb = Math.min(H, Math.ceil(Math.max(Y0, Y1)));
    for (let Y = ya; Y < yb; Y++) { const y = (Y + 0.5 - this.f) / this.d, v = (y - dy) / dh; if (v < 0 || v >= 1) continue; const py = Math.min(src.height - 1, Math.floor(sy + v * sh));
      for (let X = xa; X < xb; X++) { const x = (X + 0.5 - this.e) / this.a, u = (x - dx) / dw; if (u < 0 || u >= 1) continue; const px = Math.min(src.width - 1, Math.floor(sx + u * sw));
        const s = (py * src.width + px) * 4, t = (Y * W + X) * 4, sa = src.data[s + 3] / 255, da = D.data[t + 3] / 255, oa = sa + da * (1 - sa);
        if (oa > 0) for (let k = 0; k < 3; k++) D.data[t + k] = (src.data[s + k] * sa + D.data[t + k] * da * (1 - sa)) / oa; D.data[t + 3] = oa * 255; } }
  }
}

// ---------- مصدر اصطناعي: قرص أحمر خارج المركز على خلفية زرقاء مشوّشة ----------
function makeSource(W, H, cxFrac) {
  const b = new MockCanvas(); b.width = W; b.height = H; let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cx = W * cxFrac, cy = H * 0.5, R = H * 0.22;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, inside = Math.hypot(x - cx, y - cy) <= R;
    b.data[i] = inside ? 200 : 60 + rnd() * 20; b.data[i + 1] = inside ? 40 : 90; b.data[i + 2] = inside ? 40 : 160; b.data[i + 3] = 255; }
  return b;
}
const personMask = cv => { const m = new Float32Array(cv.width * cv.height); for (let i = 0; i < m.length; i++) m[i] = cv.data[i * 4] > 150 && cv.data[i * 4 + 1] < 100 ? 1 : 0; return m; };
const seg = invert => ({ segment(cv) { const p = personMask(cv); if (!invert) for (let i = 0; i < p.length; i++) p[i] = 1 - p[i]; return { confidenceMasks: [{ width: cv.width, height: cv.height, getAsFloat32Array: () => p, close() {} }] }; } });

async function run(facing, forceSingle) {
  const W = 1500, H = 2000, src = makeSource(W, H, 0.3);
  const planOrig = HairRefine.planStrips;
  if (forceSingle) HairRefine.planStrips = (FW, FH) => ({ M: 0, SH: FH, strips: [{ y0: 0, y1: FH, s: 0 }] });
  let strips = 0; const wrap = HairRefine.planStrips; HairRefine.planStrips = (...a) => { const p = wrap(...a); strips = p.strips.length; return p; };
  const ctx = vm.createContext({
    HairRefine, console, Float32Array, Uint8Array, Uint32Array, Math, Object, Number, Promise, setTimeout,
    document: { getElementById: id => ({ ratio: { value: '3:4' }, enhance: { value: '1' } }[id]), createElement: () => new MockCanvas() },
    hairModeEl: { value: 'pro' }, mattingEl: { value: 'off' }, modnetSess: null, statusEl: { textContent: '' },
    segMulti: seg(false), segHair: seg(true), cameraFacing: facing, subjectZoom: 1, subjectPosition: 0, subjectLight: 1,
    paintBackground: (c, w, h) => { const cv = c.c; for (let i = 0; i < w * h; i++) { cv.data[i * 4] = cv.data[i * 4 + 1] = cv.data[i * 4 + 2] = cv.data[i * 4 + 3] = 255; } },
    sleep: () => Promise.resolve(),
  });
  vm.runInContext('let segCanvas=null,segCtx=null,sceneCache={},AUTO_HAIR=0.60,AUTO_EDGE=0.30;', ctx);
  vm.runInContext(code, ctx);
  ctx.src = src; ctx.ReqLong = 4096;
  const out = await vm.runInContext('renderStill(src, ReqLong)', ctx);
  HairRefine.planStrips = planOrig;
  return { out, strips };
}
const centroidX = cv => { let sx = 0, n = 0; for (let y = 0; y < cv._h; y += 4) for (let x = 0; x < cv._w; x++) { const i = (y * cv._w + x) * 4; if (cv.data[i] > 150 && cv.data[i + 1] < 120) { sx += x; n++; } } return sx / n; };

(async () => {
  let fail = false; const bad = (m) => { console.error('فشل: ' + m); fail = true; };
  const multi = await run('environment', false), single = await run('environment', true), mirror = await run('user', false);
  const { out } = multi;
  console.log(`الإخراج ${out._w}×${out._h} | شرائح=${multi.strips} (مرجع=${single.strips})`);
  if (out._w !== 1500 || out._h !== 2000) bad('أبعاد الإخراج');
  if (multi.strips < 2) bad('لم تُستخدم شرائح متعددة');
  let maxd = 0, nd = 0; for (let i = 0; i < out.data.length; i++) { const d = Math.abs(out.data[i] - single.out.data[i]); if (d > maxd) maxd = d; if (d > 1) nd++; }
  console.log(`شرائح متعددة ↔ شريحة واحدة: أقصى فرق=${maxd}، قيم تختلف >1: ${nd}`);
  if (maxd > 1) bad('اختلاف بين المعالجة بالشرائح والكاملة (التحام/هندسة)');
  const c0 = centroidX(out), c1 = centroidX(mirror.out);
  console.log(`مركز الشخص أفقياً: بدون مرآة=${c0.toFixed(1)} · أمامية(مرآة)=${c1.toFixed(1)} · المتوقع=${(1500 - c0).toFixed(1)}`);
  if (Math.abs(c1 - (1500 - c0)) > 3) bad('المرآة للكاميرا الأمامية');
  const px = (cv, x, y) => Array.from(cv.data.subarray((y * cv._w + x) * 4, (y * cv._w + x) * 4 + 3));
  console.log('بكسل داخل الشخص:', px(out, Math.round(c0), 1000), '| زاوية الخلفية:', px(out, 1490, 10));
  if (!(px(out, Math.round(c0), 1000)[0] > 150)) bad('الشخص غير ظاهر');
  if (px(out, 1490, 10).some(v => v < 250)) bad('الخلفية لم تُستبدل');
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
