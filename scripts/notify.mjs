// 毎日1回実行し、
//   - LMS から「期限N日以内の課題」
//   - ポータルから「翌日の授業（実日程ベース）」
// を取得して Discord (Webhook) に通知するスクリプト。
//
// さらに TODOIST_API_TOKEN がある場合:
//   - 未提出の課題を Todoist のタスクとして登録する（重複は content 照合でスキップ）
//   - Todoist 上で「完了」にした課題は、期限が近くても Discord 通知から除外する
//
//   npm run notify
//
// 必要な環境変数 (.env):
//   MANABA_USER, MANABA_PASS, CEREZO_BASE_URL, ZELKOVA_BASE_URL, DISCORD_WEBHOOK_URL
//   (任意) TODOIST_API_TOKEN, HEADLESS=false で画面表示
//
// 翌日の授業は、曜日固定の時間割ではなくポータルの実際の月間日程を参照するため、
// 補講・休講・祝日・振替授業が正しく反映される。

import { launch, login, fetchAssignments } from './lib/cerezo.mjs'
import {
  login as zelkovaLogin,
  fetchMonthSchedule,
  buildClassEvents,
} from './lib/zelkova.mjs'
import {
  taskContent,
  listActiveContents,
  listCompletedContents,
  addTask,
} from './lib/todoist.mjs'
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
  const jst = new Date(
    now.getTime() + 9 * 3600 * 1000 + offsetDays * 86400 * 1000
  )
  return WEEKDAYS[jst.getUTCDay()]
}

/** 翌日(JST)の {date:'YYYY-MM-DD', year, month} を返す */
function tomorrowJst() {
  const jst = new Date(Date.now() + 9 * 3600 * 1000 + 86400 * 1000)
  const year = jst.getUTCFullYear()
  const month = jst.getUTCMonth() + 1
  const day = jst.getUTCDate()
  const date = `${year}-${String(month).padStart(2, '0')}-${String(
    day
  ).padStart(2, '0')}`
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

/** ポータルの月間授業から、翌日分だけを時限順で返す */
function tomorrowClasses(classes, tomorrowDate) {
  return classes
    .filter((c) => c.date === tomorrowDate)
    .sort((a, b) => a.period - b.period)
}

/** 課題の due "YYYY-MM-DD HH:MM" → Todoist 用 RFC3339(JST) */
function toDueDatetime(dueStr) {
  if (!dueStr) return null
  return dueStr.replace(' ', 'T') + ':00' + TZ_OFFSET
}

/**
 * Todoist 連携。
 *  1) 未提出課題を Todoist タスクとして登録（既存=アクティブ/完了 と content 照合して重複回避）
 *  2) Todoist で完了済みの課題 content 集合を返す（Discord 通知の抑制に使う）
 * @returns {Promise<{completed:Set<string>, added:number}>}
 */
async function syncTodoist(token, assignments) {
  const [activeContents, completedContents] = await Promise.all([
    listActiveContents(token),
    listCompletedContents(token),
  ])
  const existing = new Set([...activeContents, ...completedContents])

  // 未提出かつ締切ありの課題を登録対象にする
  const todo = assignments.filter((a) => a.status === 'todo' && a.due)

  let added = 0
  for (const a of todo) {
    const content = taskContent(a)
    if (existing.has(content)) continue // 既にアクティブ or 完了済み
    await addTask(token, {
      content,
      description: a.link ? `Cerezo: ${a.link}` : undefined,
      dueDatetime: toDueDatetime(a.due),
    })
    existing.add(content)
    added++
  }
  return { completed: completedContents, added }
}

function formatMessage(deadlines, classes, todoistError) {
  const tomorrowLabel = weekdayLabelJst(1)
  const lines = []

  lines.push(`📣 **デイリー通知**`)
  lines.push('')

  // Todoist 連携でエラーが起きた場合はここで可視化する（APIバージョン変更などの検知用）
  if (todoistError) {
    lines.push(`⚠️ **Todoist連携エラー**: ${todoistError}`)
    lines.push('')
  }

  // 課題
  lines.push(`**⏰ 期限${DEADLINE_WITHIN_DAYS}日以内の課題**`)
  if (deadlines.length === 0) {
    lines.push('　本日、期限が近い課題はありません ✅')
  } else {
    for (const d of deadlines) {
      const remainMs = d.dueMs - Date.now()
      const remainH = Math.floor(remainMs / 3600000)
      const remain =
        remainH < 24
          ? `残り${remainH}時間`
          : `残り${Math.floor(remainH / 24)}日`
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

// Discord の content 上限(2000字)を超えないよう、行単位でチャンクに分割する。
// これにより課題が多い日でも「翌日の授業」が切り捨てられず、複数メッセージで送られる。
function splitForDiscord(content, limit = 1990) {
  const chunks = []
  let cur = ''
  for (const line of content.split('\n')) {
    if (line.length > limit) {
      // 1行が上限を超える稀なケースは強制分割する
      if (cur) {
        chunks.push(cur)
        cur = ''
      }
      for (let i = 0; i < line.length; i += limit) {
        chunks.push(line.slice(i, i + limit))
      }
      continue
    }
    const candidate = cur ? `${cur}\n${line}` : line
    if (candidate.length > limit) {
      chunks.push(cur)
      cur = line
    } else {
      cur = candidate
    }
  }
  if (cur) chunks.push(cur)
  return chunks
}

async function postToDiscord(webhookUrl, content) {
  const chunks = splitForDiscord(content)
  for (const chunk of chunks) {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: chunk }),
    })
    if (!res.ok) {
      throw new Error(`Discord 投稿に失敗: ${res.status} ${await res.text()}`)
    }
  }
}

