// ペンタコード アプリ画面
{
const $ = id => document.getElementById(id);
const PCT = { L: 7, M: 15, Q: 25, H: 30 };
let lv = 'M', sym = null;

// ---- タブ ----
function route() {
  const h = location.hash === '#make' ? 'make' : 'read';
  for (const k of ['make', 'read']) {
    $('v-' + k).classList.toggle('on', k === h);
    if (k === h) $('t-' + k).setAttribute('aria-current', 'page'); else $('t-' + k).removeAttribute('aria-current');
  }
  if (h !== 'read') stopCam();
}
addEventListener('hashchange', route); route();

// ---- 作る ----
$('seg').innerHTML = Object.keys(PCT).map(k => `<button type="button" data-l="${k}" aria-pressed="${k === lv}">${k}<small>約${PCT[k]}%</small></button>`).join('');
$('seg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; lv = b.dataset.l; for (const x of $('seg').children) x.setAttribute('aria-pressed', x === b); make(); });

function grayToCanvas(cv, g, S) {
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d'), im = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) { const v = g[i]; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  ctx.putImageData(im, 0, 0);
}
function setMsg(el, t, cls) { el.textContent = t; el.className = 'msg' + (cls ? ' ' + cls : ''); }
function make() {
  const text = $('txt').value; setMsg($('mmsg'), '');
  if (!text) { $('stats').innerHTML = ''; setMsg($('mmsg'), '文字を入れてください'); return; }
  sym = encodeSymbol(text, lv);
  if (!sym) { setMsg($('mmsg'), `長すぎます（レベル${lv}の上限は${layout(43, lv).data - 1}バイト、今は${new TextEncoder().encode(text).length}バイト）`, 'ng'); return; }
  const r = renderGray(sym, 10, 3); grayToCanvas($('cv'), r.data, r.S);
  const L = sym.L;
  $('stats').innerHTML = [
    [`${L.N}×${L.N}`, 'サイズ（マス）'],
    [`${sym.bytes} / ${L.data - 1}`, '使用 / 最大（バイト）'],
    [`${L.ec / 2}語`, `訂正できる誤り（全${L.total}語中）`],
    [`${Math.round(L.cells.length / (L.N * L.N) * 100)}%`, 'データに使えるマスの割合'],
  ].map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('');
}
$('txt').addEventListener('input', make); make();

$('save').addEventListener('click', () => {
  if (!sym) return;
  const r = renderGray(sym, 24, 3), c = document.createElement('canvas'); grayToCanvas(c, r.data, r.S);
  c.toBlob(async blob => {
    const file = new File([blob], 'penta-code.png', { type: 'image/png' });
    // スマホは共有メニュー（「画像を保存」）、PCはダウンロード
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) {} return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'penta-code.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/png');
});

$('selftest').addEventListener('click', () => {
  if (!sym) return;
  const W = 720, c = document.createElement('canvas'); c.width = c.height = W;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#ddd'; ctx.fillRect(0, 0, W, W);
  const ang = Math.random() * Math.PI * 2;
  ctx.translate(W / 2, W / 2); ctx.rotate(ang); ctx.transform(1, 0, 0.12, 0.9, 0, 0);
  const s = W * 0.55; ctx.drawImage($('cv'), -s / 2, -s / 2, s, s);
  const r = decodeCanvas(c), deg = Math.round(ang * 180 / Math.PI);
  if (r.text === $('txt').value) setMsg($('mmsg'), `${deg}°回転・斜めにゆがめた画像から読み取れました`, 'ok');
  else setMsg($('mmsg'), `${deg}°回転の画像で読み取りに失敗しました`, 'ng');
});

// ---- 読む ----
function toGray(ctx, W, H) {
  const d = ctx.getImageData(0, 0, W, H).data, g = new Uint8ClampedArray(W * H);
  for (let i = 0; i < W * H; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
  return g;
}
function decodeCanvas(c) { return decodeImage(toGray(c.getContext('2d'), c.width, c.height), c.width, c.height); }

let stream = null, timer = 0, busy = false, paused = false, lastText = '';
const work = document.createElement('canvas'), wctx = work.getContext('2d', { willReadFrequently: true });

async function startCam() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setMsg($('rmsg'), 'このブラウザではカメラを使えません。HTTPSのページで開いているか確認してください。', 'ng'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
  } catch (e) { setMsg($('rmsg'), 'カメラを起動できませんでした。ブラウザの設定でカメラの使用を許可してください。', 'ng'); return; }
  const v = $('video'); v.srcObject = stream; await v.play();
  $('startbox').hidden = true; $('frame').hidden = false; paused = false;
  setMsg($('rmsg'), 'コードを探しています…');
  timer = setInterval(scan, 180);
}
function stopCam() {
  clearInterval(timer); timer = 0;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  $('startbox').hidden = false; $('frame').hidden = true;
  const ov = $('ov'); ov.getContext('2d').clearRect(0, 0, ov.width, ov.height);
}
$('start').addEventListener('click', startCam);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCam(); });

