/* Nari's 보건관리 — 클라우드 동기화 본체 (Firebase Firestore). 보통은 고칠 필요 없음.
   저장 위치: users/{로그인한 사람 UID}/items/{항목}  (큰 값은 items/{항목}/parts 로 나눠 저장)
   충돌 시: 클라우드의 더 새로운 값을 쓰고, 이 컴퓨터의 값은 users/{UID}/backups 에 따로 보관 */
import { fb, configured, currentUser } from './nari-firebase.js';

const N = window.__nari;
const STATE_KEY = '__nari_sync';
const CHUNK = 200000;           // 한 문서에 넣는 글자 수 (Firestore 문서 1MiB 제한 대비)
const PARTS_PER_BATCH = 8;

/* ---------- 작은 도구들 ---------- */
const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length.toString(36); };
const docId = id => 'i_' + encodeURIComponent(id).replace(/\./g, '%2E');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const loadState = () => { try { return JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch (e) { return null; } };
const quietLS = fn => { N.quiet++; try { return fn(); } finally { N.quiet--; } };
let S = null;
const saveState = () => quietLS(() => localStorage.setItem(STATE_KEY, JSON.stringify(S)));

/* ---------- IndexedDB 읽기/쓰기 (서류 파일) ---------- */
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const enc = v => JSON.stringify(v, function (k, x) {
  const raw = this[k];
  if (raw instanceof ArrayBuffer) return { __nb: 'ab', d: b64(new Uint8Array(raw)) };
  if (ArrayBuffer.isView(raw)) return { __nb: 'u8', d: b64(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)) };
  if (raw instanceof Date) return { __nd: raw.toISOString() };
  return x;
});
const dec = s => JSON.parse(s, (k, x) => {
  if (x && typeof x === 'object' && x.__nb) { const u = unb64(x.d); return x.__nb === 'ab' ? u.buffer : u; }
  if (x && typeof x === 'object' && x.__nd) return new Date(x.__nd);
  return x;
});
const idbCfg = id => { const m = /^idb:([^/]+)\/([^/]+)\/(.*)$/.exec(id); if (!m) return null; const w = N.IDB.find(w => w.db === m[1] && w.store === m[2]); return w ? { w, key: m[3] } : null; };
const idbOpen = w => new Promise((res, rej) => {
  const r = indexedDB.open(w.db, w.version || 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(w.store)) r.result.createObjectStore(w.store); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => { const r2 = indexedDB.open(w.db); r2.onsuccess = () => res(r2.result); r2.onerror = () => rej(r2.error); };
});
async function idbTx(w, mode, fn) {
  const db = await idbOpen(w);
  try {
    if (!db.objectStoreNames.contains(w.store)) return undefined;
    return await new Promise((res, rej) => {
      const t = db.transaction(w.store, mode); N.own.add(t);
      let out; const r = fn(t.objectStore(w.store)); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  } finally { db.close(); }
}
const idbKeys = async w => ((await idbTx(w, 'readonly', os => os.getAllKeys())) || []).filter(k => typeof k === 'string' || typeof k === 'number');

/* ---------- 이 컴퓨터의 값 읽기/쓰기 ---------- */
async function localValue(id) {
  if (id.startsWith('ls:')) return localStorage.getItem(id.slice(3));
  const c = idbCfg(id); if (!c) return null;
  const v = await idbTx(c.w, 'readonly', os => os.get(c.key));
  return v === undefined || v === null ? null : enc(v);
}
async function setLocal(id, val) {
  if (id.startsWith('ls:')) { quietLS(() => val === null ? localStorage.removeItem(id.slice(3)) : localStorage.setItem(id.slice(3), val)); return; }
  const c = idbCfg(id); if (!c) return;
  await idbTx(c.w, 'readwrite', os => val === null ? os.delete(c.key) : os.put(dec(val), c.key));
}
async function localIds() {
  const ids = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k != null && !N.skipKey(k)) ids.push('ls:' + k); }
  for (const w of N.IDB) { try { for (const k of await idbKeys(w)) ids.push('idb:' + w.db + '/' + w.store + '/' + k); } catch (e) {} }
  return ids;
}

/* ---------- 클라우드 읽기/쓰기 ---------- */
let FB, uid;
const itemsCol = () => FB.F.collection(FB.db, 'users', uid, 'items');
const itemRef = id => FB.F.doc(FB.db, 'users', uid, 'items', docId(id));

