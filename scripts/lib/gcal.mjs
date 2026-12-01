// Google カレンダー連携（サービスアカウント方式）。
// サービスアカウントのJSON鍵でJWT認証し、共有されたカレンダーに予定を登録/更新する。

import { JWT } from 'google-auth-library'
import { readFileSync, existsSync } from 'node:fs'

const SCOPE = 'https://www.googleapis.com/auth/calendar'
const API = 'https://www.googleapis.com/calendar/v3'

// このツールが作成した予定を識別するためのマーカー（重複防止・一括削除用）
export const MARKER_KEY = 'cerezoNotify'
export const MARKER_VALUE = 'class-schedule'

/**
 * JWTクライアントを作る。saKey は次のいずれでも良い:
 *  - サービスアカウントJSONの中身の文字列（"{...}"）
 *  - JSON鍵ファイルへのパス（"/path/to/key.json"）
 *  - パース済みオブジェクト
 */
export function makeAuth(saKey) {
  let key
  if (typeof saKey === 'string') {
    const s = saKey.trim()
    if (s.startsWith('{')) key = JSON.parse(s)
    else if (existsSync(s)) key = JSON.parse(readFileSync(s, 'utf8'))
    else
      throw new Error(
        'GOOGLE_SA_KEY が不正です（JSON本体でもファイルパスでもない）'
      )
  } else {
    key = saKey
  }
  return new JWT({
    email: key.client_email,
    key: key.private_key,
    scopes: [SCOPE],
  })
}

async function authedFetch(auth, url, options = {}) {
  const token = await auth.getAccessToken()
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token.token || token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })
  if (!res.ok) {
    throw new Error(`Google Calendar API ${res.status}: ${await res.text()}`)
  }
  return res.status === 204 ? null : res.json()
}

/**
 * このツールが作成した既存予定を、指定期間から取得する（重複判定用）。
 * privateExtendedProperty でマーカー付き予定だけを対象にする。
 * @returns {Promise<Map<string, {id:string}>>} classKey -> event
 */
export async function listExistingEvents(auth, calendarId, timeMin, timeMax) {
  const map = new Map()
  let pageToken
  do {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      maxResults: '2500',
      privateExtendedProperty: `${MARKER_KEY}=${MARKER_VALUE}`,
    })
    if (pageToken) params.set('pageToken', pageToken)
    const data = await authedFetch(
      auth,
      `${API}/calendars/${encodeURIComponent(calendarId)}/events?${params}`
    )
    for (const ev of data.items || []) {
      const key = ev.extendedProperties?.private?.classKey
      if (key) map.set(key, ev)
    }
    pageToken = data.nextPageToken
  } while (pageToken)
  return map
}

/** 授業イベントを1件登録する */
export function insertEvent(auth, calendarId, cls) {
  const body = {
    summary: cls.course,
    start: { dateTime: cls.start, timeZone: 'Asia/Tokyo' },
    end: { dateTime: cls.end, timeZone: 'Asia/Tokyo' },
    description: `${cls.period}限\n（Cerezo/Zelkova より自動登録）`,
    extendedProperties: {
      private: { [MARKER_KEY]: MARKER_VALUE, classKey: cls.key },
    },
  }
  return authedFetch(
    auth,
    `${API}/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: 'POST', body: JSON.stringify(body) }
  )
}

/** 既存予定を削除する（クリーンアップ用） */
export function deleteEvent(auth, calendarId, eventId) {
  return authedFetch(
    auth,
    `${API}/calendars/${encodeURIComponent(calendarId)}/events/${eventId}`,
    { method: 'DELETE' }
  )
}
