// 毎日1回実行し、
//   - Cerezo から「期限3日以内の課題」
//   - Zelkova から「翌日の授業（実日程ベース）」
// を取得して Discord (Webhook) に通知するスクリプト。
//
//   npm run notify
//
// 必要な環境変数 (.env):
//   MANABA_USER, MANABA_PASS（旧 FUKUYAMA_*/CEREZO_* も可）, DISCORD_WEBHOOK_URL
//   (任意) HEADLESS=false で画面表示
//
// 翌日の授業は、曜日固定の時間割ではなく Zelkova の実際の月間日程を参照するため、
// 補講・休講・祝日・振替授業が正しく反映される。

import { launch, login, fetchAssignments } from './lib/cerezo.mjs'
import {
  login as zelkovaLogin,
  fetchMonthSchedule,
  buildClassEvents,
} from './lib/zelkova.mjs'
import {
  PERIOD_TIMES,
  DEADLINE_WITHIN_DAYS,
  TZ_OFFSET,
  getUnivCredentials,
} from './config.mjs'

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

/** JSTでの「今」と、N日後まで */
function parseJst(dueStr) {
  // "YYYY-MM-DD HH:MM" を JST として Date 化
  if (!dueStr) return null
  return new Date(dueStr.replace(' ', 'T') + ':00' + TZ_OFFSET)
}

/** 今日/翌日の曜日ラベル(JST) */
function weekdayLabelJst(offsetDays = 0) {
  const now = new Date()
  // JSTの日付を得るため +9h して UTC曜日を読む
  const jst = new Date(now.getTime() + 9 * 3600 * 1000 + offsetDays * 86400 * 1000)
  return WEEKDAYS[jst.getUTCDay()]
}

/** 翌日(JST)の {date:'YYYY-MM-DD', year, month} を返す */
function tomorrowJst() {
  const jst = new Date(Date.now() + 9 * 3600 * 1000 + 86400 * 1000)
  const year = jst.getUTCFullYear()
  const month = jst.getUTCMonth() + 1
  const day = jst.getUTCDate()
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return { date, year, month }
}

function filterDeadlines(assignments) {
  const now = Date.now()
  const limit = now + DEADLINE_WITHIN_DAYS * 86400 * 1000
  return assignments
    .filter((a) => a.status === 'todo') // 未提出のみ
    .map((a) => ({ ...a, dueMs: parseJst(a.due)?.getTime() ?? null }))
    .filter((a) => a.dueMs !== null && a.dueMs >= now && a.dueMs <= limit)
    .sort((a, b) => a.dueMs - b.dueMs)
}

/** Zelkova の月間授業から、翌日分だけを時限順で返す */
function tomorrowClasses(classes, tomorrowDate) {
  return classes
    .filter((c) => c.date === tomorrowDate)
    .sort((a, b) => a.period - b.period)
}

function formatMessage(deadlines, classes) {
  const tomorrowLabel = weekdayLabelJst(1)
  const lines = []

  lines.push(`📣 **福山大学 デイリー通知**`)
  lines.push('')

  // 課題
  lines.push(`**⏰ 期限${DEADLINE_WITHIN_DAYS}日以内の課題**`)
  if (deadlines.length === 0) {
    lines.push('　本日、期限が近い課題はありません ✅')
  } else {
    for (const d of deadlines) {
      const remainMs = d.dueMs - Date.now()
      const remainH = Math.floor(remainMs / 3600000)
      const remain =
        remainH < 24 ? `残り${remainH}時間` : `残り${Math.floor(remainH / 24)}日`
      lines.push(`　• 〆${d.due}（${remain}）${d.title}`)
      lines.push(`　　${d.course} / <${d.link}>`)
    }
  }
  lines.push('')

  // 翌日の授業
  lines.push(`**📚 明日（${tomorrowLabel}曜）の授業**`)
  if (classes.length === 0) {
    lines.push('　明日の授業はありません 🎉')
  } else {
    for (const c of classes) {
      const t = PERIOD_TIMES[c.period]
      const time = t ? `${t.start}-${t.end}` : `${c.period}限`
      lines.push(`　• ${c.period}限 ${time}　${c.course}`)
    }
  }

  return lines.join('\n')
}

async function postToDiscord(webhookUrl, content) {
  // Discord の content 上限は 2000 文字
  const body = { content: content.slice(0, 1990) }
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    throw new Error(`Discord 投稿に失敗: ${res.status} ${await res.text()}`)
  }
}

async function main() {
  const { DISCORD_WEBHOOK_URL } = process.env
  const { user, pass } = getUnivCredentials()
  const dryRun = !DISCORD_WEBHOOK_URL
  const headless = process.env.HEADLESS !== 'false'

  const tomorrow = tomorrowJst()

  const { browser, page } = await launch({ headless })
  try {
    // --- Cerezo: 課題 ---
    console.log('▶ Cerezo にログイン中...')
    await login(page, user, pass)
    const assignments = await fetchAssignments(page)
    console.log(`✓ Cerezo 課題 ${assignments.length} 件 取得`)

    // --- Zelkova: 翌日の授業（実日程） ---
    console.log('▶ Zelkova にログイン中...')
    await zelkovaLogin(page, user, pass)
    const raw = await fetchMonthSchedule(page, tomorrow.year, tomorrow.month)
    const monthClasses = buildClassEvents(raw.kogi, {
      year: tomorrow.year,
      month: tomorrow.month,
    })
    console.log(`✓ Zelkova ${tomorrow.year}年${tomorrow.month}月 授業 ${monthClasses.length} コマ 取得`)

    const near = filterDeadlines(assignments)
    const classes = tomorrowClasses(monthClasses, tomorrow.date)
    const message = formatMessage(near, classes)

    console.log('\n----- 送信内容プレビュー -----\n' + message + '\n------------------------------\n')

    if (dryRun) {
      console.log('⚠ DISCORD_WEBHOOK_URL 未設定のため送信はスキップ（ドライラン）')
    } else {
      await postToDiscord(DISCORD_WEBHOOK_URL, message)
      console.log('✓ Discord に送信しました')
    }
  } catch (e) {
    console.error('✗ 失敗:', e.message)
    process.exitCode = 1
  } finally {
    await browser.close()
  }
}

main()
