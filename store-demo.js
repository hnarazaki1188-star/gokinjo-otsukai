// デモ版の保存先。データをこのブラウザの localStorage に保存する。
// 関数はすべて async にしてあり、store-firebase.js と同じ形で使える。
import { CONFIG } from './config.js';
import { addDays, dowOf, today } from './util.js';
import {
  DEFAULT_SETTINGS, sortSlots, orderWeight, slotState, decorateSlot, slotStateError,
  canCancel as canCancelRule, buildOrder, buildProfile, orderText,
} from './rules.js';

export const IS_DEMO = true;
export const CAN_NOTIFY = true; // デモでは「LINEに届くメッセージ」を画面に出す

const KEY = 'konbini-demo-v1';
const ADMIN_KEY = 'konbini-admin-ok';

const DEFAULTS = () => ({
  settings: DEFAULT_SETTINGS(),
  slots: [],
  orders: [],
  users: {},
  messages: [],
  seq: { slot: 1, order: 1, msg: 1 },
});

function read() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d) {
      d.settings = { ...DEFAULT_SETTINGS(), ...d.settings }; // 後から足した設定項目を補う
      return d;
    }
  } catch (e) { /* 壊れていたら初期化 */ }
  return DEFAULTS();
}

const listeners = new Set();
function write(d) {
  localStorage.setItem(KEY, JSON.stringify(d));
  listeners.forEach((f) => f());
}
window.addEventListener('storage', (e) => {
  if (e.key === KEY) listeners.forEach((f) => f());
});
export function subscribe(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}

// 別タブから同時に予約されても上限を超えないよう、読み→確認→書きを排他にする
function withLock(fn) {
  if (navigator.locks) return navigator.locks.request(KEY, async () => fn());
  return Promise.resolve().then(fn);
}

const isActive = (o) => o.status !== 'cancelled';
// 古いデモデータには weight がないので、そのときは今の設定で数える
const weightOf = (o, d) => o.weight || orderWeight(o.mode, d.settings);
const activeOrders = (d, slotId) => d.orders.filter((o) => o.slotId === slotId && isActive(o));
const bookedCount = (d, slotId) => activeOrders(d, slotId).length;
const usedCount = (d, slotId) => activeOrders(d, slotId).reduce((n, o) => n + weightOf(o, d), 0);
const decorate = (d, s) => decorateSlot(s, usedCount(d, s.id), bookedCount(d, s.id), d.settings);

function pushMessage(d, userId, text) {
  d.messages.push({ id: 'm' + d.seq.msg++, userId, text, at: Date.now() });
}

function makeSlots(d, from, days) {
  let added = 0;
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    if (!d.settings.days.includes(dowOf(date))) continue;
    for (const [start, end] of d.settings.times) {
      if (d.slots.some((s) => s.date === date && s.start === start)) continue;
      d.slots.push({ id: 's' + d.seq.slot++, date, start, end, capacity: d.settings.defaultCapacity, open: true });
      added++;
    }
  }
  return added;
}

// ---- 管理画面のログイン（デモはパスコード） ----
export const ADMIN_LOGIN = 'passcode';
export async function adminSession() {
  return sessionStorage.getItem(ADMIN_KEY) === '1';
}
export async function adminLogin({ password }) {
  if (password !== CONFIG.ADMIN_PASSCODE) throw new Error('パスコードが違います。');
  sessionStorage.setItem(ADMIN_KEY, '1');
}
export async function adminLogout() {
  sessionStorage.removeItem(ADMIN_KEY);
}

// ---- 設定 ----
export async function getSettings() {
  return read().settings;
}

export function saveSettings(patch) {
  return withLock(() => {
    const d = read();
    d.settings = { ...d.settings, ...patch };
    write(d);
    return d.settings;
  });
}

// ---- 時間枠 ----
// ひな形から、今日から days 日先までの枠を自動で作る。
// 一度作った日は覚えておき、管理画面で消した枠を勝手に作り直さない。
export function ensureSeed(days) {
  return withLock(() => {
    const d = read();
    const last = addDays(today(), days - 1);
    let from = d.generatedUntil ? addDays(d.generatedUntil, 1) : today();
    if (from < today()) from = today();
    if (from > last) return;
    let n = 0;
    for (let date = from; date <= last; date = addDays(date, 1)) n++;
    makeSlots(d, from, n);
    d.generatedUntil = last;
    write(d);
  });
}

export async function listSlots(from, to) {
  const d = read();
  return d.slots.filter((s) => s.date >= from && s.date <= to).sort(sortSlots).map((s) => decorate(d, s));
}

export function generateSlots(from, days) {
  return withLock(() => {
    const d = read();
    const added = makeSlots(d, from, days);
    write(d);
    return added;
  });
}

export function addSlot({ date, start, end, capacity }) {
  return withLock(() => {
    const d = read();
    if (!date || !start || !end) throw new Error('日付と時刻を入れてください。');
    if (start >= end) throw new Error('終了時刻は開始時刻より後にしてください。');
    if (d.slots.some((s) => s.date === date && s.start === start)) throw new Error('同じ開始時刻の枠がすでにあります。');
    const slot = { id: 's' + d.seq.slot++, date, start, end, capacity: Number(capacity) || d.settings.defaultCapacity, open: true };
    d.slots.push(slot);
    write(d);
    return slot;
  });
}

