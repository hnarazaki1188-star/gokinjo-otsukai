# ご近所お使いサービス LINE予約（試作）

仕様の叩き台: https://claude.ai/artifact/VfWgtr81wmJW8q97beToMs

## 動かし方

```powershell
powershell -ExecutionPolicy Bypass -File konbini\serve.ps1
```

- お客さん用: http://localhost:8430/ （`?view=list` を付けると「予約を見る」から開く。LINEのリッチメニューの2つのボタンに使う想定）
- 管理画面: http://localhost:8430/admin.html （デモのパスコードは `config.js` の `ADMIN_PASSCODE`）

今は **デモモード** で、データはブラウザの localStorage にだけ保存される。
同じブラウザで2つのタブを開くと、お客さん側と管理側でデータが共有される。
LINEに届くメッセージは、お客さん画面の下に「デモ表示」として出る。

## ファイル

| ファイル | 役割 |
| --- | --- |
| `index.html` / `app.js` | お客さん用の予約画面（LIFFで開く想定） |
| `admin.html` / `admin.js` | 管理画面（注文・時間枠・設定） |
| `store.js` | データの読み書きの入り口。`config.js` の `MODE` で保存先を切り替える |
| `store-demo.js` | デモ版の保存先（ブラウザの localStorage） |
| `store-firebase.js` / `firebase.js` | 本番版の保存先（Cloud Firestore）と Firebase のログイン |
| `rules.js` | 料金・枠の空き・入力チェックなど、保存先に関係なく同じルール |
| `firestore.rules` | Firestore のセキュリティルール（コンソールに貼る） |
| `auth.js` | お客さんの識別（LINEログイン / 匿名ログイン / デモ用ユーザー）と、LINEのトークへの送信 |
| `config.js` | モード、Firebase の設定、LIFF ID、サービス名など |
| `util.js` | 日付やステータス表示、郵便番号の配達エリア判定などの共通関数 |
| `zip.js` | 郵便番号から住所を引く（YubinBango の公開データ。送るのは頭3桁だけ） |
| `serve.ps1` | ローカル確認用のサーバー（ポート8430） |

## できていること

- 時間枠ごとの残り件数表示。満枠・締切・受付停止の枠は選べない
- 予約の確定時に、もう一度上限をチェック（同時に予約されても上限を超えない。本番は Firestore のトランザクション）
- リストで頼む / ビデオ通話で一緒に選ぶ、お店の種類ごとの配達料、3階以上の階段の追加料金
- 郵便番号で配達エリアを判定し、住所を自動で入れる。届け先は次回から自動で入る
- 締切前で、まだ買い物を始めていない予約だけ、お客さんがキャンセルできる
- 管理画面: 日付ごとの注文一覧、受付済→買い物中→配達中→完了、キャンセル、時間枠と料金・エリアの設定
- 本番モード: Firestore に保存、管理画面はメールアドレスとパスワードでログイン、予約内容をLINEのトークに送る

## 本番にする

手順は [SETUP.md](SETUP.md) にまとめてある。
