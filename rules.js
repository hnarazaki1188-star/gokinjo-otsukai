// 料金・枠・入力チェックなど、保存先（デモ / Firebase）に関係なく同じルール。
import { CONFIG } from './config.js';
import { slotStart, slotLabel, itemLine, checkArea, normalizeZip, fmtZip } from './util.js';

export const DEFAULT_SETTINGS = () => ({
  cutoffMinutes: 60,
  defaultCapacity: 3,
  days: [1, 2, 3, 4, 5, 6],
  times: [['11:00', '12:00'], ['18:00', '19:00'], ['19:00', '20:00']],
  videoWeight: 1, // ビデオ通話の注文は、枠の何件分として数えるか（時間がかかるとわかったら増やす）
  // 配達できる郵便番号（数字だけ。頭の数桁でも可）。空なら制限なし。
  // 最初はどの地域に需要があるかを見たいので、少し遠い地域（湊・北波多・七山など）も入れている。
  // 入れていない：島（高島 847-0027、神集島 847-0131）、呼子・鎮西・肥前・相知・厳木・玄海町。
  areaZips: [
    '847000', '847001', // 双水・山本・橋本・養母田、栄町〜東唐津
    '8470021', '8470022', '8470023', '8470024', '8470025', '8470026', '8470028', // 松南町・鏡・半田・宇木・柏崎（高島を除く）
    '847003', '847004', '847005', '847006', // 原・夕日・久里・中原、町人町
    '847007', '847008', // 和多田
    '847010', '847011', '847012', // 中瀬通・八幡町など、佐志、鳩川・唐房・枝去木・浦
    '8470132', '8470133', '8470134', '8470135', '8470136', '847019', // 湊方面（神集島を除く）
    '84708', // 西唐津・駅の南・西の山手
    '84711', // 七山
    '84712', // 北波多
    '8478', // 市内の事業所
    '84951', // 浜玉町
  ],
  areaNote: '唐津市の中心部・西唐津・和多田・東唐津・鏡・虹ノ松原・佐志・湊・北波多・七山・浜玉町（島は除きます）', // お客さんに見せるエリアの説明
  feeConv: 500, // 配達料：コンビニ
  feeSuper: 800, // 配達料：ドラッグストア・スーパー
  feeExtraStore: 300, // 2つのお店をまわるときの追加
  feeStairs: 300, // 3階以上でエレベーターなしの追加
  feeVideo: 300, // ビデオ通話で一緒に選ぶときの追加
  spendLimit: 5000, // 商品代金の立て替え上限（円）
  waitMinutes: 10, // 不在のとき、玄関で待つ時間（分）
  okihai: true, // 不在のときの置き配を、お客さんが選べるようにするか
});

export const sortSlots = (a, b) => (a.date + a.start).localeCompare(b.date + b.start);

// 注文1件が枠を何件分使うか（ビデオ通話は時間がかかるので重く数えられるようにしてある）
export const orderWeight = (mode, settings) => (mode === 'video' ? Math.max(1, Number(settings.videoWeight) || 1) : 1);

// used = 枠の使用件数（重み込み）、need = これから入れる注文の重み
export function slotState(slot, used, settings, need = 1, now = new Date()) {
  const start = slotStart(slot);
  if (start <= now) return 'past';
  if (!slot.open) return 'closed';
  if (start - now < settings.cutoffMinutes * 60000) return 'deadline';
  if (used + need > slot.capacity) return 'full';
  return 'open';
}

export function decorateSlot(s, used, booked, settings) {
  return {
    ...s, booked, used,
    remaining: Math.max(0, s.capacity - used),
    state: slotState(s, used, settings, 1),
    videoState: slotState(s, used, settings, orderWeight('video', settings)),
  };
}

const STATE_ERRORS = {
  full: 'この枠はちょうど満枠になりました。別の枠を選んでください。',
  deadline: 'この枠は受付を締め切りました。別の枠を選んでください。',
  closed: 'この枠は受付を停止しています。',
  past: 'この枠はすでに終了しています。',
};

