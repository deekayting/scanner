'use strict';
(() => {
const $ = id => document.getElementById(id);
const ENGINE_URLS = ['vendor/opencv.js', 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.12.0-release.1/dist/opencv.js'];
const MAX_SIDE = 2400;

const pages = []; // {file, quad (0..1 coords), rot, filter, jpg (Blob), jpgFile (File), url, w, h}
let CV = null, cur = null;
const queue = []; // [{file, quad?, aspect?}]
const lastErr = { camera: '', share: '', engine: '' };

const toast = msg => { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.h); toast.h = setTimeout(() => (t.style.display = 'none'), 3200); };
const busy = msg => { $('busy').textContent = msg || ''; $('busy').style.display = msg ? 'block' : 'none'; };
const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}`; };
const errText = e => e ? `${e.name || 'Error'}: ${e.message || e}` : '';

// ---------------------------------------------------------------- environment
const env = {
  secure: window.isSecureContext,
  camApi: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
  shareApi: typeof navigator.share === 'function',
  canShareApi: typeof navigator.canShare === 'function',
};
const HTTPS_MSG = 'Camera and sharing only work on the HTTPS link (https://…github.io/…). This page was opened as a file or a plain http address.';
function notice(msg, withFallback) {
  $('notice').hidden = !msg;
  $('noticeText').textContent = msg || '';
  $('fallbackBtn').hidden = !withFallback;
}
if (!env.secure) notice(HTTPS_MSG, true);

// ---------------------------------------------------------------- engine
let engineResolve;
const engineReady = new Promise(r => (engineResolve = r));
const setStatus = t => { $('status').textContent = t; const c = $('camChip'); if (!CV) { c.hidden = false; c.textContent = t; } else c.hidden = true; };

async function fetchWithProgress(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !r.body.getReader) return r.blob();
  const rd = r.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    chunks.push(value); got += value.length;
    setStatus(total ? `Loading edge detection… ${Math.min(99, Math.round(got / total * 100))}%` : `Loading edge detection… ${(got / 1048576).toFixed(1)} MB`);
  }
  return new Blob(chunks, { type: 'text/javascript' });
}
async function loadEngine() {
  setStatus('Loading edge detection… 0%');
  let blob = null;
  for (const u of ENGINE_URLS) {
    try { blob = await fetchWithProgress(u); break; } catch (e) { lastErr.engine = errText(e); }
  }
  if (!blob) { setStatus('Could not load edge detection. Check your connection and reopen the app.'); return; }
  const s = document.createElement('script');
  s.src = URL.createObjectURL(blob);
  document.head.append(s);
  // OpenCV.js builds differ in how they signal readiness; polling covers all of them.
  const poll = setInterval(() => {
    const c = window.cv;
    if (c instanceof Promise) { c.then(m => { if (m && m.then) delete m.then; window.cv = m; }); return; }
    if (c && c.Mat) {
      clearInterval(poll); CV = c; URL.revokeObjectURL(s.src);
      setStatus('Ready. Photos stay on this device.');
      engineResolve(true); // not CV itself: it has a .then() and would make the promise loop forever
    }
  }, 100);
}
loadEngine();

// ---------------------------------------------------------------- image helpers
function toCanvas(src, max) {
  const w = src.width || src.videoWidth, h = src.height || src.videoHeight;
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const bitmap = f => createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(f));
function autoQuad(bmp) {
  const c = toCanvas(bmp, 1000), m = CV.imread(c);
  try { return detectQuad(CV, m).map(p => ({ x: p.x / c.width, y: p.y / c.height })); } finally { m.delete(); }
}
const FULL = () => [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
let pageSeq = 0;

async function render(p) {
  const bmp = await bitmap(p.file), c = toCanvas(bmp, MAX_SIDE); bmp.close && bmp.close();
  const src = CV.imread(c);
  let m = warpQuad(CV, src, p.quad.map(v => ({ x: v.x * c.width, y: v.y * c.height }))); src.delete();
  if (p.filter === 'doc') { const d = docFilter(CV, m); m.delete(); m = d; }
  if (p.rot) { const r = new CV.Mat(); CV.rotate(m, r, [CV.ROTATE_90_CLOCKWISE, CV.ROTATE_180, CV.ROTATE_90_COUNTERCLOCKWISE][p.rot - 1]); m.delete(); m = r; }
  const out = document.createElement('canvas'); CV.imshow(out, m); p.w = m.cols; p.h = m.rows; m.delete();
  p.jpg = await new Promise(r => out.toBlob(r, 'image/jpeg', 0.85));
  out.width = out.height = 0; c.width = c.height = 0; // free canvas memory now (iOS keeps it otherwise)
  if (!p.id) p.id = ++pageSeq;
  p.jpgFile = new File([p.jpg], `Scan ${stamp()} p${p.id}.jpg`, { type: 'image/jpeg' });
  if (p.url) URL.revokeObjectURL(p.url);
  p.url = URL.createObjectURL(p.jpg);
}

// ---------------------------------------------------------------- page grid
function drawGrid() {
  $('empty').style.display = pages.length ? 'none' : '';
  const g = $('grid'); g.replaceChildren();
  pages.forEach((p, i) => {
    const b = document.createElement('button'); b.className = 'pg'; b.setAttribute('aria-label', `Page ${i + 1}`);
    const im = document.createElement('img'); im.src = p.url; im.alt = '';
    const n = document.createElement('b'); n.textContent = i + 1;
    b.append(im, n); b.onclick = () => openPage(p); g.append(b);
  });
}
function pagesChanged() { drawGrid(); schedulePdf(); }

// ---------------------------------------------------------------- sharing
// iOS only lets share() run within a short time of the tap, so the PDF is
// built ahead of time, whenever pages change, and the tap handler shares it at once.
const ready = { pdf: null, ver: 0, building: false };
let pdfTimer = 0;

// Page orientation for the PDF: auto | portrait | landscape, remembered on this device.
const ORIENTS = ['auto', 'portrait', 'landscape'];
let orientation = 'auto';
try { const o = localStorage.getItem('pdfOrientation'); if (ORIENTS.includes(o)) orientation = o; } catch (e) { /* private mode */ }
$('orient').value = orientation;
$('orient').onchange = e => {
  orientation = ORIENTS.includes(e.target.value) ? e.target.value : 'auto';
  try { localStorage.setItem('pdfOrientation', orientation); } catch (err) { /* private mode */ }
  schedulePdf(); // rebuild now so Share stays instant
};
function schedulePdf() {
  ready.ver++; ready.pdf = null; updateShareUi();
  clearTimeout(pdfTimer);
  if (pages.length) pdfTimer = setTimeout(buildPdf, 300);
}
async function buildPdf() {
  const v = ready.ver;
  ready.building = true; updateShareUi();
  try {
    const list = await Promise.all(pages.map(async p => ({ jpg: new Uint8Array(await p.jpg.arrayBuffer()), w: p.w, h: p.h })));
    if (v !== ready.ver) return;
    ready.pdf = new File([makePdf(list, orientation)], `Scan ${stamp()}.pdf`, { type: 'application/pdf', lastModified: Date.now() });
  } catch (e) { console.error(e); toast('Could not build the PDF.'); }
  finally { if (v === ready.ver) { ready.building = false; updateShareUi(); } }
}
function canShareFile(f) {
  try { return !!f && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [f] }); } catch (e) { return false; }
}
function updateShareUi() {
  const n = pages.length, f = ready.pdf, sb = $('shareBtn'), db = $('dlBtn');
  if (!n) { sb.disabled = db.disabled = true; sb.textContent = 'Share PDF'; db.textContent = 'Download PDF'; return; }
  if (!f) { sb.disabled = db.disabled = true; sb.textContent = 'Preparing…'; db.textContent = `Download PDF (${n})`; return; }
  sb.disabled = db.disabled = false;
  sb.textContent = canShareFile(f) ? `Share PDF (${n})` : `Save PDF (${n})`;
  db.textContent = `Download PDF (${n})`;
}
function download(file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function shareFile(file) { // must be called straight from a tap, with nothing awaited first
  if (!file) return;
  if (!canShareFile(file)) { download(file); toast('Sharing files isn’t supported in this browser, so it was downloaded instead.'); return; }
  // Only `files`: adding title/text/url makes iOS and some apps send just the text.
  navigator.share({ files: [file] }).then(() => { lastErr.share = ''; }, e => {
    lastErr.share = errText(e);
    if (e && e.name === 'AbortError') return; // user closed the share sheet
    if (e && e.name === 'NotAllowedError') { toast('Tap Share again.'); return; }
    toast(`Couldn’t share (${e && e.name}). Downloading instead.`); download(file);
  });
}
$('shareBtn').onclick = () => shareFile(ready.pdf);
$('dlBtn').onclick = () => { if (ready.pdf) download(ready.pdf); };

// ---------------------------------------------------------------- edge editor
const ed = { p: null, bmp: null, quad: null, drag: -1, off: null, fit: null, isNew: false };
const cvs = $('edCv'), ctx = cvs.getContext('2d'), lp = $('loupe'), lctx = lp.getContext('2d');

async function openEditor(p, isNew, bmp) {
  Object.assign(ed, { p, isNew, bmp: bmp || await bitmap(p.file), quad: p.quad.map(v => ({ ...v })) });
  $('edTitle').textContent = queue.length ? `Drag the corners (${queue.length} more after this)` : 'Drag the corners';
  $('edCancel').textContent = isNew ? 'Skip' : 'Cancel';
  $('ed').classList.add('on'); drawEd();
}
function closeEditor() { $('ed').classList.remove('on'); if (ed.bmp && ed.bmp.close) ed.bmp.close(); ed.bmp = null; }
function drawEd() {
  if (!ed.bmp || !cvs.clientWidth) return;
  const r = devicePixelRatio || 1, W = cvs.clientWidth * r, H = cvs.clientHeight * r, pad = 24 * r;
  cvs.width = W; cvs.height = H;
  const s = Math.min((W - 2 * pad) / ed.bmp.width, (H - 2 * pad) / ed.bmp.height), iw = ed.bmp.width * s, ih = ed.bmp.height * s;
  ed.fit = { s, ox: (W - iw) / 2, oy: (H - ih) / 2, iw, ih, r };
  ctx.drawImage(ed.bmp, ed.fit.ox, ed.fit.oy, iw, ih);
  const P = ed.quad.map(toScr);
  ctx.beginPath(); P.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath();
  ctx.fillStyle = 'rgba(224,65,43,.16)'; ctx.fill(); ctx.lineWidth = 2.5 * r; ctx.strokeStyle = '#e0412b'; ctx.stroke();
  P.forEach((q, i) => { ctx.beginPath(); ctx.arc(q.x, q.y, (i === ed.drag ? 18 : 13) * r, 0, 7); ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fill(); ctx.stroke(); });
}
const toScr = v => ({ x: ed.fit.ox + v.x * ed.fit.iw, y: ed.fit.oy + v.y * ed.fit.ih });
const evPt = e => { const b = cvs.getBoundingClientRect(); return { x: (e.clientX - b.left) * ed.fit.r, y: (e.clientY - b.top) * ed.fit.r }; };
cvs.addEventListener('pointerdown', e => {
  if (!ed.fit) return;
  const pt = evPt(e), d = ed.quad.map(toScr).map(q => Math.hypot(q.x - pt.x, q.y - pt.y)), i = d.indexOf(Math.min(...d));
  if (d[i] > 70 * ed.fit.r) return;
  const q = toScr(ed.quad[i]); ed.drag = i; ed.off = { x: q.x - pt.x, y: q.y - pt.y };
  cvs.setPointerCapture(e.pointerId); drawEd(); drawLoupe();
});
cvs.addEventListener('pointermove', e => {
  if (ed.drag < 0) return;
  const pt = evPt(e), f = ed.fit;
  ed.quad[ed.drag] = { x: Math.min(1, Math.max(0, (pt.x + ed.off.x - f.ox) / f.iw)), y: Math.min(1, Math.max(0, (pt.y + ed.off.y - f.oy) / f.ih)) };
  drawEd(); drawLoupe();
});
const endDrag = () => { ed.drag = -1; lp.style.display = 'none'; drawEd(); };
cvs.addEventListener('pointerup', endDrag); cvs.addEventListener('pointercancel', endDrag);
function drawLoupe() {
  const v = ed.quad[ed.drag], b = ed.bmp, L = lp.width, R = 140 / (3 * ed.fit.s / ed.fit.r); // 3x the on-screen zoom
  const cx = v.x * b.width, cy = v.y * b.height;
  lp.style.display = 'block'; lp.style.left = v.x < 0.5 ? 'auto' : '12px'; lp.style.right = v.x < 0.5 ? '12px' : 'auto';
  lctx.fillStyle = '#111'; lctx.fillRect(0, 0, L, L);
  lctx.save(); lctx.beginPath(); lctx.arc(L / 2, L / 2, L / 2, 0, 7); lctx.clip();
  lctx.drawImage(b, cx - R / 2, cy - R / 2, R, R, 0, 0, L, L);
  const k = L / R, Q = ed.quad.map(q => ({ x: (q.x * b.width - cx) * k + L / 2, y: (q.y * b.height - cy) * k + L / 2 }));
  lctx.beginPath(); Q.forEach((q, i) => (i ? lctx.lineTo(q.x, q.y) : lctx.moveTo(q.x, q.y))); lctx.closePath();
  lctx.lineWidth = 3; lctx.strokeStyle = '#e0412b'; lctx.stroke();
  lctx.strokeStyle = '#fff'; lctx.lineWidth = 2; lctx.beginPath(); lctx.moveTo(L / 2 - 18, L / 2); lctx.lineTo(L / 2 + 18, L / 2); lctx.moveTo(L / 2, L / 2 - 18); lctx.lineTo(L / 2, L / 2 + 18); lctx.stroke();
  lctx.restore();
}
new ResizeObserver(drawEd).observe($('edWrap'));
$('edAuto').onclick = () => { if (CV) { ed.quad = autoQuad(ed.bmp); drawEd(); } };
$('edFull').onclick = () => { ed.quad = FULL(); drawEd(); };
$('edCancel').onclick = () => { closeEditor(); if (ed.isNew) nextInQueue(); };
$('edOk').onclick = async () => {
  const p = ed.p, isNew = ed.isNew; p.quad = ed.quad; closeEditor(); busy('Flattening page…');
  try { await render(p); if (isNew) pages.push(p); pagesChanged(); if (!isNew) showPage(p); }
  catch (err) { toast('Could not process that photo.'); console.error(err); }
  busy(); if (isNew) nextInQueue();
};

// ---------------------------------------------------------------- adding photos
function addItems(items) {
  queue.push(...items);
  if (!$('ed').classList.contains('on') && !nextInQueue.running) nextInQueue();
}
function addFiles(files) { addItems([...files].filter(f => !f.type || f.type.startsWith('image/')).map(file => ({ file }))); }
async function nextInQueue() {
  const it = queue.shift(); if (!it) return;
  nextInQueue.running = true;
  try {
    if (!CV) { busy('Loading edge detection…'); await engineReady; }
    busy('Finding the page edges…');
    const bmp = await bitmap(it.file);
    // reuse the live camera outline only if the photo has the same shape as the preview
    const sameShape = it.quad && it.aspect && Math.abs(bmp.width / bmp.height - it.aspect) < 0.02;
    const quad = sameShape ? it.quad : autoQuad(bmp);
    busy();
    await openEditor({ file: it.file, quad, rot: 0, filter: 'doc' }, true, bmp);
  } catch (err) { busy(); toast('Could not open that image.'); console.error(err); nextInQueue.running = false; nextInQueue(); return; }
  nextInQueue.running = false;
}
['pic', 'snap'].forEach(id => $(id).addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; }));

// ---------------------------------------------------------------- page view
function openPage(p) { cur = p; $('pv').classList.add('on'); showPage(p); }
function showPage(p) {
  const i = pages.indexOf(p);
  $('pvTitle').textContent = `Page ${i + 1} of ${pages.length}`; $('pvImg').src = p.url;
  $('fOrig').setAttribute('aria-pressed', p.filter !== 'doc'); $('fDoc').setAttribute('aria-pressed', p.filter === 'doc');
  $('pvUp').disabled = i === 0; $('pvDown').disabled = i === pages.length - 1;
  $('pvShare').textContent = canShareFile(p.jpgFile) ? 'Share JPG' : 'Save JPG';
  $('pvJpg').hidden = !canShareFile(p.jpgFile); // when sharing isn't possible the top button already saves
}
async function rerender(change) { change(cur); busy('Updating…'); try { await render(cur); } catch (e) { toast('Could not update the page.'); } busy(); showPage(cur); pagesChanged(); }
$('pvClose').onclick = () => $('pv').classList.remove('on');
$('fOrig').onclick = () => cur.filter !== 'orig' && rerender(p => (p.filter = 'orig'));
$('fDoc').onclick = () => cur.filter !== 'doc' && rerender(p => (p.filter = 'doc'));
$('pvRot').onclick = () => rerender(p => (p.rot = (p.rot + 1) % 4));
$('pvEdge').onclick = () => openEditor(cur, false);
const move = d => { const i = pages.indexOf(cur); pages.splice(i, 1); pages.splice(i + d, 0, cur); showPage(cur); pagesChanged(); };
$('pvUp').onclick = () => move(-1); $('pvDown').onclick = () => move(1);
$('pvShare').onclick = () => shareFile(cur.jpgFile);
$('pvJpg').onclick = () => download(cur.jpgFile);
let delArmed = false;
$('pvDel').onclick = () => {
  if (!delArmed) { delArmed = true; $('pvDel').textContent = 'Tap again to delete'; setTimeout(() => { delArmed = false; $('pvDel').textContent = 'Delete'; }, 3000); return; }
  delArmed = false; $('pvDel').textContent = 'Delete';
  pages.splice(pages.indexOf(cur), 1); URL.revokeObjectURL(cur.url); $('pv').classList.remove('on'); pagesChanged(); toast('Page deleted');
};

// ---------------------------------------------------------------- camera
const video = $('camVideo'), ov = $('camOverlay'), octx = ov.getContext('2d');
// Ask for 4:3, the camera sensor's own shape. A 16:9 request (e.g. 1920x1080) makes the
// phone cut a strip out of the middle of the sensor, which looks ~1.33x zoomed in
// when the phone is held upright, even at zoom 1x.
const FULL_SENSOR = { aspectRatio: { ideal: 4 / 3 }, width: { ideal: 1920 }, height: { ideal: 1440 } };
const LENS_KEY = 'cameraLens';
const savedLens = () => { try { return localStorage.getItem(LENS_KEY) || ''; } catch (e) { return ''; } };
function camConstraints(deviceId) {
  const id = deviceId || savedLens(), list = [];
  if (id) list.push({ video: { deviceId: { exact: id }, ...FULL_SENSOR }, audio: false });
  list.push(
    { video: { facingMode: { ideal: 'environment' }, ...FULL_SENSOR }, audio: false },
    { video: { facingMode: 'environment' }, audio: false },
    { video: true, audio: false });
  return list;
}
const cam = { open: false, stream: null, track: null, quad: null, shots: [], loop: 0, detecting: false, miss: 0, torch: false, startId: 0, lenses: [], tries: [] };
const small = document.createElement('canvas');

function camErrorMsg(e) {
  const n = e && e.name;
  if (!env.secure) return HTTPS_MSG;
  if (!env.camApi) return 'This browser has no camera access. Use "Take a photo instead".';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Camera permission was denied. Allow the camera for this site in your browser settings, then tap Camera again.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera was found on this device.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'The camera is busy in another app. Close it and tap Camera again.';
  return `The camera couldn’t start (${n || 'unknown error'}).`;
}

// Called straight from the tap. getUserMedia is the first thing it does, before any await
// and without waiting for the edge-detection engine.
function openCamera() {
  if (!env.secure || !env.camApi) { lastErr.camera = 'no secure context / no mediaDevices'; notice(camErrorMsg(null), true); return; }
  const id = ++cam.startId;
  cam.tries = camConstraints();
  const first = navigator.mediaDevices.getUserMedia(cam.tries[0]);
  cam.open = true;
  $('cam').classList.add('on');
  $('camMsg').hidden = false; $('camMsg').textContent = 'Starting camera…';
  setStatus($('status').textContent);
  updateShotsUi();
  startStream(first, id);
}
async function startStream(first, id) {
  let s = null, err = null;
  try { s = await first; } catch (e) { err = e; }
  for (let i = 1; !s && i < cam.tries.length; i++) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) break;
    try { s = await navigator.mediaDevices.getUserMedia(cam.tries[i]); err = null; } catch (e) { err = e; }
  }
  if (id !== cam.startId || !cam.open) { if (s) s.getTracks().forEach(t => t.stop()); return; }
  if (!s) {
    lastErr.camera = errText(err);
    closeCamera(true);
    notice(camErrorMsg(err), true);
    return;
  }
  lastErr.camera = '';
  notice(env.secure ? '' : HTTPS_MSG, !env.secure);
  cam.stream = s; cam.track = s.getVideoTracks()[0];
  video.srcObject = s;
  try {
    if (!video.videoWidth) await new Promise((res, rej) => { video.onloadedmetadata = res; setTimeout(() => rej(new Error('Camera gave no picture')), 8000); });
    await video.play();
  } catch (e) { lastErr.camera = errText(e); }
  if (id !== cam.startId) return;
  $('camMsg').hidden = true;
  $('shutter').disabled = false;
  const caps = cam.track && cam.track.getCapabilities ? cam.track.getCapabilities() : {};
  $('torchBtn').hidden = !caps.torch;
  cam.torch = false; updateTorch();
  setupZoom(caps);
  setupLenses();
  clearTimeout(cam.loop); detectLoop();
}

// ---------------------------------------------------------------- lens choice
// Phones with several back cameras don't always give websites the main one.
// List them (names are readable once camera permission is granted) and let the user switch.
function lensName(label, i) {
  const l = label || '';
  if (/ultra/i.test(l)) return 'Ultra wide';
  if (/tele/i.test(l)) return 'Tele';
  if (/triple/i.test(l)) return 'Triple';
  if (/dual wide/i.test(l)) return 'Dual wide';
  if (/dual/i.test(l)) return 'Dual';
  if (/wide|back camera$/i.test(l)) return 'Wide';
  return `Lens ${i + 1}`;
}
async function setupLenses() {
  let devs = [];
  try { devs = await navigator.mediaDevices.enumerateDevices(); } catch (e) { /* ignore */ }
  cam.lenses = devs.filter(d => d.kind === 'videoinput' && d.deviceId && !/front|user|facetime|selfie/i.test(d.label));
  const cur = cam.track && cam.track.getSettings ? cam.track.getSettings().deviceId : '';
  const i = cam.lenses.findIndex(d => d.deviceId === cur);
  const b = $('lensBtn');
  b.hidden = cam.lenses.length < 2;
  b.textContent = i >= 0 ? lensName(cam.lenses[i].label, i) : 'Lens';
}
$('lensBtn').onclick = () => {
  if (cam.lenses.length < 2) return;
  const cur = cam.track ? cam.track.getSettings().deviceId : '';
  const next = cam.lenses[(cam.lenses.findIndex(d => d.deviceId === cur) + 1) % cam.lenses.length];
  try { localStorage.setItem(LENS_KEY, next.deviceId); } catch (e) { /* private mode */ }
  const id = ++cam.startId;
  stopStream();
  cam.quad = null;
  $('camMsg').hidden = false; $('camMsg').textContent = 'Switching lens…';
  cam.tries = camConstraints(next.deviceId);
  startStream(navigator.mediaDevices.getUserMedia(cam.tries[0]), id);
};
function stopStream() {
  clearTimeout(cam.loop);
  if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
  cam.stream = cam.track = null; video.srcObject = null;
  $('shutter').disabled = true;
  $('zoomBar').hidden = true; // the zoom level itself is kept for the next start
  octx.clearRect(0, 0, ov.width, ov.height);
}
function closeCamera(silent) {
  cam.open = false; cam.startId++; stopStream();
  $('cam').classList.remove('on');
  if (!silent && cam.shots.length) finishShots();
}
function finishShots() {
  const shots = cam.shots.splice(0);
  updateShotsUi();
  if (shots.length) addItems(shots);
}

// Fit the video frame inside the view (object-fit: contain) and return the mapping.
function videoBox() {
  const vw = video.videoWidth, vh = video.videoHeight, r = devicePixelRatio || 1;
  const cw = ov.clientWidth * r, ch = ov.clientHeight * r;
  if (ov.width !== cw || ov.height !== ch) { ov.width = cw; ov.height = ch; }
  const s = Math.min(cw / vw, ch / vh);
  return { x: (cw - vw * s) / 2, y: (ch - vh * s) / 2, w: vw * s, h: vh * s, r };
}
function drawOverlay() {
  octx.clearRect(0, 0, ov.width, ov.height);
  if (!cam.quad || !video.videoWidth) return;
  const b = videoBox(), P = cam.quad.map(v => ({ x: b.x + v.x * b.w, y: b.y + v.y * b.h }));
  octx.beginPath(); P.forEach((q, i) => (i ? octx.lineTo(q.x, q.y) : octx.moveTo(q.x, q.y))); octx.closePath();
  octx.fillStyle = 'rgba(52,199,89,.18)'; octx.fill();
  octx.lineWidth = 3 * b.r; octx.strokeStyle = '#34c759'; octx.stroke();
}
// About 5 times a second: shrink the frame to ~480px and look for the page.
function detectLoop() {
  if (!cam.open || !cam.stream) return;
  cam.loop = setTimeout(detectLoop, 200);
  if (!CV || cam.detecting || !video.videoWidth || video.readyState < 2) return;
  cam.detecting = true;
  try {
    const c = toCanvasInto(small, video, 480), m = CV.imread(c), found = {};
    let q;
    try { q = detectQuad(CV, m, found); } finally { m.delete(); }
    if (found.ok) {
      const n = q.map(p => ({ x: p.x / c.width, y: p.y / c.height }));
      cam.quad = cam.quad ? cam.quad.map((o, i) => ({ x: o.x + (n[i].x - o.x) * 0.5, y: o.y + (n[i].y - o.y) * 0.5 })) : n; // smooth jitter
      cam.miss = 0;
    } else if (++cam.miss > 3) cam.quad = null;
    drawOverlay();
  } catch (e) { console.error(e); }
  cam.detecting = false;
}
function toCanvasInto(c, src, max) {
  const w = src.videoWidth, h = src.videoHeight, k = Math.min(1, max / Math.max(w, h));
  const W = Math.round(w * k), H = Math.round(h * k);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  c.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, W, H);
  return c;
}

// ---------------------------------------------------------------- zoom
// Hardware zoom when the camera offers it (track capability), otherwise digital zoom:
// the preview is scaled with CSS and the shot is cropped to the same visible area.
const zoom = { hw: null, min: 1, max: 4, step: 0.1, value: null, applying: false, pending: null };
function setupZoom(caps) {
  const z = caps && caps.zoom && caps.zoom.max > caps.zoom.min ? caps.zoom : null;
  zoom.hw = z;
  if (z) { zoom.min = z.min; zoom.max = z.max; zoom.step = z.step || 0.1; }
  else { zoom.min = 1; zoom.max = 4; zoom.step = 0.1; }
  const s = $('zoomSlider');
  s.min = zoom.min; s.max = zoom.max; s.step = zoom.step;
  $('zoom1').hidden = !(zoom.min <= 1 && zoom.max >= 1);
  $('zoom2').hidden = !(zoom.min <= 2 && zoom.max >= 2);
  $('zoomBar').hidden = false;
  // first start: 1x (or the lowest the camera allows); later: keep the user's level
  setZoom(zoom.value == null ? Math.max(1, zoom.min) : zoom.value, true);
}
function setZoom(v, force) {
  v = Math.min(zoom.max, Math.max(zoom.min, Math.round(v / zoom.step) * zoom.step));
  if (!force && v === zoom.value) return;
  zoom.value = v;
  $('zoomSlider').value = v;
  $('zoomVal').textContent = `${v.toFixed(1)}x`;
  $('zoom1').setAttribute('aria-pressed', Math.abs(v - 1) < 0.05);
  $('zoom2').setAttribute('aria-pressed', Math.abs(v - 2) < 0.05);
  const scale = zoom.hw ? '' : `scale(${v})`;
  video.style.transform = ov.style.transform = scale;
  if (zoom.hw && cam.track) applyHwZoom(v);
}
function applyHwZoom(v) { // one applyConstraints at a time; the latest value wins
  if (zoom.applying) { zoom.pending = v; return; }
  zoom.applying = true;
  cam.track.applyConstraints({ advanced: [{ zoom: v }] }).catch(e => { lastErr.camera = 'zoom: ' + errText(e); })
    .finally(() => { zoom.applying = false; if (zoom.pending != null && cam.track) { const p = zoom.pending; zoom.pending = null; applyHwZoom(p); } });
}
$('zoomSlider').oninput = e => setZoom(+e.target.value);
$('zoom1').onclick = () => setZoom(1);
$('zoom2').onclick = () => setZoom(2);
// two-finger pinch on the preview
const pinch = { pts: new Map(), d0: 0, z0: 1 };
const pdist = () => { const [a, b] = [...pinch.pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
$('camView').addEventListener('pointerdown', e => {
  if (e.target.closest('#zoomBar')) return;
  pinch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch.pts.size === 2) { pinch.d0 = pdist(); pinch.z0 = zoom.value || 1; }
});
$('camView').addEventListener('pointermove', e => {
  if (!pinch.pts.has(e.pointerId)) return;
  pinch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch.pts.size === 2 && pinch.d0 > 0) setZoom(pinch.z0 * pdist() / pinch.d0);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(t => $('camView').addEventListener(t, e => { pinch.pts.delete(e.pointerId); if (pinch.pts.size < 2) pinch.d0 = 0; }));

// Part of the video frame the user can see, as fractions (0..1) cut from each side.
function visibleCrop() {
  if (zoom.hw || !zoom.value || zoom.value <= 1) return { x: 0, y: 0 };
  const b = videoBox(), r = b.r, cw = ov.clientWidth * r, ch = ov.clientHeight * r, z = zoom.value;
  return { x: Math.max(0, (1 - cw / (z * b.w)) / 2), y: Math.max(0, (1 - ch / (z * b.h)) / 2) };
}

async function grabFrame(crop) {
  const vw = video.videoWidth, vh = video.videoHeight, va = vw / vh;
  let src = video, sw = vw, sh = vh, bmp = null;
  if (cam.track && 'ImageCapture' in window) {
    try {
      const ic = new ImageCapture(cam.track);
      const blob = await Promise.race([ic.takePhoto(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
      if (blob && blob.size) { bmp = await createImageBitmap(blob); src = bmp; sw = bmp.width; sh = bmp.height; }
    } catch (e) { /* fall back to the video frame */ }
  }
  // A full-sensor photo is often 4:3 while the preview is 16:9: cut it to the preview's shape.
  let x = 0, y = 0, w = sw, h = sh;
  if (Math.abs(sw / sh - va) > 0.01) {
    if (sw / sh > va) { w = sh * va; x = (sw - w) / 2; } else { h = sw / va; y = (sh - h) / 2; }
  }
  // then the digital-zoom crop
  x += w * crop.x; w *= 1 - 2 * crop.x; y += h * crop.y; h *= 1 - 2 * crop.y;
  const k = Math.min(1, MAX_SIDE * 1.5 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  if (bmp && bmp.close) bmp.close();
  const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  const out = { blob: b, aspect: c.width / c.height };
  c.width = c.height = 0;
  return out;
}
$('shutter').onclick = async () => {
  if (!cam.stream || $('shutter').disabled) return;
  $('shutter').disabled = true;
  const f = $('camFlash'); f.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  if (navigator.vibrate) navigator.vibrate(30);
  const crop = visibleCrop();
  // live outline is in full-frame coordinates: move it into the cropped frame
  const quad = cam.quad ? cam.quad.map(v => ({
    x: Math.min(1, Math.max(0, (v.x - crop.x) / (1 - 2 * crop.x))),
    y: Math.min(1, Math.max(0, (v.y - crop.y) / (1 - 2 * crop.y))),
  })) : null;
  try {
    const { blob, aspect } = await grabFrame(crop);
    if (!blob) throw new Error('empty frame');
    const file = new File([blob], `shot-${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' });
    cam.shots.push({ file, quad, aspect });
    updateShotsUi();
  } catch (e) { lastErr.camera = errText(e); toast('Could not take the photo.'); }
  if (cam.stream) $('shutter').disabled = false;
};
let thumbUrl = '';
function updateShotsUi() {
  const n = cam.shots.length, b = $('shots');
  if (thumbUrl) { URL.revokeObjectURL(thumbUrl); thumbUrl = ''; }
  b.querySelector('img') && b.querySelector('img').remove();
  if (n) { const im = document.createElement('img'); thumbUrl = URL.createObjectURL(cam.shots[n - 1].file); im.src = thumbUrl; im.alt = ''; b.prepend(im); }
  $('shotCount').textContent = n ? `${n} page${n > 1 ? 's' : ''}` : '';
  $('camDone').disabled = !n;
  $('camDone').textContent = n ? `Done (${n})` : 'Done';
}
$('camDone').onclick = () => closeCamera(false);
$('shots').onclick = () => { if (cam.shots.length) closeCamera(false); };
$('camClose').onclick = () => closeCamera(false);
function updateTorch() { $('torchBtn').textContent = cam.torch ? 'Flash on' : 'Flash off'; $('torchBtn').setAttribute('aria-pressed', cam.torch); }
$('torchBtn').onclick = async () => {
  if (!cam.track) return;
  try { await cam.track.applyConstraints({ advanced: [{ torch: !cam.torch }] }); cam.torch = !cam.torch; updateTorch(); }
  catch (e) { toast('Flash isn’t available.'); $('torchBtn').hidden = true; }
};
new ResizeObserver(drawOverlay).observe($('camView'));