export function updateSlot(id, patch) {
  return withLock(() => {
    const d = read();
    const s = d.slots.find((x) => x.id === id);
    if (!s) throw new Error('枠が見つかりません。');
    if (patch.capacity !== undefined) {
      const cap = Number(patch.capacity);
      const used = usedCount(d, id);
      if (!(cap >= 1)) throw new Error('上限件数は1以上にしてください。');
      if (cap < used) throw new Error(`この枠はすでに${used}件分埋まっているため、${used}未満にはできません。`);
      patch = { ...patch, capacity: cap };
    }
    Object.assign(s, patch);
    write(d);
    return s;
  });
}

export function deleteSlot(id) {
  return withLock(() => {
    const d = read();
    const booked = bookedCount(d, id);
    if (booked > 0) throw new Error(`予約が${booked}件入っているので削除できません。受付を停止してください。`);
    d.slots = d.slots.filter((s) => s.id !== id);
    write(d);
  });
}

// ---- お客さん ----
export async function getUser(userId) {
  return read().users[userId] || null;
}

// 登録している届け先を変える（次回の予約から自動で入る）
export function saveProfile(user, form) {
  return withLock(() => {
    const d = read();
    d.users[user.id] = buildProfile(user, form);
    write(d);
    return d.users[user.id];
  });
}

// 登録している届け先を消す（過去の注文の記録は残る）
export function deleteProfile(userId) {
  return withLock(() => {
    const d = read();
    delete d.users[userId];
    write(d);
  });
}

export function placeOrder(user, slotId, form) {
  return withLock(() => {
    const d = read();
    const slot = d.slots.find((s) => s.id === slotId);
    if (!slot) throw new Error('枠が見つかりません。');
    const mode = form.mode === 'video' ? 'video' : 'list';
    const state = slotState(slot, usedCount(d, slotId), d.settings, orderWeight(mode, d.settings));
    if (state !== 'open') throw slotStateError(state, mode);
    const body = buildOrder(form, d.settings);

    const no = d.seq.order++;
    const order = {
      id: 'o' + no, no, userId: user.id, userName: user.name, slotId, ...body,
      status: 'received', createdAt: Date.now(), updatedAt: Date.now(),
    };
    d.orders.push(order);
    d.users[user.id] = { id: user.id, name: user.name, zip: order.zip, address: order.address, phone: order.phone, stairs: order.stairs };
    let text = orderText(order, slot, d.settings, 'ご予約ありがとうございます。');
    if (mode === 'video') text += '\nお店に着いたら、このLINEからビデオ通話でご連絡します。';
    pushMessage(d, user.id, text);
    write(d);
    return { ...order, slot };
  });
}

export async function listMyOrders(userId) {
  const d = read();
  return d.orders
    .filter((o) => o.userId === userId)
    .map((o) => {
      const slot = d.slots.find((s) => s.id === o.slotId);
      return { ...o, slot, canCancel: canCancelRule(o, slot, d.settings) };
    })
    .sort((a, b) => (b.slot ? b.slot.date + b.slot.start : '').localeCompare(a.slot ? a.slot.date + a.slot.start : ''));
}

export function cancelMyOrder(userId, orderId) {
  return withLock(() => {
    const d = read();
    const o = d.orders.find((x) => x.id === orderId && x.userId === userId);
    if (!o) throw new Error('予約が見つかりません。');
    const slot = d.slots.find((s) => s.id === o.slotId);
    if (!canCancelRule(o, slot, d.settings)) throw new Error('締切を過ぎたか、すでに買い物を始めているためキャンセルできません。LINEでご連絡ください。');
    o.status = 'cancelled';
    o.updatedAt = Date.now();
    pushMessage(d, userId, `ご予約（受付番号 #${o.no}）のキャンセルを受け付けました。`);
    write(d);
    return { ...o, slot };
  });
}

export async function listMessages(userId) {
  return read().messages.filter((m) => m.userId === userId);
}

// ---- 管理 ----
export async function listOrdersByDate(date) {
  const d = read();
  return d.slots
    .filter((s) => s.date === date)
    .sort(sortSlots)
    .map((s) => ({
      slot: decorate(d, s),
      orders: d.orders.filter((o) => o.slotId === s.id).sort((a, b) => a.no - b.no),
    }));
}

export async function countOrdersByDate(from, to) {
  const d = read();
  const counts = {};
  for (const o of d.orders) {
    if (!isActive(o)) continue;
    const s = d.slots.find((x) => x.id === o.slotId);
    if (s && s.date >= from && s.date <= to) counts[s.date] = (counts[s.date] || 0) + 1;
  }
  return counts;
}

export function setOrderStatus(orderId, status) {
  return withLock(() => {
    const d = read();
    const o = d.orders.find((x) => x.id === orderId);
    if (!o) throw new Error('注文が見つかりません。');
    o.status = status;
    o.updatedAt = Date.now();
    if (status === 'done') {
      pushMessage(d, o.userId, `お届けが完了しました（受付番号 #${o.no}）。ご利用ありがとうございました。`);
    } else if (status === 'cancelled') {
      pushMessage(d, o.userId, `申し訳ありません。ご予約（受付番号 #${o.no}）は、こちらの都合でキャンセルさせていただきました。`);
    }
    write(d);
    return o;
  });
}

export async function resetDemo() {
  localStorage.removeItem(KEY);
  listeners.forEach((f) => f());
}
