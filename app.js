// お客さん用の予約画面（LINE の中で開く LIFF ページを想定）
import { CONFIG } from './config.js';
import * as store from './store.js';
import { getCustomer, isDemoUser, setDemoUserName, newDemoUser, sendToChat } from './auth.js';
import { orderText, policySections, STOCKOUT, VIDEO_FALLBACK } from './rules.js';
import { lookupAddress } from './zip.js';
import { esc, today, addDays, fmtDate, slotLabel, itemLine, STATUS, checkArea, normalizeZip } from './util.js';

const $main = document.getElementById('main');
const $msgs = document.getElementById('msgs');

const params = new URLSearchParams(location.search);
const st = {
  user: null,
  view: params.get('view') === 'list' ? 'list' : 'book',
  step: 'slot', // slot → form → confirm → done
  mode: 'list', // list = リストで頼む / video = ビデオ通話で一緒に選ぶ
  date: today(),
  slotId: null,
  draft: null,
  error: '',
  notice: '',
  lastOrder: null,
  busy: false,
};

const emptyItem = () => ({ store: '', name: '', qty: 1, noSub: false });

async function newDraft() {
  const u = await store.getUser(st.user.id);
  return { items: [emptyItem()], store: '', wishes: '', zip: u?.zip || '', address: u?.address || '', phone: u?.phone || '', memo: '', storeType: 'conv', stairs: !!u?.stairs, okihai: false, agree: false, stockout: 'auto', videoFallback: 'photo' };
}

// 郵便番号の判定結果を、入力欄の横に出す文言
function zipMessage(zip) {
  if (!normalizeZip(zip)) return { cls: '', text: '' };
  const r = checkArea(zip, st.settings.areaZips);
  if (r === 'invalid') return { cls: 'ng', text: '7桁で入れてください' };
  if (r === 'out') return { cls: 'ng', text: '配達エリア外です' };
  return { cls: 'ok', text: st.settings.areaZips.length ? '配達できます' : '' };
}

function updateZipMsg() {
  const el = document.getElementById('zipmsg');
  if (!el) return;
  const m = zipMessage(st.draft.zip);
  el.className = `zipmsg ${m.cls}`;
  el.textContent = m.text;
  const out = document.getElementById('outnote');
  if (out) out.hidden = checkArea(st.draft.zip, st.settings.areaZips) !== 'out';
}

const areaNoteHtml = () => (st.settings.areaNote ? `配達エリア：${esc(st.settings.areaNote)}` : '');

const yen = (n) => `${Number(n || 0).toLocaleString()}円`;