async function readRemote(ref, r) {
  if (r.del) return null;
  if (!r.n) return r.v ?? '';
  const parts = await Promise.all(Array.from({ length: r.n }, (_, i) => FB.F.getDoc(FB.F.doc(ref, 'parts', r.ver + '_' + i))));
  if (parts.some(p => !p.exists())) throw new Error('클라우드 기록 조각이 없습니다: ' + r.k);
  return parts.map(p => p.data().d).join('');
}
async function writeChunked(ref, meta, val, old) {
  const chunks = [];
  if (val !== null) for (let i = 0; i < val.length; i += CHUNK) chunks.push(val.slice(i, i + CHUNK));
  const data = Object.assign({}, meta, { del: val === null, n: chunks.length > 1 ? chunks.length : 0, v: chunks.length === 1 ? chunks[0] : (val === null ? null : '') });
  if (chunks.length > 1) {
    for (let i = 0; i < chunks.length; i += PARTS_PER_BATCH) {
      const b = FB.F.writeBatch(FB.db);
      chunks.slice(i, i + PARTS_PER_BATCH).forEach((d, j) => b.set(FB.F.doc(ref, 'parts', meta.ver + '_' + (i + j)), { d }));
      await b.commit();
    }
  }
  const b = FB.F.writeBatch(FB.db);
  b.set(ref, data);
  if (old && old.n && old.v !== meta.ver) for (let i = 0; i < old.n; i++) b.delete(FB.F.doc(ref, 'parts', old.v + '_' + i));
  await b.commit();
  return data;
}
async function backup(id, val) {
  if (val === null || val === undefined) return;
  const ts = Date.now();
  const ref = FB.F.doc(FB.db, 'users', uid, 'backups', ts + '_' + docId(id).slice(0, 300));
  await writeChunked(ref, { k: id, ts, ver: ts.toString(36), from: navigator.userAgent.slice(0, 120) }, val, null);
}

/* ---------- 상태 표시 배지 ---------- */
let badge, badgeState = 'ok';
function drawBadge(state, text) {
  badgeState = state;
  if (!badge) {
    badge = document.createElement('div'); badge.id = 'nari-badge';
    badge.innerHTML = '<button type="button"></button>';
    (document.body || document.documentElement).appendChild(badge);
    badge.firstChild.onclick = toggleMenu;
  }
  const b = badge.firstChild;
  b.className = state === 'warn' ? 'warn' : '';
  b.textContent = text;
}
function toggleMenu() {
  const m = badge.querySelector('.menu'); if (m) { m.remove(); return; }
  const d = document.createElement('div'); d.className = 'menu';
  d.innerHTML = '<div>' + (USER ? '로그인: <b>' + esc(USER.email || '') + '</b>' : '로그인 미설정 (이 컴퓨터에만 저장)') + '</div>';
  const add = (t, fn, cls) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; if (cls) x.className = cls; x.onclick = fn; d.appendChild(x); };
  if (USER) {
    add('☁ 지금 동기화', async () => { d.remove(); await flush(true); });
    add('로그아웃', () => logout(false));
    add('로그아웃 + 이 컴퓨터에서 기록 지우기', () => logout(true), 'danger');
  }
  badge.appendChild(d);
}
const pendingCount = () => Object.keys(S && S.dirty || {}).length;
function refreshBadge(err) {
  if (err) return drawBadge('warn', '⚠ 클라우드 연결 안 됨 · ' + pendingCount() + '건 대기');
  const n = pendingCount();
  drawBadge(n ? 'busy' : 'ok', n ? '☁ 저장 중… (' + n + ')' : '☁ 클라우드 저장됨');
}

/* ---------- 올리기 ---------- */
let pushing = false, timer = null, lastErr = null;
async function pushOne(id) {
  const g = N.gen[id] || 0;
  const val = await localValue(id);
  const h = val === null ? 'DEL' : hash(val);
  if (S.h[id] === h) { if ((N.gen[id] || 0) === g) delete S.dirty[id]; return; }
  if (val === null && S.ts[id] === undefined) { delete S.dirty[id]; return; }  // 한 번도 올린 적 없는 삭제
  const ts = Math.max(Date.now(), (S.ts[id] || 0) + 1);
  const meta = { k: id, ts, h, ver: ts.toString(36) };
  const data = await writeChunked(itemRef(id), meta, val, S.ver[id]);
  S.ts[id] = ts; S.h[id] = h; S.ver[id] = { v: meta.ver, n: data.n };
  if ((N.gen[id] || 0) === g) delete S.dirty[id];
  saveState();
}
async function flush(loud) {
  if (!S || !uid) return;
  if (pushing) { timer = setTimeout(() => flush(loud), 800); return; }
  pushing = true; clearTimeout(timer);
  try {
    refreshBadge();
    for (let round = 0; round < 3 && pendingCount(); round++)
      for (const id of Object.keys(S.dirty)) await pushOne(id);
    lastErr = null; refreshBadge();
  } catch (e) {
    lastErr = e; console.warn('[nari] 클라우드 저장 실패', e); refreshBadge(e); saveState();
    if (loud) alert('클라우드에 저장하지 못했습니다. 인터넷 연결을 확인해 주세요.\n(기록은 이 컴퓨터에 남아 있고, 연결되면 다시 올립니다)\n\n' + (e.code || e.message || e));
    clearTimeout(timer); timer = setTimeout(() => flush(false), 30000);
  } finally { pushing = false; }
}
const schedule = () => { clearTimeout(timer); timer = setTimeout(() => flush(false), 1200); };