export function slotStateError(state, mode) {
  const err = new Error(state === 'full' && mode === 'video'
    ? 'この枠はビデオ通話の予約がいっぱいになりました。別の枠を選ぶか、リストで頼んでください。'
    : STATE_ERRORS[state]);
  err.code = state;
  return err;
}

// 品切れのとき（予約全体のルール）。商品ごとに「代わりNG」を付けたものは、どれを選んでも買わない
export const STOCKOUT = {
  auto: 'おまかせ（似た商品を選んで買う）',
  ask: 'LINEで確認してほしい（5分返事がなければ買わない）',
  skip: '買わない（その商品はなしで届ける）',
};

// ビデオ通話ができないとき（撮影できないお店・混んでいるとき）
export const VIDEO_FALLBACK = {
  photo: '写真を送ってほしい',
  voice: '音声通話でOK',
  auto: 'おまかせ',
};

// 配達料の計算。storeType: conv = コンビニ / super = ドラッグストア・スーパー / both = 両方
export const STORE_TYPES = {
  conv: 'コンビニ',
  super: 'ドラッグストア・スーパー',
  both: 'コンビニとドラッグストア・スーパーの両方',
};

export function calcFee(storeType, stairs, s, mode = 'list') {
  const lines = [];
  if (storeType === 'super') lines.push(['ドラッグストア・スーパー', s.feeSuper]);
  else if (storeType === 'both') lines.push(['ドラッグストア・スーパー', s.feeSuper], ['2つのお店をまわる', s.feeExtraStore]);
  else lines.push(['コンビニ', s.feeConv]);
  if (mode === 'video' && Number(s.feeVideo)) lines.push(['ビデオ通話で一緒に選ぶ', s.feeVideo]);
  if (stairs) lines.push(['3階以上・エレベーターなし', s.feeStairs]);
  return { total: lines.reduce((n, [, v]) => n + Number(v || 0), 0), lines };
}

// 締切前で、まだ買い物を始めていなければキャンセルできる
export function canCancel(order, slot, settings, now = new Date()) {
  if (order.status !== 'received' || !slot) return false;
  return slotStart(slot) - now >= settings.cutoffMinutes * 60000;
}

// 予約フォームの中身を確かめて、保存する形にそろえる
export function buildOrder(form, settings) {
  const mode = form.mode === 'video' ? 'video' : 'list';
  const items = (form.items || [])
    .map((it) => ({ store: (it.store || '').trim(), name: (it.name || '').trim(), qty: Math.max(1, Number(it.qty) || 1), substituteOk: it.noSub !== undefined ? !it.noSub : it.substituteOk !== false }))
    .filter((it) => it.name);
  const wishes = mode === 'video' ? (form.wishes || '').trim() : '';
  const store = mode === 'video' ? (form.store || '').trim() : '';
  if (mode === 'list' && !items.length) throw new Error('商品を1つ以上入れてください。');
  if (mode === 'video' && !wishes) throw new Error('欲しいもののメモを入れてください（「甘いもの」「夜ごはん」くらいでも大丈夫です）。');
  const area = checkArea(form.zip, settings.areaZips);
  if (area === 'invalid') throw new Error('郵便番号を7桁で入れてください。');
  if (area === 'out') {
    const err = new Error('申し訳ありません。この郵便番号の地域は配達エリア外です。');
    err.code = 'out_of_area';
    throw err;
  }
  if (!(form.address || '').trim()) throw new Error('届け先の住所を入れてください。');
  if (!(form.phone || '').trim()) throw new Error('電話番号を入れてください。');

  const storeType = STORE_TYPES[form.storeType] ? form.storeType : 'conv';
  const stairs = !!form.stairs;
  const fee = calcFee(storeType, stairs, settings, mode);
  return {
    mode, items: mode === 'video' ? [] : items, wishes, store, storeType, stairs,
    okihai: !!settings.okihai && !!form.okihai,
    stockout: mode === 'list' && STOCKOUT[form.stockout] ? form.stockout : 'auto',
    videoFallback: mode === 'video' && VIDEO_FALLBACK[form.videoFallback] ? form.videoFallback : '',
    weight: orderWeight(mode, settings),
    fee: fee.total, feeLines: fee.lines,
    zip: fmtZip(normalizeZip(form.zip)), address: form.address.trim(), phone: form.phone.trim(), memo: (form.memo || '').trim(),
  };
}

