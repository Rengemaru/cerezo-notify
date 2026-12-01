// 月1回実行し、ポータルから「翌月の授業日程」を取得して Google カレンダーに登録する。
//
//   npm run export-calendar            # 翌月分を書き出し
//   npm run export-calendar -- 2027 1  # 年月を指定して書き出し
//
// 必要な環境変数 (.env / Secrets):
//   MANABA_USER, MANABA_PASS, GOOGLE_SA_KEY, GOOGLE_CALENDAR_ID
//   (任意) HEADLESS=false
//
// 重複防止: 各予定に extendedProperties のマーカー(classKey)を付け、
// 既存の同キー予定があればスキップする（再実行しても二重登録されない）。

import { launch } from './lib/cerezo.mjs'
import {
  login as zelkovaLogin,
  fetchMonthSchedule,
  buildClassEvents,
} from './lib/zelkova.mjs'
import { getUnivCredentials } from './config.mjs'
import { makeAuth, listExistingEvents, insertEvent } from './lib/gcal.mjs'

/** 翌月の {year, month} を返す（JST基準） */
function nextMonth() {
  const now = new Date(Date.now() + 9 * 3600 * 1000) // JST
  let y = now.getUTCFullYear()
  let m = now.getUTCMonth() + 2 // getUTCMonth:0-11 → +1で今月, +2で翌月
  if (m > 12) {
    m -= 12
    y += 1
  }
  return { year: y, month: m }
}

async function main() {
  // 引数で年月指定があれば使う
  const [argY, argM] = process.argv.slice(2)
  const { year, month } =
    argY && argM ? { year: Number(argY), month: Number(argM) } : nextMonth()

  const { user, pass } = getUnivCredentials()
  const { GOOGLE_SA_KEY, GOOGLE_CALENDAR_ID } = process.env
  const headless = process.env.HEADLESS !== 'false'
  const dryRun = !GOOGLE_SA_KEY || !GOOGLE_CALENDAR_ID

  console.log(`▶ 対象: ${year}年${month}月 の授業日程`)

  const { browser, page } = await launch({ headless })
  let classes
  try {
    console.log('▶ Zelkova にログイン中...')
    await zelkovaLogin(page, user, pass)
    const raw = await fetchMonthSchedule(page, year, month)
    classes = buildClassEvents(raw.kogi, { year, month })
    console.log(`✓ 授業 ${classes.length} コマ を取得`)
  } finally {
    await browser.close()
  }

  if (classes.length === 0) {
    console.log('対象月の授業がありません（休業期間等）。終了します。')
    return
  }

  // プレビュー
  const byDate = {}
  for (const c of classes) (byDate[c.date] = byDate[c.date] || []).push(c)
  console.log('\n----- 登録予定プレビュー -----')
  for (const d of Object.keys(byDate).sort()) {
    const line = byDate[d].map((c) => `${c.period}限 ${c.course}`).join(' / ')
    console.log(`${d}  ${line}`)
  }
  console.log('------------------------------\n')

  if (dryRun) {
    console.log(
      '⚠ GOOGLE_SA_KEY / GOOGLE_CALENDAR_ID 未設定のため登録はスキップ（ドライラン）'
    )
    return
  }

  // Google カレンダーへ登録（重複はスキップ）
  const auth = makeAuth(GOOGLE_SA_KEY)
  const timeMin = `${year}-${String(month).padStart(2, '0')}-01T00:00:00+09:00`
  const nextM = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 }
  const timeMax = `${nextM.y}-${String(nextM.m).padStart(
    2,
    '0'
  )}-01T00:00:00+09:00`

  const existing = await listExistingEvents(
    auth,
    GOOGLE_CALENDAR_ID,
    timeMin,
    timeMax
  )
  let added = 0
  let skipped = 0
  for (const c of classes) {
    if (existing.has(c.key)) {
      skipped++
      continue
    }
    await insertEvent(auth, GOOGLE_CALENDAR_ID, c)
    added++
  }
  console.log(
    `✓ Googleカレンダーに登録: 新規 ${added} 件 / 既存スキップ ${skipped} 件`
  )
}

main().catch((e) => {
  console.error('✗ 失敗:', e.message)
  process.exitCode = 1
})