// 選択肢のプルダウン（品切れのとき・ビデオ通話ができないとき）
function optionSelect(id, field, options, value) {
  return `<select id="${id}" data-field="${field}">${Object.entries(options)
    .map(([k, label]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
}

function storeTypeButtons() {
  return Object.entries(store.STORE_TYPES).map(([k, label]) => {
    const fee = store.calcFee(k, false, st.settings, st.mode).total;
    return `<button class="mode ${st.draft.storeType === k ? 'on' : ''}" data-action="storetype" data-type="${k}">
      <strong>${label}</strong><span>配達料 ${yen(fee)}</span></button>`;
  }).join('');
}

function feeHtml(fee) {
  return `<div class="card">
    <div class="order-head"><strong>お支払い（お届けのとき・${esc(CONFIG.PAYMENT)}）</strong></div>
    <dl class="sum fee">
      ${fee.lines.map(([name, v]) => `<dt>${esc(name)}</dt><dd>${yen(v)}</dd>`).join('')}
      <dt><strong>配達料</strong></dt><dd><strong>${yen(fee.total)}</strong></dd>
      <dt>商品代金</dt><dd>レシートの金額（${yen(st.settings.spendLimit)}まで）</dd>
    </dl></div>`;
}

// キャンセル・不在のときのルール。withAgree = 確認画面で「確認しました」のチェックを出す
function policyHtml(withAgree) {
  const body = policySections(st.settings).map(([title, lines]) => `
    <p class="policy-title">${esc(title)}</p>
    <ul class="policy">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`).join('');
  if (!withAgree) {
    return `<details class="card policy-box"><summary>キャンセル・不在のときのルール</summary>${body}</details>`;
  }
  return `<div class="card policy-box">
    <div class="order-head"><strong>キャンセル・不在のときのルール</strong></div>
    ${body}
    <label class="check agree"><input type="checkbox" data-field="agree" ${st.draft.agree ? 'checked' : ''}>ルールを確認しました</label>
  </div>`;
}

const MODE_LABEL = { list: 'リストで頼む', video: 'ビデオ通話で一緒に選ぶ' };
const stateFor = (s) => (st.mode === 'video' ? s.videoState : s.state);

function orderDetailHtml(o) {
  if (o.mode === 'video') {
    return `<p><span class="badge b-video">ビデオ通話</span> ${o.store ? esc(o.store) + '　' : ''}</p>
      <p class="pre">欲しいもの：${esc(o.wishes)}</p>`;
  }
  return `<ul class="items">${o.items.map((it) => `<li>${esc(itemLine(it))}</li>`).join('')}</ul>`;
}

// ---------- 描画 ----------
async function render() {
  st.settings = await store.getSettings();
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === st.view));
  $main.innerHTML = st.view === 'list' ? await renderList() : await renderBook();
}

const errBox = () => (st.error ? `<div class="err">${esc(st.error)}</div>` : '');
const noticeBox = () => (st.notice ? `<div class="note">${esc(st.notice)}</div>` : '');

const STATE_TEXT = { full: '満枠', deadline: '締切', closed: '受付停止', past: '終了' };

async function renderBook() {
  if (st.step === 'form') return renderForm();
  if (st.step === 'confirm') return renderConfirm();
  if (st.step === 'done') return renderDone();

  const from = today();
  const to = addDays(from, CONFIG.DAYS_AHEAD - 1);
  const slots = (await store.listSlots(from, to)).filter((s) => s.state !== 'past');
  const dates = Array.from({ length: CONFIG.DAYS_AHEAD }, (_, i) => addDays(from, i));
  const openByDate = {};
  for (const s of slots) if (stateFor(s) === 'open') openByDate[s.date] = true;

  const modes = ['list', 'video'].map((m) => `
    <button class="mode ${st.mode === m ? 'on' : ''}" data-action="mode" data-mode="${m}">
      <strong>${MODE_LABEL[m]}</strong>
      <span>${m === 'list'
    ? '欲しい商品を書いて頼む。いちばん早くお届けできます。'
    : `お店に着いたらLINEのビデオ通話をかけます。棚を見ながら一緒に選べます（配達料＋${yen(st.settings.feeVideo)}）。`}</span>
    </button>`).join('');

  const chips = dates.map((d) => `
    <button class="chip ${d === st.date ? 'on' : ''}" data-action="date" data-date="${d}">
      ${d === from ? '今日 ' : ''}${fmtDate(d)}${openByDate[d] ? '' : '<span class="n">×</span>'}
    </button>`).join('');

  const daySlots = slots.filter((s) => s.date === st.date);
  const list = daySlots.length
    ? daySlots.map((s) => {
      const state = stateFor(s);
      const open = state === 'open';
      let rest;
      if (open) rest = st.mode === 'video' ? '<span class="badge b-open">予約できます</span>' : `<span class="badge b-open">残り${s.remaining}件</span>`;
      else if (state === 'full' && st.mode === 'video' && s.state === 'open') rest = '<span class="badge b-full">ビデオ通話は満枠</span>';
      else rest = `<span class="badge b-${state}">${STATE_TEXT[state]}</span>`;
      return `<button class="slot" data-action="pick" data-id="${s.id}" ${open ? '' : 'disabled'}>
        <span>${esc(s.start)}〜${esc(s.end)}</span>${rest}</button>`;
    }).join('')
    : '<p class="empty">この日は受付していません</p>';

  return `
    ${noticeBox()}
    <h2>買い方を選んでください</h2>
    <div class="modes">${modes}</div>
    <h2>配達日と時間を選んでください</h2>
    <div class="chips">${chips}</div>
    <div class="slots">${list}</div>
    ${areaNoteHtml() ? `<p class="sub" style="margin-top:12px">${areaNoteHtml()}</p>` : ''}
    <p class="sub" style="margin-top:12px">各時間枠の開始${st.settings.cutoffMinutes}分前で受付を締め切ります。お酒・タバコ・お薬は扱っていません。</p>
    ${policyHtml(false)}`;
}

async function currentSlot() {
  const slots = await store.listSlots(st.date, st.date);
  return slots.find((s) => s.id === st.slotId);
}

async function renderForm() {
  const slot = await currentSlot();
  const dl = `<datalist id="stores">${CONFIG.STORE_SUGGESTIONS.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>`;
  const items = st.draft.items.map((it, i) => `
    <div class="item">
      <div class="sub">商品 ${i + 1}</div>
      <input type="text" list="stores" placeholder="お店（例：ローソン）" data-item="${i}" data-field="store" value="${esc(it.store)}">
      <div class="row">
        <input type="text" placeholder="商品名（例：おにぎり 鮭）" data-item="${i}" data-field="name" value="${esc(it.name)}">
        <input type="number" min="1" max="99" inputmode="numeric" aria-label="個数" data-item="${i}" data-field="qty" value="${esc(it.qty)}">
      </div>
      <div class="foot">
        <label class="check"><input type="checkbox" data-item="${i}" data-field="noSub" ${it.noSub ? 'checked' : ''}>この商品は代わりNG（品切れなら買わない）</label>
        ${st.draft.items.length > 1 ? `<button class="linkbtn" data-action="rm-item" data-i="${i}">削除</button>` : ''}
      </div>
    </div>`).join('');

  return `
    ${dl}
    <div class="card"><div class="order-head"><strong>${slot ? esc(slotLabel(slot)) : ''}</strong>
      <button class="linkbtn" data-action="back-slot">変更</button></div></div>
    ${errBox()}
    <h2>どのお店で買いますか？</h2>
    <div class="stores">${storeTypeButtons()}</div>
    <p class="sub">商品代金は1回${yen(st.settings.spendLimit)}までです。お酒・タバコ・お薬は扱っていません。</p>
    ${st.mode === 'video' ? `
    <h2>ビデオ通話で一緒に選ぶ</h2>
    <div class="note">お店に着いたら、このLINEからビデオ通話をかけます。棚を映しながら一緒に選べます。
      通話に出られないときは、メモをもとにこちらで選びます。</div>
    <label class="f" for="vstore">お店（任意）</label>
    <input id="vstore" type="text" list="stores" data-field="store" placeholder="例：ローソン" value="${esc(st.draft.store)}">
    <label class="f" for="wishes">欲しいもののメモ</label>
    <textarea id="wishes" data-field="wishes" placeholder="例：新作のスイーツを見たい。夜ごはんになるもの。予算2,000円くらい">${esc(st.draft.wishes)}</textarea>
    <label class="f" for="vfall">ビデオ通話ができないとき（撮影できないお店・混んでいるとき）</label>
    ${optionSelect('vfall', 'videoFallback', VIDEO_FALLBACK, st.draft.videoFallback)}` : `
    <h2>買ってほしい商品</h2>
    ${items}
    <button class="btn small" data-action="add-item">＋ 商品を追加</button>
    <label class="f" for="stockout">品切れのとき</label>
    ${optionSelect('stockout', 'stockout', STOCKOUT, st.draft.stockout)}
    <p class="sub">代わりの商品が高くなるときは、LINEでご連絡します。</p>`}
    <h2>届け先</h2>
    <label class="f" for="zip">郵便番号</label>
    <div class="zipline">
      <input id="zip" type="text" inputmode="numeric" autocomplete="postal-code" data-field="zip" placeholder="123-4567" value="${esc(st.draft.zip)}">
      <span id="zipmsg" class="zipmsg ${zipMessage(st.draft.zip).cls}">${zipMessage(st.draft.zip).text}</span>
    </div>
    <div class="err" id="outnote" ${checkArea(st.draft.zip, st.settings.areaZips) === 'out' ? '' : 'hidden'}>
      申し訳ありません。この地域にはまだ配達できません。${areaNoteHtml() ? `<br>${areaNoteHtml()}` : ''}
      <br>この地域でも使いたい方は、LINEのトークで「エリア希望：町名」と送ってください。希望の多い地域から広げていきます。
    </div>
    ${areaNoteHtml() ? `<p class="sub">${areaNoteHtml()}</p>` : ''}
    <label class="f" for="address">住所（建物名・部屋番号まで）</label>
    <p class="sub" id="addrhint" hidden>郵便番号から町名まで入れました。続けて番地・建物名・部屋番号を入れてください。</p>
    <textarea id="address" data-field="address" placeholder="例：〇〇市△△町1-2-3 〇〇ハイツ101">${esc(st.draft.address)}</textarea>
    <label class="check" style="margin-top:10px"><input type="checkbox" data-field="stairs" ${st.draft.stairs ? 'checked' : ''}>3階以上で、エレベーターがない（＋${yen(st.settings.feeStairs)}）</label>
    ${st.settings.okihai ? `<label class="check" style="margin-top:6px"><input type="checkbox" data-field="okihai" ${st.draft.okihai ? 'checked' : ''}>不在なら置き配でOK（玄関の前に置いて、写真をLINEで送ります）</label>` : ''}
    <label class="f" for="phone">電話番号</label>
    <input id="phone" type="tel" data-field="phone" placeholder="090-1234-5678" value="${esc(st.draft.phone)}">
    <label class="f" for="memo">メモ（任意）</label>
    <textarea id="memo" data-field="memo" placeholder="例：着いたら電話してください。犬がいます">${esc(st.draft.memo)}</textarea>
    <button class="btn primary block" data-action="to-confirm">確認へ進む</button>`;
}

async function renderConfirm() {
  const slot = await currentSlot();
  const d = st.draft;
  const items = d.items.filter((it) => it.name.trim());
  const what = st.mode === 'video'
    ? `${d.store.trim() ? `<dt>お店</dt><dd>${esc(d.store)}</dd>` : ''}<dt>欲しいもの</dt><dd>${esc(d.wishes)}</dd>`
    : `<dt>商品</dt><dd><ul class="items">${items.map((it) => `<li>${esc(itemLine(it))}</li>`).join('')}</ul></dd>`;
  return `
    <h2>この内容で予約しますか？</h2>
    ${errBox()}
    <div class="card">
      <dl class="sum">
        <dt>日時</dt><dd>${slot ? esc(slotLabel(slot)) : ''}</dd>
        <dt>買い方</dt><dd>${MODE_LABEL[st.mode]}</dd>
        <dt>お店</dt><dd>${store.STORE_TYPES[d.storeType]}</dd>
        ${what}
        <dt>届け先</dt><dd>〒${esc(d.zip)} ${esc(d.address)}</dd>
        <dt>電話</dt><dd>${esc(d.phone)}</dd>
        ${st.mode === 'video' ? `<dt>通話NG時</dt><dd>${esc(VIDEO_FALLBACK[d.videoFallback])}</dd>` : `<dt>品切れ時</dt><dd>${esc(STOCKOUT[d.stockout])}</dd>`}
        <dt>不在時</dt><dd>${st.settings.okihai && d.okihai ? '置き配でOK' : '持ち帰り'}</dd>
        ${d.memo.trim() ? `<dt>メモ</dt><dd>${esc(d.memo)}</dd>` : ''}
      </dl>
    </div>
    ${feeHtml(store.calcFee(d.storeType, d.stairs, st.settings, st.mode))}
    ${policyHtml(true)}
    <div class="note">${esc(CONFIG.FEE_NOTE)}</div>
    <button class="btn primary block" data-action="submit" ${st.busy ? 'disabled' : ''}>予約を確定する</button>
    <button class="btn block" data-action="back-form">戻って直す</button>`;
}

function doneNote() {
  if (st.sentToChat) return 'このLINEのトークに予約内容を送りました。';
  if (store.CAN_NOTIFY && isDemoUser()) return '確認のメッセージをLINEでお送りしました。';
  return '「予約を見る」からいつでも確認できます。';
}

function renderDone() {
  const o = st.lastOrder;
  return `
    <div class="card done-box">
      <p>予約を受け付けました</p>
      <p class="big">#${o.no}</p>
      <p class="sub">受付番号です。${doneNote()}</p>
    </div>
    <button class="btn block" data-action="view" data-view="list">予約を見る</button>
    <button class="btn block" data-action="restart">続けて別の予約をする</button>`;
}

async function renderProfile() {
  const p = await store.getUser(st.user.id);
  if (st.profileDraft) {
    const d = st.profileDraft;
    return `
      <div class="card">
        <strong>登録している届け先を変える</strong>
        <label class="f" for="pzip">郵便番号</label>
        <input id="pzip" type="text" inputmode="numeric" autocomplete="postal-code" data-pfield="zip" placeholder="123-4567" value="${esc(d.zip)}">
        <label class="f" for="paddress">住所（建物名・部屋番号まで）</label>
        <textarea id="paddress" data-pfield="address">${esc(d.address)}</textarea>
        <label class="f" for="pphone">電話番号</label>
        <input id="pphone" type="tel" data-pfield="phone" value="${esc(d.phone)}">
        <label class="check" style="margin-top:10px"><input type="checkbox" data-pfield="stairs" ${d.stairs ? 'checked' : ''}>3階以上で、エレベーターがない</label>
        <div class="actions">
          <button class="btn primary" data-action="profile-save">保存する</button>
          <button class="btn" data-action="profile-cancel">やめる</button>
        </div>
      </div>`;
  }
  const body = p && p.address
    ? `<dl class="sum">
        <dt>住所</dt><dd>${p.zip ? `〒${esc(p.zip)} ` : ''}${esc(p.address)}</dd>
        <dt>電話</dt><dd>${esc(p.phone)}</dd>
        ${p.stairs ? '<dt>階段</dt><dd>3階以上・エレベーターなし</dd>' : ''}
      </dl>
      <div class="actions">
        <button class="btn small" data-action="profile-edit">変更する</button>
        <button class="btn small danger" data-action="profile-delete">登録を消す</button>
      </div>`
    : `<p class="sub">まだ登録されていません。最初の予約で入れた届け先が登録されます。</p>
       <div class="actions"><button class="btn small" data-action="profile-edit">今すぐ登録する</button></div>`;
  return `
    <div class="card">
      <div class="order-head"><strong>登録している届け先</strong></div>
      <p class="sub">ここに登録した届け先は、次の予約から自動で入ります。</p>
      ${body}
    </div>`;
}

async function renderList() {
  const orders = await store.listMyOrders(st.user.id);
  const profile = await renderProfile();
  if (!orders.length) return `${noticeBox()}${errBox()}${profile}<h2>予約</h2><p class="empty">まだ予約はありません</p>`;
  return noticeBox() + errBox() + profile + '<h2>予約</h2>' + orders.map((o) => `
    <div class="card ${o.status === 'cancelled' || o.status === 'done' ? 'faded' : ''}">
      <div class="order-head">
        <strong>${o.slot ? esc(slotLabel(o.slot)) : '（枠が削除されました）'}</strong>
        <span class="badge b-${o.status}">${STATUS[o.status]}</span>
      </div>
      <p class="sub">受付番号 #${o.no}</p>
      ${orderDetailHtml(o)}
      <p class="sub">届け先：${o.zip ? `〒${esc(o.zip)} ` : ''}${esc(o.address)}</p>
      ${o.fee !== undefined ? `<p class="sub">配達料：${yen(o.fee)}＋商品代金</p>` : ''}
      ${o.okihai ? '<p class="sub">不在のとき：置き配でOK</p>' : ''}
      <p class="sub">${o.mode === 'video' ? `ビデオ通話ができないとき：${esc(VIDEO_FALLBACK[o.videoFallback] || VIDEO_FALLBACK.photo)}` : `品切れのとき：${esc(STOCKOUT[o.stockout] || STOCKOUT.auto)}`}</p>
      ${o.canCancel ? `<div class="actions"><button class="btn small danger" data-action="cancel" data-id="${o.id}">キャンセルする</button></div>` : ''}
    </div>`).join('');
}

async function renderMsgs() {
  if (!isDemoUser()) { $msgs.innerHTML = ''; return; }
  const msgs = (await store.listMessages(st.user.id)).slice(-5).reverse();
  $msgs.innerHTML = `
    <section class="demo-line">
      <h3>LINEに届くメッセージ（デモ表示）</h3>
      <p class="sub">本番ではLINEのトークに届きます。
        いまのお客さん：<strong>${esc(st.user.name)}</strong>
        <button class="linkbtn" data-action="rename">名前を変える</button>
        <button class="linkbtn" data-action="switch-user">別のお客さんで試す</button></p>
      ${msgs.length ? msgs.map((m) => `<div class="bubble"><time>${new Date(m.at).toLocaleString('ja-JP')}</time>${esc(m.text)}</div>`).join('') : '<p class="sub">まだありません</p>'}
    </section>`;
}

function renderHeader() {
  document.getElementById('title').textContent = CONFIG.SERVICE_NAME;
  document.getElementById('who').textContent = `${st.user.name} さん`;
}

async function refreshAll() {
  renderHeader();
  await render();
  await renderMsgs();
}

// ---------- 入力 ----------
function onField(e) {
  const t = e.target;
  if (!st.draft || !t.dataset.field) return;
  const v = t.type === 'checkbox' ? t.checked : t.value;
  if (t.dataset.item !== undefined) st.draft.items[Number(t.dataset.item)][t.dataset.field] = v;
  else st.draft[t.dataset.field] = v;
  if (t.dataset.field === 'zip') { updateZipMsg(); autoFillAddress(st.draft, 'address'); }
}

// 登録情報の編集フォーム
function onProfileField(e) {
  const t = e.target;
  if (!st.profileDraft || !t.dataset.pfield) return;
  st.profileDraft[t.dataset.pfield] = t.type === 'checkbox' ? t.checked : t.value;
  if (t.dataset.pfield === 'zip') autoFillAddress(st.profileDraft, 'paddress');
}
document.addEventListener('input', onProfileField);
document.addEventListener('change', onProfileField);

// 郵便番号が7桁そろったら、住所欄に「都道府県＋市区町村＋町名」を入れる。
// お客さんが自分で書いた住所は消さない（自動で入れた部分だけ差し替える）。
async function autoFillAddress(obj, elId) {
  const zip = obj.zip;
  if (normalizeZip(zip).length !== 7 || checkArea(zip, st.settings.areaZips) === 'out') return;
  const found = await lookupAddress(zip);
  if (!found || obj.zip !== zip) return; // 待っている間に書き換えられたら何もしない
  const cur = obj.address;
  let next;
  if (!cur.trim()) next = found;
  else if (st.autoAddr && cur.startsWith(st.autoAddr)) next = found + cur.slice(st.autoAddr.length);
  else return;
  st.autoAddr = found;
  obj.address = next;
  const el = document.getElementById(elId);
  if (!el) return;
  el.value = next;
  el.focus();
  el.setSelectionRange(next.length, next.length);
  const hint = document.getElementById('addrhint');
  if (hint) hint.hidden = false;
}
document.addEventListener('input', onField);
document.addEventListener('change', onField);

function validateDraft() {
  const d = st.draft;
  if (st.mode === 'list' && !d.items.some((it) => it.name.trim())) return '商品名を1つ以上入れてください。';
  if (st.mode === 'video' && !d.wishes.trim()) return '欲しいもののメモを入れてください（「甘いもの」「夜ごはん」くらいでも大丈夫です）。';
  const area = checkArea(d.zip, st.settings.areaZips);
  if (area === 'invalid') return '郵便番号を7桁で入れてください。';
  if (area === 'out') return '申し訳ありません。この郵便番号の地域は配達エリア外です。';
  if (!d.address.trim()) return '届け先の住所を入れてください。';
  if (!d.phone.trim()) return '電話番号を入れてください。';
  if (!/^[0-9０-９+\-－ ()（）]{8,}$/.test(d.phone.trim())) return '電話番号を確認してください。';
  return '';
}

const actions = {
  async view(b) { st.view = b.dataset.view; st.error = ''; st.notice = ''; st.profileDraft = null; if (st.step === 'done') st.step = 'slot'; },
  async date(b) { st.date = b.dataset.date; st.notice = ''; },
  async mode(b) { st.mode = b.dataset.mode; st.notice = ''; },
  async storetype(b) { st.draft.storeType = b.dataset.type; },
  async pick(b) {
    st.slotId = b.dataset.id;
    if (!st.draft) st.draft = await newDraft();
    st.step = 'form'; st.error = ''; st.notice = '';
  },
  async 'back-slot'() { st.step = 'slot'; st.error = ''; },
  async 'back-form'() { st.step = 'form'; st.error = ''; },
  async 'add-item'() { st.draft.items.push(emptyItem()); },
  async 'rm-item'(b) { st.draft.items.splice(Number(b.dataset.i), 1); },
  async 'to-confirm'() {
    st.error = validateDraft();
    if (!st.error) st.step = 'confirm';
  },
  async submit() {
    if (!st.draft.agree) { st.error = 'キャンセル・不在のときのルールを確認して、チェックを入れてください。'; return; }
    st.busy = true; st.error = '';
    try {
      st.lastOrder = await store.placeOrder(st.user, st.slotId, { ...st.draft, mode: st.mode });
      st.step = 'done'; st.draft = null; st.slotId = null;
      // LINEの中で開いていれば、予約内容をトークに送る（運営者の公式アカウントに届く）
      st.sentToChat = await sendToChat(orderText(st.lastOrder, st.lastOrder.slot, st.settings, '【予約しました】'));
    } catch (err) {
      if (['full', 'deadline', 'closed', 'past'].includes(err.code)) {
        st.step = 'slot'; st.notice = err.message; // 入力した商品は残したまま枠を選び直す
      } else {
        st.error = err.message;
      }
    } finally {
      st.busy = false;
    }
  },
  async restart() { st.step = 'slot'; st.draft = await newDraft(); },
  async cancel(b) {
    if (!confirm('この予約をキャンセルしますか？')) return;
    try {
      const o = await store.cancelMyOrder(st.user.id, b.dataset.id);
      st.notice = 'キャンセルしました。'; st.error = '';
      await sendToChat(`【予約をキャンセルしました】\n受付番号：#${o.no}`);
    }
    catch (err) { st.error = err.message; }
  },
  async 'profile-edit'() {
    const p = await store.getUser(st.user.id);
    st.profileDraft = { zip: p?.zip || '', address: p?.address || '', phone: p?.phone || '', stairs: !!p?.stairs };
    st.error = ''; st.notice = '';
  },
  async 'profile-cancel'() { st.profileDraft = null; st.error = ''; },
  async 'profile-save'() {
    const area = checkArea(st.profileDraft.zip, st.settings.areaZips);
    if (area === 'out') { st.error = 'この郵便番号の地域は配達エリア外です。登録はできますが、予約はできません。'; }
    try {
      await store.saveProfile(st.user, st.profileDraft);
      st.profileDraft = null;
      st.notice = '届け先を保存しました。';
      if (area !== 'out') st.error = '';
      st.draft = null; // 次の予約で新しい届け先が入るように
    } catch (err) { st.error = err.message; }
  },
  async 'profile-delete'() {
    if (!confirm('登録している届け先を消しますか？（これまでの予約の記録は消えません）')) return;
    await store.deleteProfile(st.user.id);
    st.notice = '届け先の登録を消しました。';
    st.draft = null;
  },
  async rename() {
    const name = prompt('お客さんの名前', st.user.name);
    if (name && name.trim()) st.user = setDemoUserName(name.trim());
  },
  async 'switch-user'() {
    const name = prompt('新しいお客さんの名前', 'デモ花子');
    if (!name || !name.trim()) return;
    st.user = newDemoUser(name.trim());
    st.step = 'slot'; st.draft = null; st.error = ''; st.notice = '';
  },
};

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b || !actions[b.dataset.action]) return;
  e.preventDefault();
  await actions[b.dataset.action](b);
  await refreshAll();
  if (['pick', 'to-confirm', 'submit', 'back-slot', 'view'].includes(b.dataset.action)) window.scrollTo(0, 0);
});

// 管理画面など別タブでデータが変わったら、入力中でなければ描き直す
store.subscribe(() => {
  if (st.view === 'list' || st.step === 'slot' || st.step === 'done') render();
  renderMsgs();
});

// 時間が経つと締切が変わるので、1分ごとに枠を描き直す
setInterval(() => { if (st.view === 'book' && st.step === 'slot') render(); }, 60000);

(async function init() {
  try {
    st.user = await getCustomer();
    await store.ensureSeed(CONFIG.DAYS_AHEAD);
    await refreshAll();
  } catch (err) {
    $main.innerHTML = `<div class="err">${esc(err.message)}</div>`;
  }
})();