function scan() {
  const v = $('video');
  if (busy || paused || !v.videoWidth) return;
  busy = true;
  const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
  const W = work.width = Math.round(v.videoWidth * k), H = work.height = Math.round(v.videoHeight * k);
  wctx.drawImage(v, 0, 0, W, H);
  const r = decodeImage(toGray(wctx, W, H), W, H);
  drawOverlay(r, W, H);
  if (r.text != null) {
    paused = true;
    if (navigator.vibrate) navigator.vibrate(80);
    showResult(r);
  }
  busy = false;
}
// 映像（object-fit:cover）上に検出した形を描く
function drawOverlay(r, W, H) {
  const ov = $('ov'), box = ov.getBoundingClientRect();
  ov.width = box.width * devicePixelRatio; ov.height = box.height * devicePixelRatio;
  const ctx = ov.getContext('2d'); ctx.clearRect(0, 0, ov.width, ov.height);
  const s = Math.max(ov.width / W, ov.height / H), ox = (ov.width - W * s) / 2, oy = (ov.height - H * s) / 2;
  const polys = r.text != null ? [r.poly] : (r.cands || []);
  ctx.lineWidth = 4 * devicePixelRatio; ctx.strokeStyle = r.text != null ? '#16c172' : '#f5a623';
  for (const p of polys) { ctx.beginPath(); p.forEach((q, i) => { const x = ox + q[0] * s, y = oy + q[1] * s; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.stroke(); }
}
function showResult(r) {
  setMsg($('rmsg'), '読み取りました', 'ok');
  const box = $('res'); box.hidden = false; box.innerHTML = '';
  const t = document.createElement('div'); t.className = 'txt'; t.textContent = r.text; box.append(t);
  const row = document.createElement('div'); row.className = 'row';
  if (/^https?:\/\//.test(r.text)) { const a = document.createElement('a'); a.href = r.text; a.textContent = 'リンクを開く'; a.rel = 'noopener'; a.target = '_blank'; a.className = 'btn p'; a.style.cssText = 'display:inline-flex;align-items:center;text-decoration:none;color:#fff'; row.append(a); }
  const cp = document.createElement('button'); cp.className = 'btn'; cp.textContent = 'コピー';
  cp.onclick = async () => { try { await navigator.clipboard.writeText(r.text); cp.textContent = 'コピーしました'; } catch (e) { cp.textContent = 'コピーできませんでした'; } };
  row.append(cp);
  if (stream) { const again = document.createElement('button'); again.className = 'btn'; again.textContent = '続けて読む'; again.onclick = () => { box.hidden = true; paused = false; setMsg($('rmsg'), 'コードを探しています…'); }; row.append(again); }
  const info = document.createElement('p'); info.className = 'note';
  info.textContent = `${r.N}×${r.N}・レベル${r.lv}・訂正した語数 ${r.fixed}${r.mirror ? '・裏返し画像' : ''}`;
  box.append(row, info);
}

$('photo').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  stopCam(); setMsg($('rmsg'), '読み取り中…'); $('res').hidden = true;
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => setTimeout(() => {
    let r = null;
    for (const m of [1000, 700, 1400]) {
      const k = Math.min(1, m / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      r = decodeCanvas(c); if (r.text != null) break;
    }
    URL.revokeObjectURL(url);
    if (r.text != null) showResult(r);
    else setMsg($('rmsg'), (r.cands && r.cands.length) ? '形は見つかりましたが、中身を読めませんでした。近づいてピントを合わせて撮ってください。' : 'コードが見つかりませんでした。全体と白い余白が入るように撮ってください。', 'ng');
    e.target.value = '';
  }, 30);
  img.src = url;
});

// ---- オフライン対応 ----
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