async function main() {
  const { DISCORD_WEBHOOK_URL, TODOIST_API_TOKEN } = process.env
  const { user, pass } = getUnivCredentials()
  const dryRun = !DISCORD_WEBHOOK_URL
  const headless = process.env.HEADLESS !== 'false'

  const tomorrow = tomorrowJst()

  const { browser, page } = await launch({ headless })
  try {
    // --- LMS: 課題 ---
    console.log('▶ Cerezo にログイン中...')
    await login(page, user, pass)
    const assignments = await fetchAssignments(page)
    console.log(`✓ Cerezo 課題 ${assignments.length} 件 取得`)

    // --- ポータル: 翌日の授業（実日程） ---
    console.log('▶ Zelkova にログイン中...')
    await zelkovaLogin(page, user, pass)
    const raw = await fetchMonthSchedule(page, tomorrow.year, tomorrow.month)
    const monthClasses = buildClassEvents(raw.kogi, {
      year: tomorrow.year,
      month: tomorrow.month,
    })
    console.log(
      `✓ Zelkova ${tomorrow.year}年${tomorrow.month}月 授業 ${monthClasses.length} コマ 取得`
    )

    // --- Todoist: 課題をタスク登録 & 完了済みを把握 ---
    let completedContents = new Set()
    let todoistError = null
    if (TODOIST_API_TOKEN) {
      try {
        const r = await syncTodoist(TODOIST_API_TOKEN, assignments)
        completedContents = r.completed
        console.log(
          `✓ Todoist 連携: 新規タスク ${r.added} 件 / 完了済み ${completedContents.size} 件`
        )
      } catch (e) {
        // Todoist 側の障害（APIバージョン変更・認証切れ等）で通知全体を止めないよう継続しつつ、
        // エラー内容は Discord 本文にも載せて気づけるようにする。
        todoistError = e.message
        console.error('⚠ Todoist 連携に失敗（通知は継続）:', e.message)
      }
    } else {
      console.log('ℹ TODOIST_API_TOKEN 未設定のため Todoist 連携はスキップ')
    }

    // 期限が近い課題のうち、Todoist で完了済みのものは通知から除外する
    const near = filterDeadlines(assignments).filter(
      (a) => !completedContents.has(taskContent(a))
    )
    const classes = tomorrowClasses(monthClasses, tomorrow.date)
    const message = formatMessage(near, classes, todoistError)

    console.log(
      '\n----- 送信内容プレビュー -----\n' +
        message +
        '\n------------------------------\n'
    )

    if (dryRun) {
      console.log(
        '⚠ DISCORD_WEBHOOK_URL 未設定のため送信はスキップ（ドライラン）'
      )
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