// 登録する届け先を確かめてそろえる
export function buildProfile(user, { zip, address, phone, stairs }) {
  const z = normalizeZip(zip);
  if (z.length !== 7) throw new Error('郵便番号を7桁で入れてください。');
  if (!(address || '').trim()) throw new Error('住所を入れてください。');
  if (!(phone || '').trim()) throw new Error('電話番号を入れてください。');
  return { id: user.id, name: user.name, zip: fmtZip(z), address: address.trim(), phone: phone.trim(), stairs: !!stairs };
}

// キャンセルと不在のときのルール（予約画面に出す文）
export function policySections(s) {
  const absent = [
    '着いたら、お電話とLINEでご連絡します。',
    `連絡がつかないときは、${s.waitMinutes}分お待ちします。`,
  ];
  if (s.okihai) {
    absent.push(
      '「不在なら置き配でOK」を選んだ方：玄関の前に置いて、写真をLINEでお送りします。代金はあとからPayPayでお支払いください。冷蔵・冷凍品やアイスがあるときは置き配しません。',
      'それ以外の方：いったん持ち帰り、LINEで再配達の日時をご相談します。',
    );
  } else {
    absent.push('それでも会えないときは、いったん持ち帰り、LINEで再配達の日時をご相談します。');
  }
  absent.push('不在で持ち帰ったときも、商品代金と配達料はいただきます。');
  return [
    ['キャンセル', [
      `予約の締切（枠が始まる${s.cutoffMinutes}分前）までは、「予約を見る」から無料でキャンセルできます。`,
      '締切を過ぎたあとは、LINEでご連絡ください。買い物の前なら無料です。',
      '買い物をしたあとのキャンセルはできません。商品代金と配達料をお支払いいただき、商品はお届けします（返品はできません）。',
    ]],
    ['お届けのとき・不在のとき', absent],
    ['品切れのとき', [
      '品切れの商品は、予約のときに選んだ方法で対応します。「代わりNG」にした商品は、品切れなら買いません。',
      '代わりの商品が元の商品より高くなるときは、LINEでご連絡します。',
      'すべての商品が買えなかったときは、配達料はいただきません。',
    ]],
    ['ビデオ通話', [
      '店内のビデオ通話は、お店の方針に従って行います。撮影できないお店や混んでいるときは、予約のときに選んだ方法（写真をLINEで送る・音声通話など）で確認します。',
      'ほかのお客さんや店員さんが映らないように、棚だけを映します。',
    ]],
    ['お支払い', [CONFIG.FEE_NOTE]],
  ];
}

// 予約内容を文章にする（LINEのトークに送る文など）
export function orderText(order, slot, settings, heading) {
  const detail = order.mode === 'video'
    ? [
      '買い方：ビデオ通話で一緒に選ぶ',
      ...(order.store ? [`お店：${order.store}`] : []),
      `欲しいもの：${order.wishes}`,
    ]
    : ['商品：', ...order.items.map((it) => '・' + itemLine(it))];
  return [
    heading,
    `受付番号：#${order.no}`,
    `日時：${slotLabel(slot)}`,
    `お店：${STORE_TYPES[order.storeType] || ''}`,
    ...detail,
    `届け先：〒${order.zip} ${order.address}`,
    ...(order.stairs ? ['3階以上・エレベーターなし'] : []),
    ...(order.mode === 'video'
      ? [`ビデオ通話ができないとき：${VIDEO_FALLBACK[order.videoFallback] || VIDEO_FALLBACK.photo}`]
      : [`品切れのとき：${STOCKOUT[order.stockout] || STOCKOUT.auto}`]),
    `不在のとき：${order.okihai ? '置き配でOK' : '持ち帰り'}`,
    `配達料：${Number(order.fee).toLocaleString()}円（商品代金は別。${Number(settings.spendLimit).toLocaleString()}円まで）`,
    `お支払い：お届けのときに${CONFIG.PAYMENT}`,
    ...(order.memo ? [`メモ：${order.memo}`] : []),
  ].join('\n');
}
