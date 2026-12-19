// 郵便番号 → 住所（都道府県・市区町村・町名）
// 公開されている YubinBango のデータを使う。送るのは郵便番号の頭3桁だけで、キーは不要。
import { normalizeZip } from './util.js';

const PREFS = ['', '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県',
  '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県',
  '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県', '鳥取県', '島根県',
  '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県', '熊本県',
  '大分県', '宮崎県', '鹿児島県', '沖縄県'];

const cache = new Map(); // 頭3桁 → Promise<データ>

function loadChunk(head) {
  if (!cache.has(head)) {
    const p = fetch(`https://yubinbango.github.io/yubinbango-data/data/${head}.js`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('not found'))))
      .then((t) => JSON.parse(t.slice(t.indexOf('(') + 1, t.lastIndexOf(')'))))
      .catch((e) => { cache.delete(head); throw e; });
    cache.set(head, p);
  }
  return cache.get(head);
}

// 見つかれば「東京都千代田区千代田」のような文字列、見つからなければ null
export async function lookupAddress(zip) {
  const z = normalizeZip(zip);
  if (z.length !== 7) return null;
  try {
    const data = await loadChunk(z.slice(0, 3));
    const hit = data[z];
    if (!hit) return null;
    const [pref, city, town] = hit;
    return `${PREFS[Number(pref)] || ''}${city || ''}${town || ''}`;
  } catch (e) {
    return null; // 通信できないときは手で入れてもらう
  }
}