// Release the camera when the app goes to the background; restart when it comes back.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (cam.stream) { cam.startId++; stopStream(); } }
  else if (cam.open && !cam.stream) {
    const id = ++cam.startId;
    $('camMsg').hidden = false; $('camMsg').textContent = 'Starting camera…';
    cam.tries = camConstraints();
    startStream(navigator.mediaDevices.getUserMedia(cam.tries[0]), id);
  }
});
window.addEventListener('pagehide', () => { if (cam.stream) stopStream(); });

$('camBtn').onclick = openCamera;

// Open straight into the camera when permission was already given.
if (env.secure && env.camApi && navigator.permissions && navigator.permissions.query) {
  navigator.permissions.query({ name: 'camera' }).then(st => {
    if (st.state === 'granted' && !pages.length && !cam.open) openCamera();
  }).catch(() => {});
}

// ---------------------------------------------------------------- diagnostics
async function diagText() {
  let perm = 'unknown';
  try { perm = (await navigator.permissions.query({ name: 'camera' })).state; } catch (e) { perm = 'not supported'; }
  let canFile = 'no canShare';
  try { if (env.canShareApi) canFile = String(navigator.canShare({ files: [new File([new Uint8Array([37, 80, 68, 70])], 't.pdf', { type: 'application/pdf' })] })); } catch (e) { canFile = errText(e); }
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const sw = navigator.serviceWorker ? (navigator.serviceWorker.controller ? 'active' : 'not yet') : 'unsupported';
  return [
    `Address: ${location.protocol}//${location.host}${location.pathname}`,
    `Secure context (HTTPS): ${env.secure}`,
    `Camera API: ${env.camApi}`,
    `Camera permission: ${perm}`,
    `Camera running: ${!!cam.stream}${cam.track ? ` (${cam.track.getSettings().width}x${cam.track.getSettings().height}, aspect ${(cam.track.getSettings().width / cam.track.getSettings().height).toFixed(2)})` : ''}`,
    `Camera in use: ${cam.track ? (cam.track.label || 'unnamed') : '-'}`,
    `Back cameras: ${cam.lenses.length ? cam.lenses.map((d, i) => `${i + 1}) ${d.label || 'unnamed'}`).join('; ') : 'unknown (open the camera first)'}`,
    `Camera zoom range: ${cam.track && cam.track.getCapabilities && cam.track.getCapabilities().zoom ? JSON.stringify(cam.track.getCapabilities().zoom) : 'none'}${cam.track && cam.track.getSettings().zoom != null ? `, now ${cam.track.getSettings().zoom}` : ''}`,
    `ImageCapture: ${'ImageCapture' in window}`,
    `Zoom: ${zoom.hw ? `camera ${zoom.min}-${zoom.max}` : 'digital 1-4'}, now ${zoom.value == null ? '-' : zoom.value.toFixed(1) + 'x'}`,
    `PDF page orientation: ${orientation}`,
    `navigator.share: ${env.shareApi}`,
    `Can share PDF files: ${canFile}`,
    `Installed (standalone): ${standalone}`,
    `Offline cache (service worker): ${sw}`,
    `Edge detection loaded: ${!!CV}`,
    `Pages: ${pages.length}, PDF ready: ${ready.pdf ? `${ready.pdf.name} (${Math.round(ready.pdf.size / 1024)} KB)` : 'no'}`,
    `Last camera error: ${lastErr.camera || 'none'}`,
    `Last share error: ${lastErr.share || 'none'}`,
    `Last engine error: ${lastErr.engine || 'none'}`,
    `Browser: ${navigator.userAgent}`,
  ].join('\n');
}
$('diagBtn').onclick = async () => {
  const d = $('diag');
  $('diagText').textContent = 'Checking…';
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  $('diagText').textContent = await diagText();
};
$('diagClose').onclick = () => { const d = $('diag'); if (d.close) d.close(); else d.removeAttribute('open'); };
$('diagCopy').onclick = () => {
  const t = $('diagText').textContent;
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Copied'), () => toast('Select the text and copy it.'));
};

// ---------------------------------------------------------------- offline
if ('serviceWorker' in navigator && env.secure) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e)));
}

drawGrid(); updateShareUi();
// Small hook for automated tests and debugging.
window.__scanner = { pages, addFiles, get pdf() { return ready.pdf; }, get cv() { return CV; }, engineReady, cam, zoom, setZoom };
})();
