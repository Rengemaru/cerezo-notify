// 学内ポータルへのログインと授業日程取得。
// FullCalendar の裏にある JSON API (KogiCalendar/HoshuCalendar/CampusCalendar) は
// anti-forgery で保護されており直叩きできないため、
// 実際にページのカレンダーを操作して、ページ自身が出す正規のAPI通信を傍受する。

import { ZELKOVA_BASE, PERIOD_TIMES, TZ_OFFSET } from '../config.mjs'

/** ポータルにログイン（UserName/Password + __RequestVerificationToken フォーム） */
export async function login(page, user, pass) {
  if (!user || !pass) throw new Error('アカウントの認証情報が未設定です')
  if (!ZELKOVA_BASE) throw new Error('ZELKOVA_BASE_URL が未設定です')
  await page.goto(`${ZELKOVA_BASE}/portal/Account/Login`, {
    waitUntil: 'domcontentloaded',
  })
  await page.fill('input[name="UserName"]', user)
  await page.fill('input[name="Password"]', pass)
  await Promise.all([
    page.waitForLoadState('networkidle'),
    page.click('button[type="submit"], input[type="submit"]'),
  ])
  if (page.url().includes('/Account/Login')) {
    throw new Error('Zelkova ログインに失敗しました（ID/PWを確認してください）')
  }
}

/**
 * 指定月の授業日程を取得する。
 * ページのFullCalendarを対象月・月表示に切り替え、その際に発生する
 * KogiCalendar(講義)/HoshuCalendar(補講)/CampusCalendar(行事) のレスポンスを傍受する。
 *
 * @param {import('playwright').Page} page
 * @param {number} year  例 2026
 * @param {number} month 1-12
 * @returns {Promise<{kogi:any[], hoshu:any[], campus:any[]}>}
 */
export async function fetchMonthSchedule(page, year, month) {
  const captured = { kogi: [], hoshu: [], campus: [] }

  const onResponse = async (res) => {
    const url = res.url()
    if (!/\/portal\/api\/(Kogi|Hoshu|Campus)Calendar/.test(url)) return
    try {
      const json = await res.json()
      const arr = Array.isArray(json) ? json : json.events || json.data || []
      if (!Array.isArray(arr)) return
      if (/KogiCalendar/.test(url)) captured.kogi.push(...arr)
      else if (/HoshuCalendar/.test(url)) captured.hoshu.push(...arr)
      else if (/CampusCalendar/.test(url)) captured.campus.push(...arr)
    } catch (_) {
      /* JSON以外は無視 */
    }
  }
  page.on('response', onResponse)

  try {
    await page.goto(`${ZELKOVA_BASE}/portal/`, { waitUntil: 'networkidle' })

    // FullCalendar を対象月の月表示に切り替える（ページ内のjQuery/FullCalendarを使う）
    // FullCalendar v3 は初期化した要素に "fc" クラスを付与するので、それを掴む。
    const target = `${year}-${String(month).padStart(2, '0')}-15`
    const navResult = await page.evaluate((target) => {
      const $ = window.jQuery
      if (!$ || !$.fn || !$.fn.fullCalendar) return 'no-jquery-fullcalendar'
      const cal = $('.fc').first()
      if (!cal.length) return 'no-fc-element'
      try {
        cal.fullCalendar('changeView', 'month')
        cal.fullCalendar('gotoDate', target)
        return 'ok'
      } catch (e) {
        return 'error:' + e.message
      }
    }, target)
    captured.navResult = navResult

    // 傍受完了を待つ（月範囲のAPI応答が返るまで）
    await page.waitForTimeout(3500)
  } finally {
    page.off('response', onResponse)
  }

  return captured
}

/**
 * KogiCalendar の生イベント配列を、Googleカレンダー登録用の授業イベントに変換する。
 * - title "3 ソフトウェア開発演習" → period=3, course=ソフトウェア開発演習
 * - 日付+時限時刻(PERIOD_TIMES) から開始/終了のISO時刻(JST)を生成
 * - (日付+時限+講義名) で重複除去（カレンダー操作中に複数回取得されるため）
 *
 * @param {any[]} kogi
 * @param {{year:number, month:number}} [range] 指定時はその月のみに絞る(1-12)
 * @returns {{date:string, period:number, course:string, start:string, end:string, key:string}[]}
 */
export function buildClassEvents(kogi, range) {
  const seen = new Set()
  const out = []
  for (const ev of kogi) {
    if (!ev || !ev.start || typeof ev.title !== 'string') continue
    const date = ev.start.slice(0, 10) // YYYY-MM-DD
    if (range) {
      const ym = `${range.year}-${String(range.month).padStart(2, '0')}`
      if (!date.startsWith(ym)) continue
    }
    const m = ev.title.trim().match(/^(\d+)\s+(.*)$/)
    if (!m) continue // 時限プレフィックスが無いものは授業でないとみなす
    const period = Number(m[1])
    const course = m[2].trim()
    const t = PERIOD_TIMES[period]
    if (!t) continue // 未知の時限(6限以降など時刻未定義)はスキップ

    const key = `${date}|${period}|${course}`
    if (seen.has(key)) continue
    seen.add(key)

    out.push({
      date,
      period,
      course,
      start: `${date}T${t.start}:00${TZ_OFFSET}`,
      end: `${date}T${t.end}:00${TZ_OFFSET}`,
      key,
    })
  }
  out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
  return out
}
