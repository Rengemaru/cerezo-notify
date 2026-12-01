// Todoist 連携（統合 API v1）。
// LMS の課題を Todoist のタスクとして登録し、完了状況を照合するために使う。
//
// 旧 REST v2 / Sync v9 は廃止(410)されたため、統合 API v1 を使用する。
//   - アクティブ(未完了)タスク: GET /api/v1/tasks                       -> {results, next_cursor}
//   - タスク作成:               POST /api/v1/tasks
//   - 完了タスク:               GET /api/v1/tasks/completed/by_completion_date
//                               ?since=..&until=..                       -> {items, next_cursor}
// 照合は content（タイトル（コース名））で行う。

const API = 'https://api.todoist.com/api/v1'

// このツールが登録したタスクに付けるラベル（任意・整理用）
export const CEREZO_LABEL = 'cerezo'

async function api(token, path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })
  if (!res.ok) {
    throw new Error(`Todoist API ${res.status}: ${await res.text()}`)
  }
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

/** カーソルページネーションを辿って全件を集める */
async function paginate(token, basePath, itemsKey) {
  const out = []
  let cursor
  do {
    const sep = basePath.includes('?') ? '&' : '?'
    const path = `${basePath}${sep}limit=200${
      cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
    }`
    const data = await api(token, path)
    out.push(...((data && data[itemsKey]) || []))
    cursor = data?.next_cursor || null
  } while (cursor)
  return out
}

/**
 * 課題から、Todoist のタスク本文(content)を生成する。
 * 完了タスク照合も content で行うため、課題から決定的に生成できることが重要。
 */
export function taskContent(assignment) {
  const title = (assignment.title || '').trim()
  const course = (assignment.course || '').trim()
  return course ? `${title}（${course}）` : title
}

/** アクティブ(未完了)タスクの content 一覧を Set で返す */
export async function listActiveContents(token) {
  const tasks = await paginate(token, '/tasks', 'results')
  return new Set(tasks.map((t) => t.content))
}

/**
 * 直近に完了したタスクの content 一覧を Set で返す。
 * @param {number} sinceDays 何日前からの完了を見るか（既定60日）
 */
export async function listCompletedContents(token, sinceDays = 60) {
  const until = new Date().toISOString()
  const since = new Date(Date.now() - sinceDays * 86400 * 1000).toISOString()
  const base = `/tasks/completed/by_completion_date?since=${encodeURIComponent(
    since
  )}&until=${encodeURIComponent(until)}`
  const items = await paginate(token, base, 'items')
  return new Set(items.map((it) => it.content))
}

/**
 * タスクを1件追加する。
 * @param {string} token
 * @param {{content:string, description?:string, dueDatetime?:string, dueDate?:string}} task
 */
export function addTask(token, { content, description, dueDatetime, dueDate }) {
  const body = { content, labels: [CEREZO_LABEL] }
  if (description) body.description = description
  if (dueDatetime) body.due_datetime = dueDatetime
  else if (dueDate) body.due_date = dueDate
  return api(token, '/tasks', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}
