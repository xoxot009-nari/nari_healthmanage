/*
  ▶ Firebase 연결 설정 — 이 파일 하나만 고치면 됩니다.

  Firebase 콘솔 → ⚙ 프로젝트 설정 → 일반 → 내 앱 → "SDK 설정 및 구성" → "구성(Config)"에
  나오는 값을 아래 따옴표 안에 그대로 붙여 넣으세요.

  - 이 값들은 비밀번호가 아니라 "주소" 같은 것이라 공개 저장소에 올려도 됩니다.
    실제 보호는 Firestore 보안 규칙과 로그인이 합니다.
  - 따옴표(" "), 쉼표(,)는 지우지 마세요.
  - apiKey가 "여기에"로 시작하는 동안에는 로그인 없이 예전처럼 이 컴퓨터에만 저장됩니다.
*/
export const firebaseConfig = {
  apiKey: "AIzaSyDrfuXeoOoUUGrHlbxGzjVYrrujAEsxp5k",
  authDomain: "nari49.firebaseapp.com",
  projectId: "nari49",
  storageBucket: "nari49.firebasestorage.app",
  messagingSenderId: "931373658182",
  appId: "1:931373658182:web:c5a69d36cef3fc0f941a47"
};
