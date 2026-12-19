// データの読み書きの入り口。config.js の MODE で保存先を切り替える。
//   'demo'     → store-demo.js（このブラウザの中だけに保存）
//   'firebase' → store-firebase.js（Cloud Firestore に保存。本番用）
import { CONFIG } from './config.js';

const impl = CONFIG.MODE === 'firebase' ? await import('./store-firebase.js') : await import('./store-demo.js');

export { orderWeight, slotState, STORE_TYPES, calcFee } from './rules.js';

export const {
  IS_DEMO, CAN_NOTIFY, ADMIN_LOGIN, adminSession, adminLogin, adminLogout, subscribe,
  getSettings, saveSettings, ensureSeed, listSlots, generateSlots, addSlot, updateSlot, deleteSlot,
  getUser, saveProfile, deleteProfile, placeOrder, listMyOrders, cancelMyOrder, listMessages,
  listOrdersByDate, countOrdersByDate, setOrderStatus, resetDemo,
} = impl;
