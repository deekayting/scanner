// Scanner core: edge detection, perspective warp, document filter, PDF writer.
// Loaded by index.html as a plain script, and required by test.js in Node.
function orderQuad(p) { // -> [tl, tr, br, bl]
  const s = p.map(q => q.x + q.y), d = p.map(q => q.y - q.x);
  const i = (arr, f) => arr.indexOf(f(...arr));
  return [p[i(s, Math.min)], p[i(d, Math.min)], p[i(s, Math.max)], p[i(d, Math.max)]];
}

// src: RGBA Mat. Returns 4 points in src pixels. If no page is found it returns
// a rectangle inset 5% from the edges; pass found={} to learn which case happened.
function detectQuad(cv, src, found) {
  const W = src.cols, H = src.rows, k = Math.min(1, 600 / Math.max(W, H));
  const sm = new cv.Mat(), g = new cv.Mat(), e = new cv.Mat(), cs = new cv.MatVector(), hi = new cv.Mat();
  const ker = cv.Mat.ones(3, 3, cv.CV_8U);
  let best = null;
  try {
    cv.resize(src, sm, new cv.Size(Math.round(W * k), Math.round(H * k)), 0, 0, cv.INTER_AREA);
    cv.cvtColor(sm, g, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(g, g, new cv.Size(5, 5), 0);
    cv.morphologyEx(g, g, cv.MORPH_CLOSE, ker, new cv.Point(-1, -1), 3); // wipe text so only the page edge remains
    cv.Canny(g, e, 40, 120);
    cv.dilate(e, e, ker);
    cv.findContours(e, cs, hi, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    const minA = sm.cols * sm.rows * 0.15;
    let bigA = 0, big = null;
    for (let i = 0; i < cs.size(); i++) {
      const c = cs.get(i), hull = new cv.Mat();
      cv.convexHull(c, hull);
      const a = cv.contourArea(hull);
      if (a > minA) {
        const ap = new cv.Mat();
        cv.approxPolyDP(hull, ap, 0.02 * cv.arcLength(hull, true), true);
        if (ap.rows === 4 && a > (best ? best.a : 0)) {
          best = { a, p: [0, 1, 2, 3].map(j => ({ x: ap.data32S[j * 2], y: ap.data32S[j * 2 + 1] })) };
        }
        ap.delete();
        if (a > bigA) { bigA = a; if (big) big.delete(); big = hull.clone(); }
      }
      hull.delete(); c.delete();
    }
    if (!best && big) { // no clean 4-corner shape: use the rotated box around the biggest outline
      const r = cv.minAreaRect(big), pts = cv.RotatedRect.points(r);
      best = { p: pts.map(q => ({ x: q.x, y: q.y })) };
    }
    if (big) big.delete();
  } finally { [sm, g, e, cs, hi, ker].forEach(m => m.delete()); }
  if (found) found.ok = !!best;
  if (!best) { const m = 0.05; return [{ x: W * m, y: H * m }, { x: W * (1 - m), y: H * m }, { x: W * (1 - m), y: H * (1 - m) }, { x: W * m, y: H * (1 - m) }]; }
  const q = orderQuad(best.p.map(q => ({ x: q.x / k, y: q.y / k })));
  const cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
  // pull 1% inward so the desk edge never shows as a dark border
  return q.map(p => ({ x: Math.min(W, Math.max(0, p.x + (cx - p.x) * 0.01)), y: Math.min(H, Math.max(0, p.y + (cy - p.y) * 0.01)) }));
}

function warpQuad(cv, src, q) { // q: [tl,tr,br,bl] -> flattened RGBA Mat
  const L = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const w = Math.max(1, Math.round(Math.max(L(q[0], q[1]), L(q[3], q[2])))), h = Math.max(1, Math.round(Math.max(L(q[0], q[3]), L(q[1], q[2]))));
  const a = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap(p => [p.x, p.y]));
  const b = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(a, b), out = new cv.Mat();
  cv.warpPerspective(src, out, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  [a, b, M].forEach(m => m.delete());
  return out;
}

function docFilter(cv, src) { // shadow removal: divide by the blurred paper colour, then stretch contrast
  const g = new cv.Mat(), bg = new cv.Mat(), out = new cv.Mat();
  const ker = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9));
  cv.cvtColor(src, g, cv.COLOR_RGBA2GRAY);
  cv.dilate(g, bg, ker);
  cv.medianBlur(bg, bg, 21);
  cv.divide(g, bg, g, 255);
  cv.normalize(g, g, 0, 255, cv.NORM_MINMAX);
  g.convertTo(g, -1, 1.6, -100); // darken ink, push paper to pure white
  cv.cvtColor(g, out, cv.COLOR_GRAY2RGBA);
  [g, bg, ker].forEach(m => m.delete());
  return out;
}

// A4 page size in points for one image. orientation: 'portrait' | 'landscape' | 'auto'
// (auto = landscape when the scan is wider than tall).
function pageSize(w, h, orientation) {
  const land = orientation === 'landscape' || (orientation !== 'portrait' && w > h);
  return land ? [841.89, 595.28] : [595.28, 841.89];
}

// pages: [{jpg: Uint8Array, w, h}] -> Uint8Array. Each image is centred and fitted
// (never stretched) on an A4 page of the chosen orientation.
function makePdf(pages, orientation = 'portrait') {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body, stream) => {
    offs[n] = len;
    put(`${n} 0 obj\n${body}\n`);
    if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
    put('endobj\n');
  };
  const n = pages.length;
  put('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((p, i) => {
    const [PW, PH] = pageSize(p.w, p.h, orientation);
    const id = 3 + i * 3, s = Math.min(PW / p.w, PH / p.h), w = p.w * s, h = p.h * s;
    const cs = enc.encode(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((PW - w) / 2).toFixed(2)} ${((PH - h) / 2).toFixed(2)} cm /Im Do Q`);
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    obj(id + 1, `<< /Length ${cs.length} >>`, cs);
    obj(id + 2, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>`, p.jpg);
  });
  const total = 3 + n * 3, x = len;
  put(`xref\n0 ${total}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
  put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0; for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}

if (typeof module !== 'undefined') module.exports = { orderQuad, detectQuad, warpQuad, docFilter, makePdf, pageSize };
