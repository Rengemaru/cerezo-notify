# プロジェクトメモ（AIエージェント向け）

## ⚠️ 機密ファイル — 絶対に読まない / コミットしない

リポジトリ直下に Google サービスアカウントの秘密鍵 JSON が置かれている（`.gitignore` 済み）。
ファイル名はプロジェクト固有の文字列を含むため、ここには記載しない。

**AIアシスタントはこの鍵ファイルの中身を Read / cat / 出力してはいけない。**
これはカレンダー書き出し用のサービスアカウント鍵で、漏洩すると第三者にカレンダーを
操作される。参照が必要な処理（export-calendar）は `.env` の `GOOGLE_SA_KEY`
または環境変数経由で読み込む設計なので、鍵ファイルを直接開く必要はない。

同様に `.env`（アカウント認証情報・Discord Webhook・各種トークン等）も読まない・コミットしない。

## このリポジトリについて

学内 LMS (manaba) / 学内ポータルから情報取得し、Discord通知・Google カレンダー登録・
Todoist タスク登録を行う個人用自動化ツール。運用は別の private リポジトリで行う。

- `npm run notify` — 期限が近い課題・翌日の授業を Discord へ通知（毎日）。
  未提出課題は Todoist にも登録し、Todoist 上で完了済みのものは通知から除外する。
- `npm run export-calendar` — 翌月の授業日程を Google カレンダーへ登録（毎月10日）。

## 設定・秘密情報

- 秘密情報・接続先はすべて `.env`（ローカル）/ GitHub Secrets（CI）経由で与える。
  コードには機関を特定する既定値（URL等）を持たせない。
- 主な環境変数: `MANABA_USER` / `MANABA_PASS` / `CEREZO_BASE_URL` / `ZELKOVA_BASE_URL` /
  `DISCORD_WEBHOOK_URL` / `GOOGLE_SA_KEY` / `GOOGLE_CALENDAR_ID` / `TODOIST_API_TOKEN`。
  雛形は `.env.example` を参照。
