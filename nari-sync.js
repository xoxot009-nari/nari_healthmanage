/* Nari's 보건관리 — 로그인 확인 + 기록 클라우드 동기화 (불러오는 부분)
   각 페이지 <head> 맨 위에서 가장 먼저 실행되어야 합니다. 보통은 고칠 필요 없음. */
(function () {
  'use strict';
  if (window.__nari) return;
  var N = window.__nari = {
    // 다른 컴퓨터와 맞출 IndexedDB 저장소 (취약근로자 서류 파일)
    IDB: [{ db: 'hl_vuln_files', store: 'f', version: 1 }],
    own: new WeakSet(),      // 동기화 스크립트가 직접 쓴 IndexedDB 작업
    quiet: 0,                // >0 이면 localStorage 변경을 기록하지 않음
    gen: {},                 // 항목별 변경 횟수
    listeners: [],
    note: function (id) {
      N.gen[id] = (N.gen[id] || 0) + 1;
      if (!N.live) try {   // 동기화가 아직 안 켜졌으면, 바뀐 항목을 표시만 해 두었다가 다음에 올림
        var s = JSON.parse(localStorage.getItem('__nari_sync') || 'null');
        if (s) { s.dirty = s.dirty || {}; if (!s.dirty[id]) { s.dirty[id] = 1; N.quiet++; try { localStorage.setItem('__nari_sync', JSON.stringify(s)); } finally { N.quiet--; } } }
      } catch (e) {}
      for (var i = 0; i < N.listeners.length; i++) try { N.listeners[i](id); } catch (e) {}
    },
    skipKey: function (k) { return /^guest:|^__nari|^__mock|^firebase|firebase:/i.test(k) || k === 'sos_me'; }
  };

  /* 1) localStorage 변경 감지 */
  try {
    var P = Storage.prototype, oSet = P.setItem, oRem = P.removeItem;
    P.setItem = function (k, v) {
      oSet.call(this, k, v);
      if (!N.quiet && this === window.localStorage && !N.skipKey(String(k))) N.note('ls:' + String(k));
    };
    P.removeItem = function (k) {
      oRem.call(this, k);
      if (!N.quiet && this === window.localStorage && !N.skipKey(String(k))) N.note('ls:' + String(k));
    };
  } catch (e) {}

  /* 2) IndexedDB(서류 파일) 변경 감지 */
  try {
    var IP = IDBObjectStore.prototype, oPut = IP.put, oDel = IP['delete'];
    var watched = function (os) {
      try {
        if (N.own.has(os.transaction)) return null;
        var dn = os.transaction.db.name;
        for (var i = 0; i < N.IDB.length; i++) if (N.IDB[i].db === dn && N.IDB[i].store === os.name) return N.IDB[i];
      } catch (e) {}
      return null;
    };
    var idOf = function (w, key) { return 'idb:' + w.db + '/' + w.store + '/' + String(key); };
    IP.put = function (v, k) {
      var r = oPut.apply(this, arguments), w = watched(this);
      if (w) {
        var key = k !== undefined ? k : (typeof this.keyPath === 'string' && v ? v[this.keyPath] : undefined);
        if (key !== undefined) r.addEventListener('success', function () { N.note(idOf(w, key)); });
      }
      return r;
    };
    IP['delete'] = function (k) {
      var r = oDel.apply(this, arguments), w = watched(this);
      if (w && (typeof k === 'string' || typeof k === 'number')) r.addEventListener('success', function () { N.note(idOf(w, k)); });
      return r;
    };
  } catch (e) {}

  /* 3) 확인이 끝날 때까지 화면 가리기 */
  var css = document.createElement('style');
  css.id = 'nari-sync-css';
  css.textContent =
    'html.nari-wait body{visibility:hidden!important}' +
    '#nari-wait{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:#f3f5f7;font-family:"Noto Sans KR",system-ui,sans-serif;color:#1f2d3a}' +
    '#nari-wait .box{max-width:420px;margin:20px;padding:26px 24px;background:#fff;border:1px solid #d8dee4;border-radius:14px;box-shadow:0 6px 24px rgba(0,0,0,.06);text-align:center;line-height:1.6}' +
    '#nari-wait .spin{width:28px;height:28px;margin:0 auto 12px;border:3px solid #d8dee4;border-top-color:#0f766e;border-radius:50%;animation:nari-r .8s linear infinite}' +
    '#nari-wait button{margin:12px 4px 0;padding:9px 14px;border-radius:8px;border:1px solid #0f766e;background:#0f766e;color:#fff;font:inherit;font-size:14px;cursor:pointer}' +
    '#nari-wait button.sub{background:#fff;color:#0f766e}' +
    '#nari-wait small{display:block;margin-top:8px;color:#6b7785;font-size:12px;word-break:break-all}' +
    '@keyframes nari-r{to{transform:rotate(360deg)}}' +
    '#nari-badge{position:fixed;right:12px;bottom:12px;z-index:2147483645;font:12.5px "Noto Sans KR",system-ui,sans-serif}' +
    '#nari-badge>button{padding:6px 11px;border-radius:999px;border:1px solid #cfd8df;background:#fff;color:#1f2d3a;box-shadow:0 2px 8px rgba(0,0,0,.08);cursor:pointer;font:inherit}' +
    '#nari-badge>button.warn{border-color:#e0a100;background:#fff8e6}' +
    '#nari-badge .menu{position:absolute;right:0;bottom:38px;min-width:240px;padding:10px;background:#fff;border:1px solid #d8dee4;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12)}' +
    '#nari-badge .menu div{padding:4px 6px 8px;color:#55626e;word-break:break-all}' +
    '#nari-badge .menu button{display:block;width:100%;margin-top:6px;padding:8px 10px;text-align:left;border:1px solid #d8dee4;border-radius:8px;background:#fff;font:inherit;cursor:pointer}' +
    '#nari-badge .menu button.danger{color:#b42318;border-color:#f1c0bb}' +
    '@media print{#nari-badge,#nari-wait{display:none!important}}';
  (document.head || document.documentElement).appendChild(css);
  document.documentElement.classList.add('nari-wait');
  var ov = document.createElement('div');
  ov.id = 'nari-wait';
  ov.innerHTML = '<div class="box"><div class="spin"></div><div id="nari-wait-msg">로그인 확인 중…</div></div>';
  document.documentElement.appendChild(ov);

  N.wait = function (html, buttons) {
    var m = document.getElementById('nari-wait');
    if (!m) { m = ov; document.documentElement.appendChild(m); }
    document.documentElement.classList.add('nari-wait');
    var box = m.querySelector('.box');
    box.innerHTML = (buttons ? '' : '<div class="spin"></div>') + '<div>' + html + '</div>';
    (buttons || []).forEach(function (b) {
      var el = document.createElement('button'); el.textContent = b[0]; if (b[2]) el.className = b[2];
      el.onclick = b[1]; box.appendChild(el);
    });
  };
  N.show = function () {
    document.documentElement.classList.remove('nari-wait');
    var m = document.getElementById('nari-wait'); if (m) m.remove();
  };

  /* 4) 실제 동기화 코드(모듈) 불러오기 */
  var me = document.currentScript && document.currentScript.src;
  var base = me ? me.replace(/[^\/]*$/, '') : '';
  import(base + 'nari-cloud.js').catch(function (e) {
    N.wait('동기화 프로그램을 불러오지 못했습니다.<br>인터넷 연결을 확인해 주세요.<small>' + String(e && e.message || e) + '</small>', [
      ['다시 시도', function () { location.reload(); }],
      ['이 컴퓨터 기록으로 보기', function () { N.show(); }, 'sub']
    ]);
  });
})();
