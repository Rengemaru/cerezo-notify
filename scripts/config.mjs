// 福山大学の固定設定。

// 時限 → 開始・終了時刻（JST）。Cerezoの時間割には時刻が無いため補完に使う。
export const PERIOD_TIMES = {
  1: { start: '09:10', end: '10:40' },
  2: { start: '10:50', end: '12:20' },
  3: { start: '13:10', end: '14:40' },
  4: { start: '14:50', end: '16:20' },
  5: { start: '16:30', end: '18:00' },
}

// 期限が「何日以内」の課題を通知するか
export const DEADLINE_WITHIN_DAYS = 3

// タイムゾーン（日本）
export const TZ_OFFSET = '+09:00'

// 各システムのベースURL（CerezoもZelkovaも大学共通アカウントでログインする）
export const CEREZO_BASE = process.env.CEREZO_BASE_URL || 'https://cerezo.fukuyama-u.ac.jp'
export const ZELKOVA_BASE = process.env.ZELKOVA_BASE_URL || 'https://zelkova.fukuyama-u.ac.jp'

/**
 * 大学共通アカウントの認証情報を返す。
 * CerezoとZelkovaで同一のID/PWを使うため、MANABA_USER/PASS に一本化する。
 * （旧 .env 互換のため FUKUYAMA_USER/PASS, CEREZO_USER/PASS もフォールバックで受け付ける）
 */
export function getUnivCredentials() {
  const user =
    process.env.MANABA_USER || process.env.FUKUYAMA_USER || process.env.CEREZO_USER
  const pass =
    process.env.MANABA_PASS || process.env.FUKUYAMA_PASS || process.env.CEREZO_PASS
  return { user, pass }
}
