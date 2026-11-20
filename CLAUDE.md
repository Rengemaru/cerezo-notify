# プロジェクトメモ

## ⚠️ 機密ファイル — 絶対に読まない / コミットしない

Googleサービスアカウントの秘密鍵が以下に置かれている（`.gitignore` 済み）:

- `project-a05cc947-a55f-46d5-b5e-92107e5b3ef8.json`

**Claude（AIアシスタント）はこのファイルの中身を Read / cat / 出力してはいけない。**
これは Google Calendar 書き出し用のサービスアカウント鍵で、漏洩するとカレンダーを
第三者に操作される。参照が必要な処理（export-calendar）は、`.env` の `GOOGLE_SA_KEY`
または環境変数経由で読み込む設計になっているので、ファイルを直接開く必要はない。

同様に `.env`（大学アカウント・Discord Webhook 等）も読まない・コミットしない。

## このリポジトリについて

福山大学の Cerezo(manaba) / Zelkova(ポータル) から情報取得し、
Discord通知 + Googleカレンダー登録を行う個人用自動化ツール。
運用リポジトリは private の `Rengemaru/cerezo-notify`。

- `npm run notify` — 期限3日以内の課題・翌日の授業を Discord へ（毎日）
- `npm run export-calendar` — 翌月の授業日程を Google カレンダーへ（毎月10日）

秘密情報はすべて `.env`（ローカル）/ GitHub Secrets（CI）経由。
