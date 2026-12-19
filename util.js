const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const z = (n) => String(n).padStart(2, '0');

// 端末のローカル日付で 'YYYY-MM-DD' を返す（toISOString は UTC になるので使わない）
export function ymd(d) {
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export const today = () => ymd(new Date());

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

export const dowOf = (s) => parseDate(s).getDay();

const DOW = '日月火水木金土';
export const DOW_LABELS = DOW.split('');

export function fmtDate(s) {
  const d = parseDate(s);
  return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
}

export function slotStart(slot) {
  const d = parseDate(slot.date);
  const [hh, mm] = slot.start.split(':').map(Number);
  d.setHours(hh, mm, 0, 0);
  return d;
}

export const slotLabel = (slot) => `${fmtDate(slot.date)} ${slot.start}〜${slot.end}`;

export const STATUS = {
  received: '受付済',
  shopping: '買い物中',
  delivering: '配達中',
  done: '完了',
  cancelled: 'キャンセル',
};

export const NEXT_STATUS = { received: 'shopping', shopping: 'delivering', delivering: 'done' };

// 全角数字も半角にして、数字だけを残す（"〒１２３－４５６７" → "1234567"）
export function normalizeZip(s) {
  return String(s ?? '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\D/g, '');
}

export const fmtZip = (z) => (z.length === 7 ? `${z.slice(0, 3)}-${z.slice(3)}` : z);

// 配達エリアの判定。areaZips が空なら制限なし。頭の数桁だけ登録してあれば前方一致。
// 戻り値: 'ok' | 'invalid'（7桁でない）| 'out'（エリア外）
export function checkArea(zip, areaZips) {
  const z = normalizeZip(zip);
  if (z.length !== 7) return 'invalid';
  if (!areaZips || !areaZips.length) return 'ok';
  return areaZips.some((p) => z.startsWith(p)) ? 'ok' : 'out';
}

export function itemLine(it) {
  const store = it.store ? `${it.store}　` : '';
  return `${store}${it.name} ×${it.qty}${it.substituteOk === false ? '（代わりNG）' : ''}`;
}
