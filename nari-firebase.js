/* Firebase 초기화 (로그인 페이지와 동기화 스크립트가 함께 씀) — 보통은 고칠 필요 없음 */
import { firebaseConfig } from './firebase-config.js';

export const SDK_VERSION = '13.2.0';
const BASE = 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/';

export const configured = !!(firebaseConfig && firebaseConfig.apiKey && !/^여기에/.test(firebaseConfig.apiKey));

let cache = null;
export async function fb() {
  if (cache) return cache;
  if (!configured) throw Object.assign(new Error('firebase-config.js가 아직 설정되지 않았습니다.'), { code: 'nari/not-configured' });
  const [appM, authM, fsM] = await Promise.all([
    import(BASE + 'firebase-app.js'),
    import(BASE + 'firebase-auth.js'),
    import(BASE + 'firebase-firestore.js')
  ]);
  const app = appM.initializeApp(firebaseConfig);
  const auth = authM.getAuth(app);
  const db = fsM.getFirestore(app);
  cache = { app, auth, db, A: authM, F: fsM };
  return cache;
}

/* 로그인 상태가 확인될 때까지 기다림 (null = 로그인 안 됨) */
export async function currentUser() {
  const { auth, A } = await fb();
  return await new Promise(res => { const off = A.onAuthStateChanged(auth, u => { off(); res(u); }); });
}
