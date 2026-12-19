// サービス全体の設定。本番前にここを書き換える。
export const CONFIG = {
  // 'demo'     = データをこのブラウザの中だけに保存する試作モード。
  //              同じブラウザで index.html（お客さん）と admin.html（管理）を開くと、データが共有される。
  // 'firebase' = Cloud Firestore に保存する本番モード。下の FIREBASE を入れてから切り替える。
  MODE: 'demo',

  // Firebase のコンソール > プロジェクトの設定 > 全般 > マイアプリ にある設定をそのまま貼る。
  // （この値は公開されても大丈夫なもの。守るのは firestore.rules の役目）
  FIREBASE: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
  },

  // LINE Developers で作った LIFF アプリの ID。空のときは LINE を使わずに動く（ブラウザで試す用）。
  LIFF_ID: '2013281204-6wpXNM3t',

  // 管理画面のパスコード（デモモードだけで使う。本番はメールアドレスとパスワードでログイン）
  ADMIN_PASSCODE: '1234',

  SERVICE_NAME: 'ご近所お使いサービス',
  // 支払い方法（確認画面・ルール・LINEに送る文に出す）
  PAYMENT: '現金かPayPay',
  FEE_NOTE: 'お届けのときに、配達料と商品代金（レシートの金額）をまとめて、現金かPayPayでお支払いください。',

  // お客さんが予約できる日数（今日から何日先まで）
  DAYS_AHEAD: 7,

  // 店舗名の入力候補
  STORE_SUGGESTIONS: ['セブン-イレブン', 'ファミリーマート', 'ローソン', 'ミニストップ', 'デイリーヤマザキ',
    'ドラッグストアモリ', 'コスモス', 'トライアル', 'どこでもOK'],
};
