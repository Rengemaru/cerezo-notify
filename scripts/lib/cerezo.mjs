// LMS (manaba) へのログインと情報取得をまとめた共通ライブラリ。
// 認証情報・接続先URLは呼び出し側で環境変数から渡す。

import { chromium } from 'playwright'

// 接続先はコードに持たせず環境変数から取得する。
export const BASE = process.env.CEREZO_BASE_URL

/** Playwright のブラウザとページを起動 */
export async function launch({ headless = true } = {}) {
  const browser = await chromium.launch({ headless })
  const page = await browser.newPage()
  return { browser, page }
}

/** manaba のログインページでID/PWを入力してログインする */
export async function login(page, user, pass) {
  if (!user || !pass) throw new Error('MANABA_USER / MANABA_PASS が未設定です')
  if (!BASE) throw new Error('CEREZO_BASE_URL が未設定です')
  await page.goto(`${BASE}/ct/login`, { waitUntil: 'domcontentloaded' })

  const userSel = [
    'input[name="userid"]',
    'input#login-userid',
    'input[type="text"]',
    'input[type="email"]',
  ]
  const passSel = [
    'input[name="password"]',
    'input#login-password',
    'input[type="password"]',
  ]
  const fill = async (selectors, value) => {
    for (const s of selectors) {
      const el = await page.$(s)
      if (el) {
        await el.fill(value)
        return true
      }
    }
    return false
  }
  if (!(await fill(userSel, user)))
    throw new Error('ユーザーID入力欄が見つかりません')
  if (!(await fill(passSel, pass)))
    throw new Error('パスワード入力欄が見つかりません')

  const submit =
    (await page.$('input[name="login"]')) ||
    (await page.$('button[type="submit"]')) ||
    (await page.$('input[type="submit"]'))
  if (!submit) throw new Error('ログインボタンが見つかりません')

  await Promise.all([page.waitForLoadState('networkidle'), submit.click()])

  if (page.url().includes('/ct/login')) {
    throw new Error(
      'ログインに失敗しました（ID/PW、またはSSO/MFAを確認してください）'
    )
  }
}

/**
 * 時間割ビューのホームから「時間割グリッド」(曜日×時限→コース) を取得する。
 * 時刻・教室は含まないため、呼び出し側で時限→時刻表を補う。
 */
export async function fetchTimetable(page) {
  await page.goto(`${BASE}/ct/home?chglistformat=timetable`, {
    waitUntil: 'domcontentloaded',
  })
  await page.waitForTimeout(1500)

  return page.evaluate(() => {
    const days = ['月', '火', '水', '木', '金', '土', '日']
    const tables = [...document.querySelectorAll('table')]
    const ttTable = tables.find((t) => {
      const head = t.rows[0]
      if (!head) return false
      const hdr = [...head.cells].map((c) => c.textContent.trim())
      return hdr.includes('月') && hdr.includes('火')
    })

    const timetable = []
    if (ttTable) {
      const header = [...ttTable.rows[0].cells].map((c) => c.textContent.trim())
      for (let ri = 1; ri < ttTable.rows.length; ri++) {
        const cells = [...ttTable.rows[ri].cells]
        const period = cells[0].textContent.trim()
        for (let ci = 1; ci < cells.length; ci++) {
          const cell = cells[ci]
          const a = cell.querySelector('a')
          const name = cell.textContent
            .replace(/\s+/g, ' ')
            .replace(/※リンク中/g, '')
            .trim()
          if (!name) continue
          const dayLabel = header[ci] || days[ci - 1] || ''
          timetable.push({
            day: dayLabel,
            period: Number(period) || period,
            course: name,
            link: a ? a.href : null,
          })
        }
      }
    }
    return timetable
  })
}

/**
 * 全コースの課題(report/survey/query)を巡回し、締切・提出状況を取得する。
 * ホームの締切ウィジェットは headless だと描画されず不安定なため、
 * 各コースの一覧ページを直接読む確実な方式を採る（元の拡張機能と同じロジック）。
 *
 * 取得はブラウザ内 fetch + DOMParser で行うため、ログイン済みセッションの
 * Cookie がそのまま使え、1回の evaluate で全コース分を並列取得できる。
 */
export async function fetchAssignments(
  page,
  { types = ['report', 'survey', 'query'] } = {}
) {
  // まずコース一覧へ（evaluate 内の相対 fetch の基点にするため）
  await page.goto(`${BASE}/ct/home`, { waitUntil: 'domcontentloaded' })

  return page.evaluate(async (types) => {
    const parse = (html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return doc
    }

    // コース一覧: 表示形式(リスト/時間割)に依存しないよう、コース一覧ページから
    // コーストップへのリンク(/ct/course_<id>)を正規表現で網羅的に拾う。
    const homeDoc = parse(await (await fetch('/ct/home_course')).text())
    const courses = [
      ...new Set(
        [...homeDoc.querySelectorAll('a')]
          .map((a) => a.href)
          .filter((h) => /\/ct\/course_\d+$/.test(h))
      ),
    ]

    // 同時 fetch 本数が多いとサーバーに弾かれて取りこぼすため、少数ずつ順次取得する。
    const all = []
    const tasks = []
    for (const courseUrl of courses) {
      for (const type of types) tasks.push({ courseUrl, type })
    }

    const CONCURRENCY = 4
    for (let i = 0; i < tasks.length; i += CONCURRENCY) {
      const batch = tasks.slice(i, i + CONCURRENCY)
      await Promise.all(
        batch.map(async ({ courseUrl, type }) => {
          try {
            const res = await fetch(`${courseUrl}_${type}`)
            if (!res.ok) return
            const doc = parse(await res.text())
            const courceName =
              doc.querySelector('#coursename')?.textContent?.trim() || ''
            const rows = [
              ...doc.querySelectorAll('table.stdlist > tbody > tr:not(.title)'),
            ]
            for (const e of rows) {
              const tds = e.querySelectorAll('td')
              if (tds.length < 4) continue
              const t1 = tds[1]?.textContent || ''
              let status = 'todo'
              if (t1.includes('提出済み')) status = 'done'
              else if (t1.includes('未提出') && t1.includes('受付終了'))
                status = 'overdue'
              else if (t1.includes('未提出') || t1.includes('受付開始待ち'))
                status = 'todo'
              const a = tds[0]?.querySelector('a')
              const dueText = tds[3]?.textContent?.trim() || ''
              all.push({
                type,
                course: courceName,
                title: a?.textContent?.trim() || '',
                link: a?.href || '',
                due: dueText || null,
                status,
              })
            }
          } catch (_) {
            /* 1コース失敗しても全体は継続 */
          }
        })
      )
    }
    return all
  }, types)
}
