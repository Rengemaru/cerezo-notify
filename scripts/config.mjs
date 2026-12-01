// 共通の固定設定。

// 時限 → 開始・終了時刻（JST）。LMSの時間割には時刻が無いため補完に使う。
export const PERIOD_TIMES = {
  1: { start: '09:10', end: '10:40' },
  2: { start: '10:50', end: '12:20' },
  3: { start: '13:10', end: '14:40' },
  4: { start: '14:50', end: '16:20' },
  5: { start: '16:30', end: '18:00' },
}

// 期限が「何日以内」の課題を通知するか
export const DEADLINE_WITHIN_DAYS = 7

// タイムゾーン（日本）
export const TZ_OFFSET = '+09:00'

// 各システムのベースURL。特定機関を示す情報はコードに持たせず、必ず環境変数で与える。
// （.env / GitHub Secrets 側で CEREZO_BASE_URL / ZELKOVA_BASE_URL を設定すること）
export const CEREZO_BASE = process.env.CEREZO_BASE_URL
export const ZELKOVA_BASE = process.env.ZELKOVA_BASE_URL

/**
 * 共通アカウントの認証情報を返す。
 * LMSとポータルで同一のID/PWを使うため、MANABA_USER/PASS に一本化する。
 */
export function getUnivCredentials() {
  return { user: process.env.MANABA_USER, pass: process.env.MANABA_PASS }
}
