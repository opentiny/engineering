import ExcelJS from 'exceljs'
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'

export function summarize(results) {
  const people = new Map(),
    months = new Set()
  const repos = results.map(({ name, rows, ...status }) => {
    const users = new Set(),
      prs = new Set()
    for (const { id, login, month, pr } of rows ?? []) {
      if (!people.has(id)) people.set(id, { login, count: 0, prs: new Set(), repos: new Map(), months: new Map() })
      const person = people.get(id)
      person.count++
      person.prs.add(name + '#' + pr)
      person.repos.set(name, (person.repos.get(name) || 0) + 1)
      person.months.set(month, (person.months.get(month) || 0) + 1)
      months.add(month)
      users.add(id)
      prs.add(pr)
    }
    return {
      name,
      ...status,
      count: rows?.length ?? null,
      users: rows ? users.size : null,
      prs: rows ? prs.size : null
    }
  })
  const users = [...people.values()]
    .map((p) => ({ ...p, prs: p.prs.size, repos: Object.fromEntries(p.repos), months: Object.fromEntries(p.months) }))
    .sort((a, b) => b.count - a.count || a.login.localeCompare(b.login))
  return { users, repos, months: [...months].sort(), total: users.reduce((sum, p) => sum + p.count, 0) }
}

export async function report(results, meta, dir = 'tmp/review-statistics') {
  const stats = summarize(results)
  const { users, repos, months, total } = stats
  const failed = repos.filter((r) => r.error).length
  const state = failed || meta.discoveryError ? '不完整' : '完成'
  const title = meta.from + ' 至 ' + meta.to + ' · ' + state
  const ranking = [
    ['排名', 'GitHub 用户名', '检视意见数', '涉及 PR 数', '涉及仓库数'],
    ...users.map((p, i) => [i + 1, p.login, p.count, p.prs, Object.keys(p.repos).length])
  ]
  const inventory = [
    ['仓库', '检视意见数', '人数', 'PR 数', 'API 调用数', '耗时 ms', '状态'],
    ...repos.map((r) => [r.name, r.count, r.users, r.prs, r.calls, r.ms, r.error || '成功'])
  ]
  const book = new ExcelJS.Workbook()
  function sheet(name, rows) {
    const tab = book.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] })
    tab.addRows(rows)
    tab.getRow(1).font = { bold: true }
    tab.autoFilter = { from: 'A1', to: { row: 1, column: rows[0].length } }
    tab.columns.forEach((column, i) => {
      column.width = rows.reduce(
        (width, row) => Math.max(width, Math.min(75, String(row[i]).replace(/[^\x00-\x7F]/g, 'xx').length + 3)),
        12
      )
    })
  }
  sheet('人员汇总', ranking)
  for (const [name, key, columns] of [
    ['人员仓库明细', 'repos', repos.filter((r) => !r.error).map((r) => r.name)],
    ['月度统计', 'months', months]
  ]) {
    sheet(name, [
      ['GitHub 用户名', ...columns, '合计'],
      ...users.map((p) => [p.login, ...columns.map((c) => p[key][c] ?? 0), p.count])
    ])
  }
  sheet('仓库汇总', inventory)
  sheet('运行信息', [
    ['项目', '内容'],
    ['统计周期（北京时间）', title],
    ['排除机器人', meta.excludeBots],
    ['意见总数', total],
    ['失败仓库数', failed],
    ['仓库发现', meta.discoveryError || '成功'],
    ...meta.unknown.map((name) => ['未配置', name])
  ])
  mkdirSync(dir, { recursive: true })
  const file = dir + '/opentiny-review-statistics_' + meta.from + '_' + meta.to
  writeFileSync(file + '.json', JSON.stringify({ state, ...meta, ...stats }, null, 2))
  writeFileSync(file + '.csv', '\uFEFF' + ranking.map((row) => row.join(',')).join('\r\n'))
  await book.xlsx.writeFile(file + '.xlsx')
  const headline = '仓库 ' + repos.length + '，失败 ' + failed + '，检视人数 ' + users.length + '，意见 ' + total
  console.log(title, headline)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const table = (rows) =>
      [rows[0], rows[0].map(() => '---'), ...rows.slice(1)].map((row) => '|' + row.join('|') + '|').join('\n')
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        '## OpenTiny 检视意见统计 · ' + title,
        headline,
        '### 人员排名（前 100）',
        table(ranking.slice(0, 101)),
        '### 仓库汇总',
        table(inventory),
        '未配置仓库 ' + (meta.discoveryError || meta.unknown.join(', ') || '无')
      ].join('\n\n')
    )
  }
}
