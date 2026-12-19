// お客さんの識別。
//   LIFF_ID があれば LINE ログインで名前を取る。
//   本番モード（firebase）では、Firebase の匿名ログインの ID でお客さんを区別する。
//   デモモードで LIFF_ID が空なら、デモ用のユーザーで動く。
import { CONFIG } from './config.js';

const DEMO_USER_KEY = 'konbini-demo-user';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('LINEの読み込みに失敗しました。'));
    document.head.appendChild(s);
  });
}

// パソコンで確認するとき（localhost）は LINE を使わずに動かす
const IS_LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const LIFF_ID = IS_LOCAL ? '' : CONFIG.LIFF_ID;

// デモ用の「お客さんを切り替える」などを出すかどうか
export const isDemoUser = () => CONFIG.MODE !== 'firebase' && !LIFF_ID;

async function lineProfile() {
  await loadScript('https://static.line-scdn.net/liff/edge/2/sdk.js');
  await window.liff.init({ liffId: LIFF_ID });
  if (!window.liff.isLoggedIn()) {
    window.liff.login({ redirectUri: location.href });
    return new Promise(() => {}); // ログイン画面へ移動するので待つ
  }
  const p = await window.liff.getProfile();
  return { lineUserId: p.userId, name: p.displayName };
}

export async function getCustomer() {
  const line = LIFF_ID ? await lineProfile() : null;
  if (CONFIG.MODE === 'firebase') {
    const { signInCustomer } = await import('./firebase.js');
    const u = await signInCustomer();
    return { id: u.uid, name: line?.name || 'お客さん', lineUserId: line?.lineUserId || '' };
  }
  if (line) return { id: line.lineUserId, name: line.name, lineUserId: line.lineUserId };
  let u = null;
  try { u = JSON.parse(localStorage.getItem(DEMO_USER_KEY)); } catch (e) { /* 無視 */ }
  if (!u) {
    u = { id: 'demo-' + Math.random().toString(36).slice(2, 8), name: 'デモ太郎' };
    localStorage.setItem(DEMO_USER_KEY, JSON.stringify(u));
  }
  return u;
}

// LINE の中で開いているとき、お客さんのトークにメッセージを送る（お客さんが送った形で運営者に届く）。
// 送れたら true。LINE の外で開いているときや、送れなかったときは false。
export async function sendToChat(text) {
  try {
    if (window.liff && window.liff.isInClient && window.liff.isInClient()) {
      await window.liff.sendMessages([{ type: 'text', text: text.slice(0, 4900) }]);
      return true;
    }
  } catch (e) {
    console.warn('LINEに送れませんでした', e);
  }
  return false;
}

export function setDemoUserName(name) {
  const u = JSON.parse(localStorage.getItem(DEMO_USER_KEY));
  u.name = name;
  localStorage.setItem(DEMO_USER_KEY, JSON.stringify(u));
  return u;
}

// デモで「別のお客さん」として試すため
export function newDemoUser(name) {
  const u = { id: 'demo-' + Math.random().toString(36).slice(2, 8), name };
  localStorage.setItem(DEMO_USER_KEY, JSON.stringify(u));
  return u;
}
