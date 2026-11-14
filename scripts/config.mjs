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
