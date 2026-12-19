// 運営者用の管理画面（スマホで配達中も操作する想定）
import { CONFIG } from './config.js';
import * as store from './store.js';
import { STOCKOUT, VIDEO_FALLBACK } from './rules.js';
import { esc, today, addDays, fmtDate, itemLine, STATUS, NEXT_STATUS, DOW_LABELS, normalizeZip } from './util.js';

const $main = document.getElementById('main');
const $header = document.getElementById('header');
const st = { tab: 'orders', date: today(), error: '', notice: '', seeded: false };

// 本番では完了やキャンセルの連絡は自動で届かないので、ボタンの言葉を変える
const NEXT_LABEL = { shopping: '買い物を始める', delivering: '配達に出る', done: store.CAN_NOTIFY ? '完了にする（LINE通知）' : '完了にする' };
const SLOT_STATE = { open: '受付中', full: '満枠', deadline: '締切済', closed: '受付停止', past: '終了' };

const errBox = () => (st.error ? `<div class="err">${esc(st.error)}</div>` : '');
const noticeBox = () => (st.notice ? `<div class="note">${esc(st.notice)}</div>` : '');

function dateBar(counts = {}) {
  const chips = Array.from({ length: 7 }, (_, i) => addDays(today(), i)).map((d) => `
    <button class="chip ${d === st.date ? 'on' : ''}" data-action="date" data-date="${d}">
      ${d === today() ? '今日 ' : ''}${fmtDate(d)}${counts[d] ? `<span class="n">${counts[d]}件</span>` : ''}
    </button>`).join('');
  return `
    <div class="datebar">
      <button class="btn small" data-action="shift" data-n="-1" aria-label="前の日">◀</button>
      <input type="date" id="datePick" value="${st.date}">
      <button class="btn small" data-action="shift" data-n="1" aria-label="次の日">▶</button>
    </div>
    <div class="chips">${chips}</div>`;
}

// ---------- 注文 ----------
async function renderOrders() {
  const counts = await store.countOrdersByDate(today(), addDays(today(), 6));
  const groups = await store.listOrdersByDate(st.date);
  const total = groups.reduce((n, g) => n + g.orders.filter((o) => o.status !== 'cancelled').length, 0);

  const body = groups.length ? groups.map(({ slot, orders }) => `
    <div class="slot-head">
      <strong>${esc(slot.start)}〜${esc(slot.end)}</strong>
      <span><span class="sub">${slot.used}/${slot.capacity}件分</span>
      <span class="badge b-${slot.state}">${SLOT_STATE[slot.state]}</span></span>
    </div>
    ${orders.length ? orders.map(orderCard).join('') : '<p class="sub">注文なし</p>'}`).join('')
    : '<p class="empty">この日は時間枠がありません。「時間枠」タブで作れます。</p>';

  return `${dateBar(counts)}${errBox()}${noticeBox()}
    <h2>${fmtDate(st.date)} の注文 ${total}件</h2>${body}`;
}

