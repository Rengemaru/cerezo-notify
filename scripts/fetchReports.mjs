// Cerezo (福山大学 manaba) に自動ログインして課題を取得する確認用スクリプト。
//
// 使い方:
//   cp .env.example .env   # 編集して MANABA_USER / MANABA_PASS を設定
//   npm run fetch
//
// 認証情報は .env から環境変数として読み込まれます（node の --env-file 機能）。
// ソースコードにもリポジトリにも資格情報は残りません。
//
// 注意: これは拡張機能本体とは独立した動作確認用ツールです。
// スクレイピングのセレクタは筑波 manaba 基準（src/content-scripts/manabaMain.ts と同じ）です。
// Cerezo で 0 件になる場合は、実ページの構造に合わせてセレクタ調整が必要です。

import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'

const BASE = process.env.CEREZO_BASE_URL || 'https://cerezo.fukuyama-u.ac.jp'
const USER = process.env.MANABA_USER || process.env.FUKUYAMA_USER || process.env.CEREZO_USER
const PASS = process.env.MANABA_PASS || process.env.FUKUYAMA_PASS || process.env.CEREZO_PASS
const HEADLESS = process.env.HEADLESS !== 'false'

const FETCH = {
  report: process.env.FETCH_REPORT !== 'false',
  survey: process.env.FETCH_SURVEY === 'true',
  query: process.env.FETCH_QUERY === 'true',
}

if (!USER || !PASS) {
  console.error(
    'エラー: MANABA_USER / MANABA_PASS が未設定です。.env を作成してください（cp .env.example .env）。'
  )
  process.exit(1)
}

/** manaba のログインページでID/PWを入力してログインする */
async function login(page) {
  await page.goto(`${BASE}/ct/login`, { waitUntil: 'domcontentloaded' })

  // manaba 標準のフィールド名を優先し、無ければ汎用的な input で拾う
  const userSel = [
    'input[name="userid"]',
    'input#login-userid',
    'input[type="text"]',
    'input[type="email"]',
  ]
  const passSel = ['input[name="password"]', 'input#login-password', 'input[type="password"]']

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

  if (!(await fill(userSel, USER))) throw new Error('ユーザーID入力欄が見つかりません')
  if (!(await fill(passSel, PASS))) throw new Error('パスワード入力欄が見つかりません')

  // ログインボタン（manaba標準 or 汎用submit）
  const submit =
    (await page.$('input[name="login"]')) ||
    (await page.$('button[type="submit"]')) ||
    (await page.$('input[type="submit"]'))
  if (!submit) throw new Error('ログインボタンが見つかりません')

  await Promise.all([
    page.waitForLoadState('networkidle'),
    submit.click(),
  ])

  // ログイン失敗の簡易判定
  if (page.url().includes('/ct/login')) {
    throw new Error('ログインに失敗した可能性があります（ログインページに留まっています）')
  }
}

/** /ct/home からコース一覧を取得（manabaMain.ts の listCource と同等） */
async function listCourses(page) {
  await page.goto(`${BASE}/ct/home`, { waitUntil: 'domcontentloaded' })
  return page.evaluate(() => {
    let list = [
      ...document.querySelectorAll('table.stdlist.courselist .courselist-title > a'),
    ]
    if (list.length === 0) {
      list = [...document.querySelectorAll('.mycourses-body .course-card-title a')]
    }
    return list.map((a) => ({ link: a.href, title: a.textContent || '' }))
  })
}

/** 1コースの report/survey/query ページをパース（manabaMain.ts の getReports と同等） */
async function getReports(page, link, type) {
  await page.goto(`${link}_${type}`, { waitUntil: 'domcontentloaded' })
  return page.evaluate((type) => {
    const courceName = document.querySelector('#coursename')?.textContent || ''
    const lectureCode = document.querySelector('.coursecode')?.textContent || ''
    return [
      ...document.querySelectorAll('table.stdlist > tbody > tr:not(.title)'),
    ].map((e) => {
      const tds = e.querySelectorAll('td')
      let status = 'todo'
      const t1 = tds[1]?.textContent || ''
      if (t1.includes('提出済み')) status = 'done'
      else if (t1.includes('未提出') && t1.includes('受付終了')) status = 'overdue'
      else if (t1.includes('未提出') || t1.includes('受付開始待ち')) status = 'todo'
      return {
        type,
        courceName,
        lectureCode,
        title: tds[0]?.querySelector('a')?.textContent || '',
        link: tds[0]?.querySelector('a')?.href || '',
        due: tds[3]?.textContent || null,
        status,
      }
    })
  }, type)
}

async function main() {
  const browser = await chromium.launch({ headless: HEADLESS })
  const page = await browser.newPage()
  try {
    console.log(`▶ ${BASE} にログイン中...`)
    await login(page)
    console.log('✓ ログイン成功')

    const courses = await listCourses(page)
    console.log(`✓ コース ${courses.length} 件取得`)

    const all = []
    for (const c of courses) {
      for (const type of ['report', 'survey', 'query']) {
        if (!FETCH[type]) continue
        const todos = await getReports(page, c.link, type)
        all.push(...todos)
      }
    }

    writeFileSync('reports.json', JSON.stringify(all, null, 2))
    console.log(`\n✓ 課題 ${all.length} 件を reports.json に保存しました`)
    console.table(
      all.map((t) => ({ course: t.courceName, title: t.title, due: t.due, status: t.status }))
    )
  } catch (e) {
    console.error('✗ 失敗:', e.message)
    process.exitCode = 1
  } finally {
    await browser.close()
  }
}

main()
