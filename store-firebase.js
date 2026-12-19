// 本番用の保存先（Cloud Firestore）。store-demo.js と同じ関数を同じ形で出す。
//
// データの置き場所
//   config/settings   設定（料金・エリア・枠のひな形など）
//   config/meta       枠をどの日まで自動で作ったか
//   config/counter    受付番号の連番
//   slots/{日付_時刻}  時間枠。used（重み込みの件数）と booked（注文数）を持つ
//   orders/{自動ID}    注文。uid（お客さんのログインID）と slotDate で探す
//   users/{uid}       お客さんの登録している届け先
//   admins/{uid}      管理できる人（Firebase のコンソールで手で作る）
import { fb, currentUser } from './firebase.js';
import { addDays, dowOf, today } from './util.js';
import {
  DEFAULT_SETTINGS, sortSlots, slotState, decorateSlot, slotStateError,
  canCancel as canCancelRule, buildOrder, buildProfile,
} from './rules.js';

export const IS_DEMO = false;
export const CAN_NOTIFY = false; // 完了やキャンセルの連絡は、LINE公式アカウントのチャットで手で送る

const isActive = (o) => o.status !== 'cancelled';
const slotDocId = (date, start) => `${date}_${start.replace(':', '')}`;

async function ctx() {
  const c = await fb();
  if (!c.auth.currentUser) throw new Error('ログインが切れました。ページを開き直してください。');
  return { ...c, user: c.auth.currentUser };
}

// ---- 管理画面のログイン（メールアドレスとパスワード） ----
export const ADMIN_LOGIN = 'email';
let adminCache = { uid: null, ok: false };

async function isAdmin() {
  const u = await currentUser();
  if (!u || u.isAnonymous) return false;
  if (adminCache.uid === u.uid) return adminCache.ok;
  const { db, F } = await fb();
  let ok = false;
  try { ok = (await F.getDoc(F.doc(db, 'admins', u.uid))).exists(); } catch (e) { ok = false; }
  adminCache = { uid: u.uid, ok };
  return ok;
}

export const adminSession = isAdmin;

export async function adminLogin({ email, password }) {
  const { auth, A } = await fb();
  try {
    await A.signInWithEmailAndPassword(auth, email, password);
  } catch (e) {
    throw new Error('メールアドレスかパスワードが違います。');
  }
  if (!(await isAdmin())) {
    await A.signOut(auth);
    throw new Error('このアカウントには管理の権限がありません。');
  }
}

export async function adminLogout() {
  const { auth, A } = await fb();
  adminCache = { uid: null, ok: false };
  await A.signOut(auth);
}

// ---- 変更の見張り ----
const listeners = new Set();
let watching = false;
export function subscribe(f) {
  listeners.add(f);
  if (!watching) {
    watching = true;
    startWatch().catch((e) => console.warn('見張りを始められませんでした', e));
  }
  return () => listeners.delete(f);
}

async function startWatch() {
  const { auth, db, A, F } = await fb();
  const fire = () => listeners.forEach((f) => f());
  let offs = [];
  A.onAuthStateChanged(auth, async (u) => {
    offs.forEach((off) => off());
    offs = [];
    if (!u) return;
    const admin = await isAdmin();
    const skipFirst = () => { let first = true; return () => { if (first) { first = false; return; } fire(); }; };
    const warn = (e) => console.warn(e);
    const orders = admin
      ? F.query(F.collection(db, 'orders'), F.where('slotDate', '>=', today()))
      : F.query(F.collection(db, 'orders'), F.where('uid', '==', u.uid));
    offs.push(F.onSnapshot(F.query(F.collection(db, 'slots'), F.where('date', '>=', today())), skipFirst(), warn));
    offs.push(F.onSnapshot(orders, skipFirst(), warn));
  });
}

// ---- 設定 ----
export async function getSettings() {
  const { db, F } = await ctx();
  const snap = await F.getDoc(F.doc(db, 'config', 'settings'));
  return { ...DEFAULT_SETTINGS(), ...(snap.exists() ? snap.data() : {}) };
}

export async function saveSettings(patch) {
  const { db, F } = await ctx();
  await F.setDoc(F.doc(db, 'config', 'settings'), patch, { merge: true });
  return getSettings();
}

// ---- 時間枠 ----
async function rawSlots(from, to) {
  const { db, F } = await ctx();
  const q = F.query(F.collection(db, 'slots'), F.where('date', '>=', from), F.where('date', '<=', to));
  return (await F.getDocs(q)).docs.map((x) => ({ id: x.id, used: 0, booked: 0, ...x.data() }));
}