function orderCard(o) {
  const next = NEXT_STATUS[o.status];
  const closed = o.status === 'done' || o.status === 'cancelled';
  const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address)}`;
  return `
    <div class="card ${closed ? 'faded' : ''}">
      <div class="order-head">
        <strong>#${o.no} ${esc(o.userName)} さん</strong>
        <span class="badge b-${o.status}">${STATUS[o.status]}</span>
      </div>
      ${o.mode === 'video'
    ? `<p><span class="badge b-video">ビデオ通話</span> お店に着いたらLINEでビデオ通話をかける${o.store ? `（${esc(o.store)}）` : ''}</p>
         <p class="pre">欲しいもの：${esc(o.wishes)}</p>`
    : `<ul class="items">${o.items.map((it) => `<li>${esc(itemLine(it))}</li>`).join('')}</ul>`}
      <dl class="sum">
        <dt>届け先</dt><dd>${o.zip ? `〒${esc(o.zip)} ` : ''}${esc(o.address)}　<a href="${map}" target="_blank" rel="noopener">地図</a></dd>
        <dt>電話</dt><dd><a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></dd>
        ${o.storeType ? `<dt>お店</dt><dd>${esc(store.STORE_TYPES[o.storeType] || '')}</dd>` : ''}
        ${o.stairs ? '<dt>階段</dt><dd>3階以上・エレベーターなし</dd>' : ''}
        ${o.mode === 'video' ? `<dt>通話NG時</dt><dd><strong>${esc(VIDEO_FALLBACK[o.videoFallback] || VIDEO_FALLBACK.photo)}</strong></dd>` : `<dt>品切れ時</dt><dd><strong>${esc(STOCKOUT[o.stockout] || STOCKOUT.auto)}</strong></dd>`}
        <dt>不在時</dt><dd>${o.okihai ? '<strong>置き配でOK</strong>（写真をLINEで送る）' : '持ち帰り'}</dd>
        ${o.fee !== undefined ? `<dt>配達料</dt><dd><strong>${o.fee.toLocaleString()}円</strong>＋商品代金</dd>` : ''}
        ${o.memo ? `<dt>メモ</dt><dd>${esc(o.memo)}</dd>` : ''}
      </dl>
      ${closed ? '' : `<div class="actions">
        ${next ? `<button class="btn ${next === 'done' ? 'primary' : ''}" data-action="status" data-id="${o.id}" data-status="${next}">${NEXT_LABEL[next]}</button>` : ''}
        <button class="btn small danger" data-action="admin-cancel" data-id="${o.id}">キャンセル</button>
      </div>`}
    </div>`;
}

// ---------- 時間枠 ----------
async function renderSlots() {
  const slots = await store.listSlots(st.date, st.date);
  const settings = await store.getSettings();
  const rows = slots.length ? slots.map((s) => `
    <div class="card slot-row">
      <span><span class="time">${esc(s.start)}〜${esc(s.end)}</span><br>
        <span class="sub">予約 ${s.booked}件（${s.used}件分）</span> <span class="badge b-${s.state}">${SLOT_STATE[s.state]}</span></span>
      <input type="number" min="1" max="50" aria-label="上限件数" data-slot="${s.id}" data-slot-field="capacity" value="${s.capacity}">
      <button class="btn small" data-action="toggle-slot" data-id="${s.id}" data-open="${s.open ? '0' : '1'}">${s.open ? '停止' : '再開'}</button>
      <button class="btn small danger" data-action="delete-slot" data-id="${s.id}">削除</button>
    </div>`).join('')
    : '<p class="empty">この日の時間枠はありません</p>';

  return `${dateBar()}${errBox()}${noticeBox()}
    <h2>${fmtDate(st.date)} の時間枠</h2>
    <p class="sub">数字は1枠の上限件数です。変えるとすぐ保存されます。</p>
    ${rows}
    <h3>この日に枠を追加</h3>
    <div class="addrow">
      <input type="time" id="newStart" value="18:00" aria-label="開始">
      <input type="time" id="newEnd" value="19:00" aria-label="終了">
      <input type="number" id="newCap" min="1" value="${settings.defaultCapacity}" aria-label="上限件数">
    </div>
    <button class="btn" style="margin-top:8px" data-action="add-slot">追加する</button>
    <h3>まとめて作る</h3>
    <p class="sub">「設定」タブのひな形（曜日・時間帯）で、${fmtDate(st.date)}から7日分の枠を作ります。すでにある枠はそのままです。</p>
    <button class="btn" data-action="generate">7日分の枠を作る</button>`;
}

// ---------- 設定 ----------
async function renderSettings() {
  const s = await store.getSettings();
  const days = DOW_LABELS.map((l, i) => `<label><input type="checkbox" name="day" value="${i}" ${s.days.includes(i) ? 'checked' : ''}>${l}</label>`).join('');
  return `${errBox()}${noticeBox()}
    <h2>予約の受付</h2>
    <label class="f" for="cutoff">予約の締切（枠が始まる何分前まで受け付けるか）</label>
    <input type="number" id="cutoff" min="0" step="10" value="${s.cutoffMinutes}">
    <label class="f" for="defCap">1枠の上限件数（新しく作る枠の初期値）</label>
    <input type="number" id="defCap" min="1" value="${s.defaultCapacity}">
    <label class="f" for="videoWeight">ビデオ通話の注文は、枠の何件分として数えるか</label>
    <input type="number" id="videoWeight" min="1" max="10" value="${s.videoWeight}">
    <p class="sub">1ならリストの注文と同じ扱いです。2にすると、上限3件の枠にはビデオ通話1件＋リスト1件まで入ります。</p>
    <h2>料金</h2>
    <div class="addrow fees">
      <label>コンビニ<input type="number" id="feeConv" min="0" step="50" value="${s.feeConv}"></label>
      <label>ドラッグストア・スーパー<input type="number" id="feeSuper" min="0" step="50" value="${s.feeSuper}"></label>
      <label>2店まわる追加<input type="number" id="feeExtraStore" min="0" step="50" value="${s.feeExtraStore}"></label>
      <label>3階以上・階段の追加<input type="number" id="feeStairs" min="0" step="50" value="${s.feeStairs}"></label>
      <label>ビデオ通話の追加<input type="number" id="feeVideo" min="0" step="50" value="${s.feeVideo}"></label>
    </div>
    <label class="f" for="spendLimit">商品代金の立て替え上限（円）</label>
    <input type="number" id="spendLimit" min="0" step="500" value="${s.spendLimit}">
    <h2>不在のとき</h2>
    <label class="f" for="waitMinutes">玄関で待つ時間（分）</label>
    <input type="number" id="waitMinutes" min="0" max="60" value="${s.waitMinutes}">
    <label class="check" style="margin-top:10px"><input type="checkbox" id="okihai" ${s.okihai ? 'checked' : ''}>お客さんが「不在なら置き配でOK」を選べるようにする</label>
    <h2>配達エリア</h2>
    <label class="f" for="areaZips">対応する郵便番号（1行に1つ。頭の数桁だけでもOK。空なら制限なし）</label>
    <textarea id="areaZips" rows="5" placeholder="例：&#10;123-4567&#10;123-45（123-45で始まる番号すべて）">${esc(s.areaZips.join('\n'))}</textarea>
    <label class="f" for="areaNote">お客さんに見せるエリアの説明</label>
    <input type="text" id="areaNote" value="${esc(s.areaNote)}" placeholder="例：〇〇駅から半径2kmくらい（△△町・□□町）">
    <h2>枠のひな形</h2>
    <label class="f">営業する曜日</label>
    <div class="days">${days}</div>
    <label class="f" for="times">時間帯（1行に1つ、「開始-終了」）</label>
    <textarea id="times" rows="5">${esc(s.times.map(([a, b]) => `${a}-${b}`).join('\n'))}</textarea>
    <button class="btn primary block" data-action="save-settings">保存する</button>
    ${store.IS_DEMO ? `<h2>デモ</h2>
    <p class="sub">いまはデータがこのブラウザの中だけに保存されています。注文・枠・設定をすべて消して最初に戻します。</p>
    <button class="btn danger" data-action="reset">デモデータを消す</button>` : ''}
    <h2>ログイン</h2>
    <button class="btn" data-action="logout">ログアウトする</button>`;
}

// ---------- 全体 ----------
async function render() {
  if (!(await store.adminSession())) return renderGate();
  if (!st.seeded) { st.seeded = true; await store.ensureSeed(CONFIG.DAYS_AHEAD); }
  $header.hidden = false;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === st.tab));
  const fn = { orders: renderOrders, slots: renderSlots, settings: renderSettings }[st.tab];
  $main.innerHTML = await fn();
  const counts = await store.countOrdersByDate(today(), today());
  document.getElementById('summary').textContent = `今日の注文 ${counts[today()] || 0}件`;
}

function renderGate() {
  $header.hidden = true;
  $main.innerHTML = `
    <form class="gate card" id="gate">
      <h2>管理画面</h2>
      ${errBox()}
      ${store.ADMIN_LOGIN === 'email' ? `
      <label class="f" for="email">メールアドレス</label>
      <input type="email" id="email" autocomplete="username">
      <label class="f" for="pass">パスワード</label>
      <input type="password" id="pass" autocomplete="current-password">
      <button class="btn primary block">ログイン</button>` : `
      <label class="f" for="pass">パスコード</label>
      <input type="password" id="pass" autocomplete="current-password" inputmode="numeric">
      <button class="btn primary block">入る</button>
      <p class="sub">デモのパスコードは config.js の ADMIN_PASSCODE です。</p>`}
    </form>`;
  (document.getElementById('email') || document.getElementById('pass')).focus();
}

document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'gate') return;
  e.preventDefault();
  const email = document.getElementById('email');
  try {
    await store.adminLogin({ email: email ? email.value.trim() : '', password: document.getElementById('pass').value });
    st.error = '';
  } catch (err) {
    st.error = err.message;
  }
  render();
});

function parseTimes(text) {
  const out = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^(\d{1,2}):(\d{2})\s*[-〜~ー]\s*(\d{1,2}):(\d{2})$/);
    if (!m) throw new Error(`時間帯の書き方を確認してください：「${line}」（例：18:00-19:00）`);
    const a = `${m[1].padStart(2, '0')}:${m[2]}`;
    const b = `${m[3].padStart(2, '0')}:${m[4]}`;
    if (a >= b) throw new Error(`終了は開始より後にしてください：「${line}」`);
    out.push([a, b]);
  }
  if (!out.length) throw new Error('時間帯を1つ以上入れてください。');
  return out.sort((x, y) => x[0].localeCompare(y[0]));
}

// 郵便番号の一覧を、数字だけ（3〜7桁）にそろえる
function parseZips(text) {
  const out = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const z = normalizeZip(line);
    if (z.length < 3 || z.length > 7) throw new Error(`郵便番号を確認してください：「${line}」（3〜7桁）`);
    if (!out.includes(z)) out.push(z);
  }
  return out;
}

const actions = {
  tab(b) { st.tab = b.dataset.tab; window.scrollTo(0, 0); },
  date(b) { st.date = b.dataset.date; },
  shift(b) { st.date = addDays(st.date, Number(b.dataset.n)); },
  async status(b) {
    await store.setOrderStatus(b.dataset.id, b.dataset.status);
    if (b.dataset.status === 'done') {
      st.notice = store.CAN_NOTIFY ? '完了にして、お客さんにLINEで通知しました。' : '完了にしました。お礼はLINE公式アカウントのチャットから送ってください。';
    }
  },
  async 'admin-cancel'(b) {
    const msg = store.CAN_NOTIFY ? 'この注文をキャンセルしますか？お客さんにLINEで通知されます。' : 'この注文をキャンセルしますか？お客さんへの連絡は、LINE公式アカウントのチャットから送ってください。';
    if (!confirm(msg)) return;
    await store.setOrderStatus(b.dataset.id, 'cancelled');
    st.notice = store.CAN_NOTIFY ? 'キャンセルして、お客さんに通知しました。' : 'キャンセルしました。お客さんにLINEで連絡してください。';
  },
  async logout() {
    await store.adminLogout();
    st.tab = 'orders';
  },
  async 'toggle-slot'(b) { await store.updateSlot(b.dataset.id, { open: b.dataset.open === '1' }); },
  async 'delete-slot'(b) {
    if (!confirm('この枠を削除しますか？')) return;
    await store.deleteSlot(b.dataset.id);
  },
  async 'add-slot'() {
    await store.addSlot({
      date: st.date,
      start: document.getElementById('newStart').value,
      end: document.getElementById('newEnd').value,
      capacity: document.getElementById('newCap').value,
    });
    st.notice = '枠を追加しました。';
  },
  async generate() {
    const n = await store.generateSlots(st.date, 7);
    st.notice = n ? `${n}枠を作りました。` : '新しく作る枠はありませんでした（すでにあるか、休みの曜日です）。';
  },
  async 'save-settings'() {
    const cutoff = Number(document.getElementById('cutoff').value);
    const defCap = Number(document.getElementById('defCap').value);
    if (!(cutoff >= 0)) throw new Error('締切の分数を確認してください。');
    if (!(defCap >= 1)) throw new Error('上限件数は1以上にしてください。');
    const days = [...document.querySelectorAll('input[name=day]:checked')].map((c) => Number(c.value));
    const times = parseTimes(document.getElementById('times').value);
    const videoWeight = Number(document.getElementById('videoWeight').value);
    if (!(videoWeight >= 1)) throw new Error('ビデオ通話の件数は1以上にしてください。');
    const areaZips = parseZips(document.getElementById('areaZips').value);
    const areaNote = document.getElementById('areaNote').value.trim();
    const num = (id) => {
      const v = Number(document.getElementById(id).value);
      if (!(v >= 0)) throw new Error('料金は0以上の数字にしてください。');
      return v;
    };
    const fees = {
      feeConv: num('feeConv'), feeSuper: num('feeSuper'), feeExtraStore: num('feeExtraStore'),
      feeStairs: num('feeStairs'), feeVideo: num('feeVideo'), spendLimit: num('spendLimit'),
    };
    const waitMinutes = Number(document.getElementById('waitMinutes').value);
    if (!(waitMinutes >= 0)) throw new Error('待つ時間は0以上の数字にしてください。');
    fees.waitMinutes = waitMinutes;
    fees.okihai = document.getElementById('okihai').checked;
    await store.saveSettings({ cutoffMinutes: cutoff, defaultCapacity: defCap, days, times, videoWeight, areaZips, areaNote, ...fees });
    st.notice = '保存しました。すでにある枠の時間は変わりません。';
  },
  async reset() {
    if (!confirm('デモの注文・枠・設定をすべて消します。よろしいですか？')) return;
    await store.resetDemo();
    await store.ensureSeed(CONFIG.DAYS_AHEAD);
    st.notice = '最初の状態に戻しました。';
  },
};

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b || !actions[b.dataset.action]) return;
  e.preventDefault();
  st.error = '';
  st.notice = '';
  try { await actions[b.dataset.action](b); } catch (err) { st.error = err.message; }
  await render();
});

document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'datePick' && t.value) { st.date = t.value; st.error = ''; st.notice = ''; await render(); return; }
  if (t.dataset.slotField === 'capacity') {
    st.error = ''; st.notice = '';
    try { await store.updateSlot(t.dataset.slot, { capacity: t.value }); st.notice = '上限件数を変えました。'; }
    catch (err) { st.error = err.message; }
    await render();
  }
});

// お客さん側で予約が入ったら、入力中でなければ描き直す
store.subscribe(() => {
  const typing = document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);
  if (!typing) render();
});

(async function init() {
  try {
    await render();
  } catch (err) {
    $main.innerHTML = `<div class="err">${esc(err.message)}</div>`;
  }
})();
