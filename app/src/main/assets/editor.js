/* محرر الصورة: عزل الخلفية، خلفية من الجهاز، تحريك وتكبير الشخص، فرشاة إصلاح */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const box = $('editor'), view = $('edCanvas'), vx = view.getContext('2d');
  let W = 0, H = 0, orig = null, cut = null, pos = null, bg = null, tool = 'move', undo = [], done = null, saved = false, pending = false;
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  async function makeCutout(img, w, h, mirror) {
    if (!segMulti) await initAI();
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const o = mk(w, h), ox = o.getContext('2d', { willReadFrequently: true });
    const s = Math.max(w / iw, h / ih);
    ox.imageSmoothingQuality = 'high';
    ox.save(); if (mirror) { ox.translate(w, 0); ox.scale(-1, 1); }
    ox.drawImage(img, (w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s); ox.restore();
    const sk = Math.min(1, 640 / Math.max(w, h)), si = mk(Math.round(w * sk), Math.round(h * sk));
    si.getContext('2d').drawImage(o, 0, 0, si.width, si.height);
    const person = new Float32Array(w * h), hair = new Float32Array(w * h);
    let r = segMulti.segment(si); const ok = maskTo(r, 0, person, w, h, true); closeMasks(r);
    if (!ok) throw new Error('لم يتم التعرف على شخص في الصورة');
    let gotHair = false, usedAI = false;
    if (mattingEl.value === 'modnet' && modnetSess) {
      const facing = cameraFacing;
      try { stillSource = img; cameraFacing = mirror ? 'user' : 'environment'; await runModnet(w, h); person.set(modnet.matte); usedAI = true; }
      catch (e) { console.warn(e); }
      finally { stillSource = null; cameraFacing = facing; modnet = null; }
    }
    if (!usedAI && segHair && hairModeEl.value === 'pro') {
      r = segHair.segment(si);
      gotHair = maskTo(r, r.confidenceMasks && r.confidenceMasks.length > 1 ? 1 : 0, hair, w, h, false); closeMasks(r);
      if (gotHair) HairRefine.fuse(person, hair, w, h);
    }
    const all = ox.getImageData(0, 0, w, h);
    if ($('enhance').value === '1') { enhanceSubject(all.data, w, h); ox.putImageData(all, 0, 0); }
    const data = ox.getImageData(0, 0, w, h), opt = refineOptions(true, hairModeEl.value);
    if (gotHair) opt.soft = hair;
    if (usedAI) { opt.lo = 0.12; opt.hi = 0.88; opt.choke = 1; }
    HairRefine.process(data.data, person, w, h, opt);
    MaskCleanup.clean(data.data, w, h);
    const c = mk(w, h); c.getContext('2d').putImageData(data, 0, 0);
    return { orig: o, cut: c };
  }

  function paintBg(c) {
    if (bg.kind === 'none') { c.clearRect(0, 0, W, H); return; }
    const oldImg = bgImage, oldKind = bgKind;
    bgImage = bg.img || null; bgKind = bg.kind; paintBackground(c, W, H);
    bgImage = oldImg; bgKind = oldKind;
  }
  function compose(c) {
    paintBg(c);
    c.save(); c.translate(W / 2 + pos.x, H / 2 + pos.y); c.scale(pos.s, pos.s);
    c.filter = `brightness(${subjectLight})`;
    c.drawImage(cut, -W / 2, -H / 2); c.restore();
  }
  function draw() { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; if (cut) compose(vx); }); }

  window.openPhotoEditor = async function (img, opts) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const k = Math.min(1, 2048 / Math.max(opts.w || iw, opts.h || ih));
    W = Math.round((opts.w || iw) * k); H = Math.round((opts.h || ih) * k);
    box.classList.add('show'); $('edBusy').style.display = 'flex';
    await new Promise(r => setTimeout(r, 60));
    try {
      const res = await makeCutout(img, W, H, !!opts.mirror);
      orig = res.orig; cut = res.cut;
    } catch (e) { box.classList.remove('show'); throw e; }
    view.width = W; view.height = H; undo = []; saved = false;
    pos = { x: 0, y: opts.y ? opts.y * H : 0, s: opts.s || 1 };
    bg = { kind: bgKind, img: bgImage };
    setTool('move'); $('edBusy').style.display = 'none'; draw();
    return new Promise(res => { done = res; });
  };
  function close() {
    if (!saved && !confirm('إغلاق دون حفظ الصورة؟')) return;
    box.classList.remove('show'); orig = cut = null; undo = [];
    if (done) done(); done = null;
  }
  function setTool(t) {
    tool = t;
    $('edSliderLabel').textContent = t === 'smart' ? 'قوة الكشف (اضغط على الزائدة)' : 'حجم الفرشاة';
    $('edBrush').value = 18;
    box.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
    $('edBrushRow').style.visibility = t === 'move' ? 'hidden' : 'visible';
  }

  /* ---------- اللمس ---------- */
  const pts = new Map(); let last = null;
  const toCanvas = e => {
    const r = view.getBoundingClientRect(), k = Math.min(r.width / W, r.height / H);
    return { x: (e.clientX - r.left - (r.width - W * k) / 2) / k, y: (e.clientY - r.top - (r.height - H * k) / 2) / k, k };
  };
  function dab(p) {
    const x = (p.x - W / 2 - pos.x) / pos.s + W / 2, y = (p.y - H / 2 - pos.y) / pos.s + H / 2;
    const rad = Number($('edBrush').value) / p.k / pos.s, c = cut.getContext('2d');
    c.save(); c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2);
    if (tool === 'erase') { c.globalCompositeOperation = 'destination-out'; c.fill(); }
    else { c.clip(); c.drawImage(orig, 0, 0); }
    c.restore();
  }
  function pushUndo() { const c = mk(W, H); c.getContext('2d').drawImage(cut, 0, 0); undo.push(c); if (undo.length > 6) undo.shift(); }
  function magic(p) {
    const x = (p.x - W / 2 - pos.x) / pos.s + W / 2, y = (p.y - H / 2 - pos.y) / pos.s + H / 2;
    const c = cut.getContext('2d'), data = c.getImageData(0, 0, W, H);
    if (!MaskCleanup.smartErase(data.data, W, H, x, y, Number($('edBrush').value))) return;
    pushUndo(); c.putImageData(data, 0, 0); saved = false; draw();
  }
  let tap = null;
  view.addEventListener('pointerdown', e => {
    if (!cut) return;
    view.setPointerCapture(e.pointerId); const p = toCanvas(e); pts.set(e.pointerId, p);
    tap = tool === 'smart' && pts.size === 1 ? { p, x: e.clientX, y: e.clientY } : null;
    if ((tool === 'erase' || tool === 'restore') && pts.size === 1) {
      pushUndo();
      saved = false; last = p; dab(p); draw();
    }
  });
  view.addEventListener('pointermove', e => {
    const prev = pts.get(e.pointerId); if (!prev || !cut) return;
    const p = toCanvas(e);
    if (pts.size === 2) {
      const other = [...pts.entries()].find(([id]) => id !== e.pointerId)[1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y), d1 = Math.hypot(p.x - other.x, p.y - other.y);
      if (d0 > 5) pos.s = Math.max(0.2, Math.min(4, pos.s * d1 / d0));
      pos.x += (p.x - prev.x) / 2; pos.y += (p.y - prev.y) / 2; saved = false;
    } else if (tool === 'move') {
      pos.x += p.x - prev.x; pos.y += p.y - prev.y; saved = false;
    } else if (last) {
      const step = Math.max(1, Number($('edBrush').value) / p.k / 3), n = Math.ceil(Math.hypot(p.x - last.x, p.y - last.y) / step);
      for (let i = 1; i <= n; i++) dab({ x: last.x + (p.x - last.x) * i / n, y: last.y + (p.y - last.y) * i / n, k: p.k });
      last = p;
    }
    pts.set(e.pointerId, p); draw();
  });
  const up = e => {
    if (tap && e.type === 'pointerup' && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 12) magic(tap.p);
    tap = null; pts.delete(e.pointerId); last = null;
  };
  view.addEventListener('pointerup', up); view.addEventListener('pointercancel', up);

  box.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  box.querySelectorAll('[data-edbg]').forEach(b => b.addEventListener('click', () => { bg = { kind: b.dataset.edbg }; saved = false; draw(); }));
  $('edBgFile').addEventListener('change', e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const im = new Image(); im.onload = () => { bg = { kind: 'custom', img: im }; saved = false; draw(); }; im.src = URL.createObjectURL(f);
  });
  $('edZoomIn').addEventListener('click', () => { pos.s = Math.min(4, pos.s * 1.08); saved = false; draw(); });
  $('edZoomOut').addEventListener('click', () => { pos.s = Math.max(0.2, pos.s / 1.08); saved = false; draw(); });
  $('edUndo').addEventListener('click', () => { const c = undo.pop(); if (c) { cut = c; saved = false; draw(); } });
  $('edReset').addEventListener('click', () => { pos = { x: 0, y: 0, s: 1 }; draw(); });
  $('edClose').addEventListener('click', close);
  $('edSave').addEventListener('click', () => {
    if (!cut) return;
    const out = mk(W, H); compose(out.getContext('2d'));
    const choice = $('quality').value, png = choice === 'png' || bg.kind === 'none';
    const url = out.toDataURL(png ? 'image/png' : 'image/jpeg', choice === 'jpeg-0.9' ? 0.9 : 1);
    pendingThumb = url; saved = true;
    const B = window.AndroidPhotoStudio;
    if (B && B.saveImage) B.saveImage(url);
    else { const a = document.createElement('a'); a.href = url; a.download = 'GENIUS-PHOTO-' + Date.now() + (png ? '.png' : '.jpg'); a.click(); }
  });

  /* ---------- صورة من الجهاز ---------- */
  $('photoUpload').addEventListener('change', e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const url = URL.createObjectURL(f), img = new Image();
    img.onload = async () => {
      const was = running; if (was) await stopCamera(true);
      try { await openPhotoEditor(img, {}); }
      catch (err) { alert('تعذر معالجة الصورة: ' + (err.message || err)); }
      URL.revokeObjectURL(url); if (was) await startCamera();
    };
    img.onerror = () => alert('تعذر قراءة الصورة');
    img.src = url;
  });
})();
