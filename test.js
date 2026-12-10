// Node self-check for core.js.
// npm i @techstark/opencv-js@4.12.0-release.1   then   node test.js
const assert = require('assert');
const { orderQuad, detectQuad, warpQuad, docFilter, makePdf } = require('./core.js');

(async () => {
  let cv = require('@techstark/opencv-js');
  if (cv instanceof Promise) cv = await cv;
  else if (!cv.Mat) await new Promise(r => { cv.onRuntimeInitialized = r; });

  // orderQuad
  const q = orderQuad([{ x: 10, y: 90 }, { x: 90, y: 10 }, { x: 10, y: 10 }, { x: 90, y: 90 }]);
  assert.deepStrictEqual(q.map(p => [p.x, p.y]), [[10, 10], [90, 10], [90, 90], [10, 90]]);

  // detectQuad on a synthetic white page on a dark desk
  const W = 800, H = 600, src = new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(50, 40, 35, 255));
  const pts = [[200, 100], [600, 130], [580, 520], [180, 490]];
  const poly = cv.matFromArray(4, 1, cv.CV_32SC2, pts.flat()), vec = new cv.MatVector();
  vec.push_back(poly);
  cv.fillPoly(src, vec, new cv.Scalar(245, 245, 240, 255));
  const found = {}, d = detectQuad(cv, src, found);
  assert.ok(found.ok, 'page should be found');
  d.forEach((p, i) => assert.ok(Math.hypot(p.x - pts[i][0], p.y - pts[i][1]) < 15, `corner ${i} off: ${JSON.stringify(p)}`));

  // blank image -> not found, inset fallback
  const blank = new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(0, 0, 0, 255)), f2 = {};
  const fb = detectQuad(cv, blank, f2);
  assert.strictEqual(f2.ok, false);
  assert.strictEqual(fb[0].x, W * 0.05);

  // warp + filter
  const warped = warpQuad(cv, src, d);
  assert.ok(warped.cols > 350 && warped.rows > 350);
  const doc = docFilter(cv, warped);
  assert.strictEqual(doc.cols, warped.cols);
  [src, poly, vec, blank, warped, doc].forEach(m => m.delete());

  // makePdf: structure and xref offsets
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = Buffer.from(makePdf([{ jpg, w: 100, h: 140 }, { jpg, w: 140, h: 100 }])).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.strictEqual((pdf.match(/\/Type \/Page\b(?!s)/g) || []).length, 2);
  const xref = +pdf.match(/startxref\n(\d+)/)[1];
  assert.ok(pdf.slice(xref).startsWith('xref'));
  const offs = [...pdf.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map(m => +m[1]);
  offs.forEach((o, i) => assert.ok(pdf.slice(o).startsWith(`${i + 1} 0 obj`), `xref entry ${i + 1}`));

  // page orientation: one portrait scan (100x140) and one landscape scan (140x100)
  const P = '595.28 841.89', L = '841.89 595.28';
  const expect = { auto: [P, L], portrait: [P, P], landscape: [L, L] };
  for (const [mode, sizes] of Object.entries(expect)) {
    const doc = Buffer.from(makePdf([{ jpg, w: 100, h: 140 }, { jpg, w: 140, h: 100 }], mode)).toString('latin1');
    const boxes = [...doc.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(m => `${m[1]} ${m[2]}`);
    assert.deepStrictEqual(boxes, sizes, `${mode}: MediaBox`);
    const cms = [...doc.matchAll(/q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm/g)].map(m => m.slice(1).map(Number));
    cms.forEach(([w, h, x, y], i) => {
      const [PW, PH] = sizes[i].split(' ').map(Number), img = i ? [140, 100] : [100, 140];
      assert.ok(x >= -0.01 && y >= -0.01 && x + w <= PW + 0.01 && y + h <= PH + 0.01, `${mode} p${i + 1}: image inside page`);
      assert.ok(Math.abs(w / h - img[0] / img[1]) < 0.01, `${mode} p${i + 1}: not stretched`);
      assert.ok(Math.abs(w - PW) < 0.02 || Math.abs(h - PH) < 0.02, `${mode} p${i + 1}: fills one side`);
      assert.ok(Math.abs(x - (PW - w) / 2) < 0.02 && Math.abs(y - (PH - h) / 2) < 0.02, `${mode} p${i + 1}: centred`);
    });
  }

  console.log('core.js: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