/* ---------- 내려받기 (페이지 열 때) ---------- */
async function pull() {
  const snap = await FB.F.getDocs(itemsCol());
  const remote = new Map();
  let changed = false;
  for (const d of snap.docs) {
    const r = d.data(); if (!r || !r.k) continue;
    remote.set(r.k, r);
    const id = r.k;
    if (!id.startsWith('ls:') && !idbCfg(id)) continue;
    if (!(r.ts > (S.ts[id] || 0))) continue;            // 클라우드가 바뀌지 않음
    const mine = await localValue(id);
    const mineH = mine === null ? 'DEL' : hash(mine);
    const val = await readRemote(d.ref, r);
    const theirH = val === null ? 'DEL' : hash(val);
    if (mineH !== theirH) {
      const touched = S.h[id] !== undefined ? mineH !== S.h[id] : mine !== null;  // 이 컴퓨터에서 따로 바뀐 값
      if (touched) await backup(id, mine);
      await setLocal(id, val);
      changed = true;
    }
    S.ts[id] = r.ts; S.h[id] = theirH; S.ver[id] = { v: r.ver, n: r.n || 0 };
    delete S.dirty[id];
  }
  // 이 컴퓨터에만 있거나 이 컴퓨터에서 고친 값 → 올릴 목록
  for (const id of await localIds()) {
    const r = remote.get(id);
    const v = await localValue(id);
    const h = v === null ? 'DEL' : hash(v);
    if (r && !r.del && r.h === h) {                       // 클라우드와 같음
      S.ts[id] = Math.max(S.ts[id] || 0, r.ts); S.h[id] = h; S.ver[id] = { v: r.ver, n: r.n || 0 }; delete S.dirty[id];
      continue;
    }
    if (!r || S.dirty[id] || S.h[id] !== h) S.dirty[id] = 1;
  }
  for (const id of Object.keys(S.dirty)) if (!id.startsWith('ls:') && !idbCfg(id)) delete S.dirty[id];
  saveState();
  return changed;
}

/* ---------- 로그아웃 ---------- */
async function logout(wipe) {
  if (wipe) {
    if (!confirm('이 컴퓨터에 저장된 보건관리 기록을 모두 지우고 로그아웃할까요?\n(클라우드에 저장된 기록은 그대로 남아 다른 컴퓨터에서 볼 수 있습니다)')) return;
    await flush(false);
    if (pendingCount() && !confirm('아직 클라우드에 올라가지 않은 기록이 ' + pendingCount() + '건 있습니다.\n지금 지우면 이 기록은 사라집니다. 그래도 지울까요?')) return;
    for (const id of await localIds()) await setLocal(id, null);
    quietLS(() => localStorage.removeItem(STATE_KEY));
    try { indexedDB.deleteDatabase('msds_pdfs'); } catch (e) {}
  } else {
    await flush(false);
  }
  await FB.A.signOut(FB.auth);
  location.replace('login.html');
}

/* ---------- 시작 ---------- */
let USER = null;
const here = () => (location.pathname.split('/').pop() || 'index.html') + location.search + location.hash;

async function start() {
  if (!configured) { N.show(); drawBadge('warn', '☁ 로그인 미설정 · 이 컴퓨터에만 저장'); return; }
  N.wait('로그인 확인 중…');
  FB = await fb();
  USER = await currentUser();
  if (!USER) { location.replace('login.html?next=' + encodeURIComponent(here())); return; }
  uid = USER.uid;
  S = loadState();
  if (!S || S.uid !== uid) S = { uid, ts: {}, h: {}, ver: {}, dirty: (S && S.uid === uid && S.dirty) || {} };
  S.dirty = S.dirty || {};
  let ready = false;
  N.live = true;   // 이제부터 바뀐 항목은 S.dirty 로 바로 들어감
  N.listeners.push(id => { if (!S) return; S.dirty[id] = 1; if (ready) { saveState(); schedule(); refreshBadge(lastErr); } });
  N.wait('클라우드 기록을 불러오는 중…');
  let changed;
  try { changed = await pull(); } catch (e) { N.live = false; saveState(); throw e; }
  if (changed) {
    const last = +sessionStorage.getItem('__nari_reload') || 0;
    if (Date.now() - last > 15000) { sessionStorage.setItem('__nari_reload', String(Date.now())); location.reload(); return; }
  }
  ready = true;
  N.show();
  refreshBadge();
  await flush(false);
  window.addEventListener('pagehide', () => { if (pendingCount()) flush(false); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && pendingCount()) flush(false); });
  window.addEventListener('online', () => flush(false));
}

start().catch(e => {
  console.error('[nari]', e);
  const code = e && (e.code || e.name) || '';
  const why = /permission/i.test(code) ? '클라우드 접근 권한이 없습니다. Firestore 보안 규칙의 UID를 확인해 주세요.'
    : /unavailable|network|failed-precondition/i.test(code + ' ' + (e && e.message)) ? '인터넷 연결을 확인해 주세요.'
    : '클라우드 기록을 불러오지 못했습니다.';
  N.wait(why + '<small>' + esc(code + ' ' + (e && e.message || e)) + '</small>', [
    ['다시 시도', () => location.reload()],
    ['이 컴퓨터 기록으로 보기', () => { N.show(); drawBadge('warn', '⚠ 클라우드 연결 안 됨 · 이 컴퓨터에만 저장'); }, 'sub']
  ]);
});
