/* Nari's 보건관리 — 스캔본·사진 MSDS 글자 인식(OCR)
   - 글자가 없는(스캔한) PDF 쪽과 사진(JPG·PNG)을 이 컴퓨터 안에서 글자로 읽습니다. (파일을 밖으로 보내지 않음)
   - tesseract.js 와 한국어 글자 데이터를 처음 한 번 인터넷에서 내려받습니다(약 15MB). 이후에는 저장해 두고 씁니다.
   - 자주 틀리는 글자(H·P 코드, 흡입·배출 등)를 고치고, 유해·위험문구와 예방조치문구는 번호에 맞는 표준 문장으로 바꿉니다.
   - 확실하지 않은 줄은 표시해 두어 원본과 대조할 수 있게 합니다.  */
(function () {
  'use strict';
  const TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const MAX_SIDE = 3600, DPI = 300;
  let workerP = null, say = () => {};

  /* ---------- 엔진 준비 ---------- */
  function loadScript() {
    if (window.Tesseract) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = TESS_URL;
      s.onload = res; s.onerror = () => rej(new Error('글자 인식 프로그램을 내려받지 못했습니다. 인터넷 연결을 확인해 주세요.'));
      document.head.appendChild(s);
    });
  }
  function worker() {
    if (!workerP) workerP = (async () => {
      await loadScript();
      const w = await window.Tesseract.createWorker('kor+eng', 1, {
        logger: m => {
          if (m.status === 'recognizing text') say('글자 인식 중 ' + Math.round((m.progress || 0) * 100) + '%');
          else if (/load|init/i.test(m.status || '')) say('글자 인식 준비 중 (처음 한 번은 1~2분 걸릴 수 있어요)');
        }
      });
      await w.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
      return w;
    })().catch(e => { workerP = null; throw e; });
    return workerP;
  }

  /* ---------- 그림 준비 ---------- */
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  async function renderPdfPage(pg) {
    const v1 = pg.getViewport({ scale: 1 });
    const s = Math.min(DPI / 72, MAX_SIDE / Math.max(v1.width, v1.height));
    const vp = pg.getViewport({ scale: s }), c = mk(vp.width, vp.height), g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: g, viewport: vp }).promise;
    return { canvas: c, s, pageW: v1.width, pageH: v1.height };
  }
  async function renderImageFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const im = new Image(); im.src = url; await im.decode();
      const w = im.naturalWidth, h = im.naturalHeight;
      const sc = Math.min(MAX_SIDE / Math.max(w, h), Math.max(1, 2480 / w));   // 작은 사진은 A4 300dpi 폭까지 키우고, 너무 크면 줄임
      const c = mk(w * sc, h * sc), g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high';
      g.drawImage(im, 0, 0, c.width, c.height);
      const s = c.width / 595.28;                       // 사진은 A4 폭(595pt)으로 간주
      return { canvas: c, s, pageW: 595.28, pageH: c.height / s };
    } finally { URL.revokeObjectURL(url); }
  }
  /* 기울어진 사진·스캔 바로 세우기 (-5°~+5°, 줄 방향이 가장 또렷한 각도) */
  function deskew(src) {
    const f = Math.min(1, 1000 / src.width), w = Math.round(src.width * f), h = Math.round(src.height * f);
    const t = mk(w, h), tg = t.getContext('2d', { willReadFrequently: true });
    tg.drawImage(src, 0, 0, w, h);
    const d = tg.getImageData(0, 0, w, h).data, xs = [], ys = [];
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 330) { xs.push(x - w / 2); ys.push(y); } }
    if (xs.length < 500) return { canvas: src, angle: 0 };
    const score = a => { const r = a * Math.PI / 180, sn = Math.sin(r), cs = Math.cos(r), H = new Float64Array(h * 2 + 10); for (let k = 0; k < xs.length; k++) { const yy = Math.round(ys[k] * cs - xs[k] * sn + h / 2); if (yy >= 0 && yy < H.length) H[yy]++; } let v = 0; for (const c of H) v += c * c; return v; };
    let best = 0, bv = score(0);
    for (let a = -5; a <= 5.001; a += 0.25) { const v = score(a); if (v > bv) { bv = v; best = a; } }
    for (let a = best - 0.2; a <= best + 0.2001; a += 0.05) { const v = score(a); if (v > bv) { bv = v; best = a; } }
    if (Math.abs(best) < 0.4) return { canvas: src, angle: 0 };   // 아주 조금 기운 건 돌리지 않음(돌리면 글자가 흐려짐)
    const r = -best * Math.PI / 180, W = src.width, Hh = src.height;
    const nw = Math.ceil(Math.abs(W * Math.cos(r)) + Math.abs(Hh * Math.sin(r))), nh = Math.ceil(Math.abs(W * Math.sin(r)) + Math.abs(Hh * Math.cos(r)));
    const c = mk(nw, nh), g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, nw, nh); g.imageSmoothingQuality = 'high';
    g.translate(nw / 2, nh / 2); g.rotate(r); g.drawImage(src, -W / 2, -Hh / 2);
    return { canvas: c, angle: best };
  }
  /* 흑백으로 바꿔 글자를 또렷하게 (옅은 색 띠 제목도 읽히도록) */
  function binarize(src) {
    const w = src.width, h = src.height, c = mk(w, h), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, w, h), p = d.data, hist = new Uint32Array(256), gray = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < p.length; i += 4, j++) { const v = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; gray[j] = v; hist[v]++; }
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sB = 0, wB = 0, best = 0, otsu = 128; const tot = w * h;
    for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = tot - wB; if (!wF) break; sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; otsu = t; } }
    const th = Math.min(190, Math.max(145, otsu + 25));   // 흐린 사진도 글자 획이 끊기지 않도록 조금 높게
    for (let i = 0, j = 0; i < p.length; i += 4, j++) { const v = gray[j] > th ? 255 : 0; p[i] = p[i + 1] = p[i + 2] = v; p[i + 3] = 255; }
    g.putImageData(d, 0, 0);
    return c;
  }
  function inkRatio(c) {   // 쪽을 작게 줄여서(평균) 글자 흔적이 있는지 봄 — 가는 글자도 놓치지 않도록
    const w = 300, h = Math.max(1, Math.round(c.height * 300 / c.width)), t = mk(w, h), g = t.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(c, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data; let ink = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 690) ink++;
    return ink / (w * h);
  }

  /* ---------- GHS 그림문자(빨간 마름모) 찾기 ---------- */
  function pictos(canvas, s, Pict) {
    if (!Pict) return [];
    const g = canvas.getContext('2d', { willReadFrequently: true }), W = canvas.width, H = canvas.height;
    const d = g.getImageData(0, 0, W, H).data, st = Math.max(1, Math.round(s / 2)), gw = Math.ceil(W / st), gh = Math.ceil(H / st);
    const red = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = ((y * st) * W + x * st) * 4, r = d[i], gg = d[i + 1], b = d[i + 2]; if (r > 140 && r - gg > 60 && r - b > 50) red[y * gw + x] = 1; }
    const seen = new Uint8Array(gw * gh), out = [], q = new Int32Array(gw * gh);
    for (let k = 0; k < red.length; k++) {
      if (!red[k] || seen[k]) continue;
      let qh = 0, qt = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0; q[qt++] = k; seen[k] = 1;
      while (qh < qt) {
        const c = q[qh++], cx = c % gw, cy = (c / gw) | 0; n++;
        if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const nk = ny * gw + nx; if (red[nk] && !seen[nk]) { seen[nk] = 1; q[qt++] = nk; }
        }
      }
      const bw = (x1 - x0 + 1) * st / s, bh = (y1 - y0 + 1) * st / s;      // pt 단위
      const fill = n / ((x1 - x0 + 1) * (y1 - y0 + 1)), ar = bw / bh;
      if (bw < 14 || bh < 14 || bw > 130 || bh > 130 || ar < 0.75 || ar > 1.33 || fill > 0.6 || fill < 0.04) continue;
      const m = 1;  // 1pt 여백
      const bb = [Math.max(0, x0 * st / s - m), Math.max(0, y0 * st / s - m), Math.min(W / s, (x1 + 1) * st / s + m), Math.min(H / s, (y1 + 1) * st / s + m)];
      const cw = Math.max(1, Math.round((bb[2] - bb[0]) * 2)), ch = Math.max(1, Math.round((bb[3] - bb[1]) * 2));
      const cc = mk(cw, ch), cg = cc.getContext('2d', { willReadFrequently: true });
      cg.fillStyle = '#fff'; cg.fillRect(0, 0, cw, ch);
      cg.drawImage(canvas, bb[0] * s, bb[1] * s, (bb[2] - bb[0]) * s, (bb[3] - bb[1]) * s, 0, 0, cw, ch);
      const id = cg.getImageData(0, 0, cw, ch);
      out.push({ bbox: bb, img: Pict.fromRGBA(id.width, id.height, id.data) });
    }
    return out.sort((a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0]);
  }

  /* ---------- 글자 고치기 ---------- */
  let STD = null;   // 번호 → 표준 한국어 문장 (경고표지 번역 사전에서)
  function std() {
    if (STD) return STD;
    STD = {};
    try {
      const el = document.getElementById('dictjson');
      if (el) { const j = JSON.parse(el.textContent); for (const g of ['H', 'P']) for (const k in (j[g] || {})) if (j[g][k] && j[g][k].ko) STD[k] = j[g][k].ko; }
    } catch (e) {}
    return STD;
  }
  const validH = n => (n >= 200 && n <= 290) || (n >= 300 && n <= 373) || (n >= 400 && n <= 420);
  const validP = n => (n >= 101 && n <= 103) || (n >= 201 && n <= 284) || (n >= 301 && n <= 391) || (n >= 401 && n <= 422) || (n >= 501 && n <= 503);
  const WORD_FIX = [
    [/흠입|흘입|흡임/g, '흡입'], [/호흠/g, '호흡'], [/누줄/g, '누출'], [/배줄/g, '배출'], [/\/흉\//g, '/흄/'], [/흉반/g, '홍반'],
    [/(의료|응급|보호|예방|안전)(조지|소치|조시|조처)/g, '$1조치'], [/셋어/g, '씻어'], [/써내시오/g, '씻어내시오'], [/적절핸/g, '적절한'],
    [/착룡|작용하시오/g, m => m === '착룡' ? '착용' : '착용하시오'], [/조치\/조언/g, '조치/조언'], [/환기가잘/g, '환기가 잘']
  ];
  const WHITE = /^(CAS|No\.?|MSDS|NFPA|TWA|STEL|TLV|ppm|ppb|mg|kg|m3|mg\/m3|mg\/kg|mg\/L|pH|LD50|LC50|EC50|ACGIH|OSHA|NIOSH|IARC|GHS|UN|IMDG|IATA|ADR|RID|KOSHA|OECD|EU|USA|N\/A|NA|ND|GHS0\d|Water|°C|PVC|NBR|EPA|BCF|Koc|log|Kow|Pow|ATE)$/i;
  const junk = t => /[\[\]|{}]/.test(t) || (/^[A-Za-z][A-Za-z\[\]().,;']{2,}$/.test(t) && !WHITE.test(t) && (/[A-Z]{2,}[a-z]/.test(t) || /[a-z][A-Z]/.test(t) || /(lo|Io|jo|IO|LO)$/.test(t)));
  const hangul = s => (s.match(/[가-힣]/g) || []).length;

  /* 한 줄(또는 칸) 글자 고치기 */
  const TITLES = ['', '화학제품과 회사에 관한 정보', '유해성·위험성', '구성성분의 명칭 및 함유량', '응급조치 요령', '폭발·화재시 대처방법', '누출 사고시 대처방법', '취급 및 저장방법', '노출방지 및 개인보호구', '물리화학적 특성', '안정성 및 반응성', '독성에 관한 정보', '환경에 미치는 영향', '폐기시 주의사항', '운송에 필요한 정보', '법적 규제현황', '그 밖의 참고사항'];
  /* MSDS 1~16항 제목 줄이면 "N. 제목" 으로 바로잡기 (색 띠 제목의 번호가 잘 깨짐) */
  function headFix(t) {
    t = t.trim();
    if (/^[가-하]\s*[.．]/.test(t)) return null;
    const m = /^([^가-힣]{0,6}?)(\d{1,2})?\s*[.．,:]?\s*([가-힣].*)$/.exec(t);
    if (!m) return null;
    const rest = m[3], hz = rest.replace(/[^가-힣]/g, '');
    if (hz.length < 2 || hz.length > 22 || /[A-Za-z]{3,}/.test(rest)) return null;
    let best = 0, bn = 0;
    for (let n = 1; n <= 16; n++) { const v = sim(hz, TITLES[n]); if (v > best) { best = v; bn = n; } }
    const num = m[2] ? +m[2] : 0;
    if (!bn || hz.length > TITLES[bn].replace(/[^가-힣]/g, '').length + 5) return null;
    if (best >= 0.55 && (num === bn || (!num && (m[1].trim() || hz.length <= TITLES[bn].replace(/[^가-힣]/g, '').length + 1)))) return bn + '. ' + TITLES[bn];
    if (num === bn && best >= 0.35) return bn + '. ' + TITLES[bn];
    return null;
  }
  function fixText(t) {
    let x = t;
    // 하위 항목 "다 흡입했을 때" → "다. 흡입했을 때",  "Of, 기타" → "마. 기타"
    if (x.length <= 40) x = x.replace(/^([가나다라마바사])\s+(?=[가-힣])/, '$1. ').replace(/^(?:Of|0f|OF|of)[,.]\s*(?=[가-힣])/, '마. ');
    x = x.replace(/(^|\s)([가-힣](?:\s[가-힣]){2,})(?=\s|$)/g, (m, a, run) => a + run.replace(/\s/g, ''));   // "의 료 조 지" → "의료조지"
    x = x.replace(/(^|[^A-Za-z0-9])(?:[1lI|!H]|11|1l|Il|lI|I1|l1|H1|HI|\|1)\s?([2-4]\d\d)(?=\s*[:;：])/g, (m, a, d) => validH(+d) ? a + 'H' + d : m);
    x = x.replace(/(^|[^A-Za-z0-9+])[0OoPp『「」』\[ㅁ|D]\s?([1-5]\d\d)((?:\s*\+\s*[P0O『]?\s?\d{3})*)(?=\s*[:;：])/g,
      (m, a, d, rest) => validP(+d) ? a + 'P' + d + rest.replace(/\s/g, '').replace(/\+[P0O『]?(\d{3})/g, '+P$1') : m);
    x = x.replace(/([HP]\d{3}(?:\+P\d{3})*)\s*[;：]/g, '$1 :');
    for (const [a, b] of WORD_FIX) x = x.replace(a, b);
    // 조사가 떨어져 읽힌 것 붙이기: "공기 가 있는" → "공기가 있는"
    x = x.replace(/([가-힣])\s(가|를|을|이|의|에|는|은|로|와|과|도|면)(?=\s|$|[.,])/g, '$1$2');
    // 한 글자가 떨어져 읽힌 것 붙이기: "피 부에" → "피부에" (홀로 쓰이는 말·단위는 그대로)
    x = x.replace(/(^|\s)([가-힣])\s(?=[가-힣]{2,})/g, (m, a, c) => /[및등또더각이그수것때중후전시내외약총본해위물눈안곳몇한두세네첫새온저분초년월일회개번명층차종항조호]/.test(c) ? m : a + c);
    x = x.replace(/([가-힣]{2,})\s([가-힣])(?=\s*[(（]|\s*$)/g, (m, a, c) => /[및등또더각이그수것때중후전시내외약총본해위물눈안곳몇한두세네첫새온저분초년월일회개번명층차종항조호]/.test(c) ? m : a + c);   // "삼강화 성(주)"
    x = x.replace(/(\d)\s+(분|초|시간|개월|%|℃|°C|ppm|mg)/g, '$1$2');
    // 구성성분 표 제목: "625 번 호" → "CAS 번호", "함유량(0)" → "함유량(%)"
    x = x.replace(/(^|\s)CA[S5$][A-Z가-힣]{1,5}:?(?=\s|$)/g, '$1CAS 번호');
    x = x.replace(/(^|\s)(?!UN\b)[0-9CASGO$€ㅇ]{2,4}\s*번\s*호/gi, '$1CAS 번호').replace(/(^|\s)CAS\s*No\s*[.,]?/gi, '$1CAS No.')
      .replace(/함\s*유\s*량\s*\(\s*(?:0|o|O|9|96|9%|%|°)\s*\)/g, '함유량(%)');
    // MSDS 에 자주 나오는 말 사이에 영문 조각이 낀 경우
    const J = '[^\\s가-힣]';
    x = x.replace(new RegExp('물질과\\s+' + J + '{1,6}\\s+즉시', 'g'), '물질과 접촉시 즉시')
      .replace(new RegExp('(눈|피부)에\\s+' + J + '{1,6}\\s*했을\\s*때', 'g'), '$1에 접촉했을 때')
      .replace(new RegExp('긴급\\s+' + J + '{2,8}\\s+받으시오', 'g'), '긴급 의료조치를 받으시오')
      .replace(new RegExp('철저히\\s+' + J + '{3,10}\\.?\\s*$'), '철저히 씻으시오.')
      .replace(new RegExp('곳으로\\s+' + J + '{3,10}\\.?\\s*$'), '곳으로 옮기시오');
    // "물로 눈을 MOILHALo" 처럼 끝이 영문으로 깨진 '씻어내시오'
    x = x.replace(/([을를로])\s+(\S{3,12})\s*$/, (m, a, j) => /^[A-Za-z\[\]()|}{;,.'!]{3,12}$/.test(j) && !WHITE.test(j) && /물|비누/.test(x) ? a + ' 씻어내시오' : m);
    return x;
  }
  function sim(a, b) {   // 한글 두 글자 묶음 기준 닮은 정도 (0~1)
    const bg = s => { const t = s.replace(/[^가-힣]/g, ''), o = new Map(); for (let i = 0; i < t.length - 1; i++) { const k = t.slice(i, i + 2); o.set(k, (o.get(k) || 0) + 1); } return o; };
    const A = bg(a), B = bg(b); let n = 0, na = 0, nb = 0;
    for (const v of A.values()) na += v; for (const v of B.values()) nb += v;
    for (const [k, v] of A) n += Math.min(v, B.get(k) || 0);
    return na + nb ? 2 * n / (na + nb) : 0;
  }
  const codeKey = c => c.replace(/:$/, '').replace(/\+(\d)/g, '+P$1');

  /* OCR 결과(줄 목록) → PDF 글자 조각과 같은 모양(items).  k = 화면 1px 이 몇 pt 인지(A4 폭 기준으로 맞춤) */
  function linesToItems(lines, k, pageH) {
    const items = [], flagged = [], S = std();
    let lastStd = null;
    lines = lines.filter(l => l.words && l.words.length).sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
    for (const ln of lines) {
      const ws = ln.words.filter(w => (w.text || '').trim() && !/^[|\[\]\/\\_—–-]+$/.test(w.text.trim())).sort((a, b) => a.bbox.x0 - b.bbox.x0);   // 표 테두리 선 조각은 버림
      if (!ws.length) continue;
      const hs = ws.map(w => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b), h = Math.max(4, hs[hs.length >> 1]);
      // 글자 사이 간격으로 붙여 쓰기/띄어 쓰기/칸 나누기
      const segs = []; let cur = null;
      for (const w of ws) {
        const t = w.text.trim();
        if (!cur) { cur = { x0: w.bbox.x0, x1: w.bbox.x1, t }; continue; }
        const gap = w.bbox.x0 - cur.x1;
        if (gap > 1.6 * h) { segs.push(cur); cur = { x0: w.bbox.x0, x1: w.bbox.x1, t }; continue; }
        const joinTight = gap < 0.22 * h && /[가-힣]$/.test(cur.t) && /^[가-힣]/.test(t);
        cur.t += (joinTight ? '' : ' ') + t; cur.x1 = Math.max(cur.x1, w.bbox.x1);
      }
      segs.push(cur);
      for (const g of segs) g.t = fixText(g.t);
      const base = ln.baseline && ln.baseline.has_baseline !== false && ln.baseline.y0 != null ? (ln.baseline.y0 + ln.baseline.y1) / 2 : Math.max(...ws.map(w => w.bbox.y1));
      const size = Math.max(5, Math.min(20, h * k * 0.95)), y = pageH - base * k;
      const push = (str, x0, x1) => items.push({ str, x: x0 * k, y, w: Math.max(1, (x1 - x0) * k), size, h: size });
      // 유해·위험문구 / 예방조치문구 줄 → 번호에 맞는 표준 문장
      const all = segs.map(g => g.t).join(' ');
      const hd = headFix(all);
      if (hd) { push(hd, segs[0].x0, segs[segs.length - 1].x1); lastStd = null; continue; }
      const m = /^(.{0,8}?)(H\d{3}[A-Za-z]{0,2}|P\d{3}(?:\+P\d{3})*)\s*:\s*(.*)$/.exec(all);
      if (m) {
        const key = codeKey(m[2]), st = S[key];
        if (st && sim(m[3], st) >= 0.4) {
          const x0 = segs[0].x0, x1 = segs[segs.length - 1].x1;
          push((m[1] ? m[1] + ' ' : '') + m[2] + ' : ' + st, x0, Math.max(x1, x0 + (st.length + 8) * size * 0.9 / k));
          lastStd = st.replace(/[^가-힣]/g, '');
          continue;
        }
        lastStd = null;
      } else if (lastStd) {
        const hz = all.replace(/[^가-힣]/g, '');   // 앞 표준 문장의 줄바꿈된 뒷부분이면 버림
        if (hz && hz.length <= 30 && (lastStd.includes(hz) || sim(hz, lastStd.slice(-hz.length - 4)) >= 0.6)) { lastStd = null; continue; }
        lastStd = null;
      }
      if (API.suspicious(all)) flagged.push(all);
      for (const g of segs) push(g.t, g.x0, g.x1);
    }
    return { items, flagged };
  }

  function normLines(data) {
    if (data.lines && data.lines.length) return data.lines.map(l => ({ bbox: l.bbox, baseline: l.baseline, words: l.words || [] }));
    const out = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) out.push({ bbox: l.bbox, baseline: l.baseline, words: l.words || [] });
    if (out.length) return out;
    const m = new Map();   // 줄 정보가 없으면 단어를 높이로 묶음
    for (const w of data.words || []) { const k = w.line && w.line.bbox ? JSON.stringify(w.line.bbox) : Math.round(w.bbox.y1 / 12); if (!m.has(k)) m.set(k, { bbox: { ...(w.line && w.line.bbox || w.bbox) }, words: [] }); m.get(k).words.push(w); }
    return [...m.values()];
  }

  /* 한 쪽(그림) 읽기 → { items, pageW, pageH, images, flagged } */
  async function readCanvas(r, opt) {
    const w = await worker();
    const dk = deskew(r.canvas);
    if (dk.angle) { r = Object.assign({}, r, { canvas: dk.canvas, pageW: dk.canvas.width / r.s, pageH: dk.canvas.height / r.s }); }
    const bin = binarize(r.canvas);
    const res = await w.recognize(bin);
    const u = 595.28 / r.pageW, k = u / r.s, pageH = r.pageH * u;     // 쪽 크기를 A4 폭(595pt)에 맞춤
    const { items, flagged } = linesToItems(normLines(res.data || {}), k, pageH);
    const images = opt && opt.Pict ? pictos(r.canvas, 1 / k, opt.Pict) : [];
    return { items, pageW: 595.28, pageH, images, flagged };
  }

  /* PDF 한 쪽에 글자가 거의 없거나 깨져 있으면 글자 인식이 필요 */
  function needs(textItems) {
    const t = (textItems || []).map(i => i.str || '').join('');
    const nonsp = t.replace(/\s/g, '').length;
    if (nonsp < 40) return true;
    const ok = (t.match(/[가-힣A-Za-z0-9]/g) || []).length;
    return ok / nonsp < 0.5;   // 글꼴이 깨져 이상한 기호만 나오는 경우
  }

  const API = {
    setStatus(fn) { say = typeof fn === 'function' ? fn : () => {}; },
    needs,
    async pdfPage(pg, opt) {
      const r = await renderPdfPage(pg);
      if (inkRatio(r.canvas) < 0.003) return { items: [], pageW: 595.28, pageH: r.pageH * 595.28 / r.pageW, images: [], flagged: [] };
      return readCanvas(r, opt);
    },
    async imageFile(file, opt) { return readCanvas(await renderImageFile(file), opt); },
    /* 글자가 깨졌을 수 있는 문장인지 (영문 조각이 한글 문장 사이에 끼어 있음) */
    suspicious(t) {
      const toks = String(t || '').split(/\s+/).filter(Boolean);
      return hangul(t) >= 4 && (/[가-힣][A-Za-z]|[A-Za-z][가-힣]/.test(t.replace(/\b(?:pH|mg|kg|ppm|MSDS|CAS|No)\b/g, '')) || /([가-힣])\1([가-힣])\2/.test(t) || toks.some((x, i) => junk(x) || (/^[A-Za-z]{2,4}\]?$/.test(x) && !WHITE.test(x) && /[가-힣]/.test(toks[i - 1] || '') && /[가-힣]/.test(toks[i + 1] || ''))));
    },
    /* 구성성분 표 제목줄(CAS)이 깨져 안 읽혔으면, CAS 번호가 있는 첫 줄 위에 제목줄을 만들어 넣음 (MSDS 대장용) */
    addCasHeader(items) {
      const CASX = /^\d{2,7}-\d{2}-\d$/;
      const cas = items.filter(i => CASX.test((i.str || '').trim()));
      if (!cas.length) return items;
      const top = cas.reduce((a, b) => b.y > a.y ? b : a);
      if (items.some(i => /CAS/i.test(i.str) && i.y > top.y && i.y - top.y < 80)) return items;
      const row = items.filter(i => Math.abs(i.y - top.y) < 3).sort((a, b) => a.x - b.x);
      const size = top.size || top.h || 10, y = top.y + size * 1.8, out = items.slice();
      row.forEach((r, j) => {
        const t = (r.str || '').trim();
        const name = CASX.test(t) ? 'CAS 번호' : (r.x > top.x && /\d/.test(t)) ? '함유량(%)' : j === 0 ? '화학물질명' : '';
        if (name) out.push({ str: name, x: r.x, y, w: Math.max(r.w, size * name.length * 0.8), size, h: size });
      });
      return out;
    },
    isImage: f => /^image\//.test(f.type || '') || /\.(jpe?g|png|bmp|gif|webp|heic|heif)$/i.test(f.name || ''),
    _test: { fixText, linesToItems, sim, junk }
  };
  window.NariOCR = API;
})();