async function makeSlots(settings, from, days) {
  const { db, F } = await ctx();
  const have = new Set((await rawSlots(from, addDays(from, days - 1))).map((s) => s.date + s.start));
  const batch = F.writeBatch(db);
  let added = 0;
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    if (!settings.days.includes(dowOf(date))) continue;
    for (const [start, end] of settings.times) {
      if (have.has(date + start)) continue;
      batch.set(F.doc(db, 'slots', slotDocId(date, start)), { date, start, end, capacity: settings.defaultCapacity, open: true, used: 0, booked: 0 });
      added++;
    }
  }
  if (added) await batch.commit();
  return added;
}

// 枠を作れるのは管理する人だけ。お客さんが開いたときは何もしない。
// 運営者が管理画面を開くたびに、2週間先まで枠を作っておく。
export async function ensureSeed(days) {
  if (!(await isAdmin())) return;
  const { db, F } = await ctx();
  const counter = F.doc(db, 'config', 'counter');
  if (!(await F.getDoc(counter)).exists()) await F.setDoc(counter, { order: 0 });
  const metaRef = F.doc(db, 'config', 'meta');
  const meta = (await F.getDoc(metaRef)).data() || {};
  const last = addDays(today(), Math.max(days, 14) - 1);
  let from = meta.generatedUntil ? addDays(meta.generatedUntil, 1) : today();
  if (from < today()) from = today();
  if (from > last) return;
  let n = 0;
  for (let date = from; date <= last; date = addDays(date, 1)) n++;
  await makeSlots(await getSettings(), from, n);
  await F.setDoc(metaRef, { generatedUntil: last }, { merge: true });
}

export async function listSlots(from, to) {
  const settings = await getSettings();
  return (await rawSlots(from, to)).sort(sortSlots).map((s) => decorateSlot(s, s.used, s.booked, settings));
}

export async function generateSlots(from, days) {
  return makeSlots(await getSettings(), from, days);
}

export async function addSlot({ date, start, end, capacity }) {
  const { db, F } = await ctx();
  if (!date || !start || !end) throw new Error('日付と時刻を入れてください。');
  if (start >= end) throw new Error('終了時刻は開始時刻より後にしてください。');
  const ref = F.doc(db, 'slots', slotDocId(date, start));
  if ((await F.getDoc(ref)).exists()) throw new Error('同じ開始時刻の枠がすでにあります。');
  const settings = await getSettings();
  const slot = { date, start, end, capacity: Number(capacity) || settings.defaultCapacity, open: true, used: 0, booked: 0 };
  await F.setDoc(ref, slot);
  return { id: ref.id, ...slot };
}

export async function updateSlot(id, patch) {
  const { db, F } = await ctx();
  const ref = F.doc(db, 'slots', id);
  return F.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('枠が見つかりません。');
    const s = snap.data();
    if (patch.capacity !== undefined) {
      const cap = Number(patch.capacity);
      const used = s.used || 0;
      if (!(cap >= 1)) throw new Error('上限件数は1以上にしてください。');
      if (cap < used) throw new Error(`この枠はすでに${used}件分埋まっているため、${used}未満にはできません。`);
      patch = { ...patch, capacity: cap };
    }
    tx.update(ref, patch);
    return { id, ...s, ...patch };
  });
}

export async function deleteSlot(id) {
  const { db, F } = await ctx();
  const ref = F.doc(db, 'slots', id);
  const snap = await F.getDoc(ref);
  const booked = snap.exists() ? snap.data().booked || 0 : 0;
  if (booked > 0) throw new Error(`予約が${booked}件入っているので削除できません。受付を停止してください。`);
  await F.deleteDoc(ref);
}

// ---- お客さん ----
export async function getUser(userId) {
  const { db, F } = await ctx();
  const snap = await F.getDoc(F.doc(db, 'users', userId));
  return snap.exists() ? snap.data() : null;
}

export async function saveProfile(user, form) {
  const { db, F } = await ctx();
  const p = buildProfile(user, form);
  await F.setDoc(F.doc(db, 'users', user.id), p);
  return p;
}

export async function deleteProfile(userId) {
  const { db, F } = await ctx();
  await F.deleteDoc(F.doc(db, 'users', userId));
}

