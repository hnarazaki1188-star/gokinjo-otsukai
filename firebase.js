// Firebase の読み込みとログイン。CONFIG.MODE が 'firebase' のときだけ使う。
import { CONFIG } from './config.js';

const V = '10.14.1';
let ready = null;

export function fb() {
  if (!ready) {
    ready = (async () => {
      if (!CONFIG.FIREBASE || !CONFIG.FIREBASE.apiKey) throw new Error('config.js の FIREBASE が設定されていません。');
      const [app, A, F] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
        import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`),
      ]);
      const a = app.initializeApp(CONFIG.FIREBASE);
      const auth = A.getAuth(a);
      // ログイン状態がわかるまで待つ（ページを開き直してもログインが続くように）
      await new Promise((resolve) => { const off = A.onAuthStateChanged(auth, () => { off(); resolve(); }); });
      return { auth, db: F.getFirestore(a), A, F };
    })();
  }
  return ready;
}

export async function currentUser() {
  const { auth } = await fb();
  return auth.currentUser;
}

// お客さん：名前もパスワードもいらない「匿名ログイン」をする。
// LINE の名前は LIFF から取り、注文と一緒に保存する。
export async function signInCustomer() {
  const { auth, A } = await fb();
  if (auth.currentUser) return auth.currentUser;
  const cred = await A.signInAnonymously(auth);
  return cred.user;
}