// 枠の空きの確認、受付番号の発行、注文の保存を1つのトランザクションでする。
// 同時に予約が入っても、上限を超えたほうはやり直しになって満枠エラーになる。
export async function placeOrder(user, slotId, form) {
  const { db, F, user: me } = await ctx();
  const settings = await getSettings();
  const body = buildOrder(form, settings);
  const slotRef = F.doc(db, 'slots', slotId);
  const counterRef = F.doc(db, 'config', 'counter');
  const orderRef = F.doc(F.collection(db, 'orders'));
  const userRef = F.doc(db, 'users', me.uid);
  return F.runTransaction(db, async (tx) => {
    const ss = await tx.get(slotRef);
    if (!ss.exists()) throw new Error('枠が見つかりません。');
    const slot = { id: ss.id, used: 0, booked: 0, ...ss.data() };
    const state = slotState(slot, slot.used, settings, body.weight);
    if (state !== 'open') throw slotStateError(state, body.mode);
    const cs = await tx.get(counterRef);
    if (!cs.exists()) throw new Error('まだ予約を受け付ける準備ができていません。しばらくしてからお試しください。');
    const no = cs.data().order + 1;
    const now = Date.now();
    const order = {
      ...body, no, uid: me.uid, userId: me.uid, userName: user.name, lineUserId: user.lineUserId || '',
      slotId, slotDate: slot.date, slot: { date: slot.date, start: slot.start, end: slot.end },
      status: 'received', createdAt: now, updatedAt: now,
    };
    tx.set(orderRef, order);
    tx.update(slotRef, { used: slot.used + body.weight, booked: slot.booked + 1 });
    tx.set(counterRef, { order: no });
    tx.set(userRef, { id: me.uid, name: user.name, zip: order.zip, address: order.address, phone: order.phone, stairs: order.stairs });
    return { id: orderRef.id, ...order };
  });
}

export async function listMyOrders(userId) {
  const { db, F } = await ctx();
  const settings = await getSettings();
  const q = F.query(F.collection(db, 'orders'), F.where('uid', '==', userId));
  return (await F.getDocs(q)).docs
    .map((x) => {
      const o = { id: x.id, ...x.data() };
      return { ...o, canCancel: canCancelRule(o, o.slot, settings) };
    })
    .sort((a, b) => (b.slot.date + b.slot.start).localeCompare(a.slot.date + a.slot.start));
}

// 注文を取り消して、枠の件数を戻す
async function cancelTx(orderId, check) {
  const { db, F } = await ctx();
  const ref = F.doc(db, 'orders', orderId);
  return F.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('予約が見つかりません。');
    const o = { id: orderId, ...snap.data() };
    const slotRef = F.doc(db, 'slots', o.slotId);
    const ss = await tx.get(slotRef);
    check(o);
    if (o.status === 'cancelled') return o;
    tx.update(ref, { status: 'cancelled', updatedAt: Date.now() });
    if (ss.exists()) {
      const s = ss.data();
      tx.update(slotRef, { used: Math.max(0, (s.used || 0) - (o.weight || 1)), booked: Math.max(0, (s.booked || 0) - 1) });
    }
    return { ...o, status: 'cancelled' };
  });
}

export async function cancelMyOrder(userId, orderId) {
  const settings = await getSettings();
  return cancelTx(orderId, (o) => {
    if (o.uid !== userId) throw new Error('予約が見つかりません。');
    if (!canCancelRule(o, o.slot, settings)) throw new Error('締切を過ぎたか、すでに買い物を始めているためキャンセルできません。LINEでご連絡ください。');
  });
}

// 本番では、お知らせはLINEのトークに届くので、画面には出さない
export async function listMessages() {
  return [];
}

// ---- 管理 ----
export async function listOrdersByDate(date) {
  const { db, F } = await ctx();
  const slots = await listSlots(date, date);
  const q = F.query(F.collection(db, 'orders'), F.where('slotDate', '==', date));
  const orders = (await F.getDocs(q)).docs.map((x) => ({ id: x.id, ...x.data() }));
  return slots.map((slot) => ({
    slot,
    orders: orders.filter((o) => o.slotId === slot.id).sort((a, b) => a.no - b.no),
  }));
}

export async function countOrdersByDate(from, to) {
  const { db, F } = await ctx();
  const q = F.query(F.collection(db, 'orders'), F.where('slotDate', '>=', from), F.where('slotDate', '<=', to));
  const counts = {};
  for (const x of (await F.getDocs(q)).docs) {
    const o = x.data();
    if (isActive(o)) counts[o.slotDate] = (counts[o.slotDate] || 0) + 1;
  }
  return counts;
}

export async function setOrderStatus(orderId, status) {
  if (status === 'cancelled') return cancelTx(orderId, () => {});
  const { db, F } = await ctx();
  await F.updateDoc(F.doc(db, 'orders', orderId), { status, updatedAt: Date.now() });
}

export async function resetDemo() {
  throw new Error('本番のデータは、ここからは消せません。');
}
