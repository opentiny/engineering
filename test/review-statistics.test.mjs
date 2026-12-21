import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { dates, select } from '../scripts/review-statistics/statistics.mjs'
import { client, collect } from '../scripts/review-statistics/github.mjs'
import { summarize } from '../scripts/review-statistics/report.mjs'

test('Beijing dates include both boundaries and validate the calendar', () => {
  const range = dates('', '', Date.parse('2026-12-31T16:00Z'))
  assert.equal(range.from, '2027-01-01')
  assert.equal(range.end, Date.parse('2027-01-01T16:00Z'))
  assert.throws(() => dates('2026-02-29'))
  assert.throws(() => dates('2026-02-02', '2026-02-01'))
})

test('groups match workflow choices and explicit names take priority', () => {
  const config = JSON.parse(readFileSync('scripts/review-statistics/repositories.json'))
  const workflow = parse(readFileSync('.github/workflows/review-statistics.yml', 'utf8'))
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.scope.options, ['all', ...Object.keys(config.groups)])
  assert.ok(select(config, 'all').length)
  assert.deepEqual(select(config, 'genui', 'tiny-vue, tiny-vue'), ['tiny-vue'])
  assert.throws(() => select(config, 'unknown'))
  assert.throws(() => select(config, 'all', '../other'))
  config.exclude = ['tiny-vue']
  assert.ok(!select(config, 'all').includes('tiny-vue'))
  config.groups.genui.push('tiny-vue')
  assert.throws(() => select(config, 'all'))
})

test('pagination, edited older comments, author, bots, repeated IDs and PR lookup deduplication', async () => {
  const range = dates('2026-01-01', '2026-01-01')
  const row = {
    id: 1,
    node_id: 'x',
    created_at: '2025-12-31T16:00:00Z',
    pull_request_url: 'repo/pulls/3',
    user: { id: 3, login: 'dev' }
  }
  const api = async (path, body) => {
    if (body) {
      assert.equal(body.variables.ids.length, 1)
      return { data: { nodes: [{ pullRequest: { number: 3, author: { login: 'Author' } } }] } }
    }
    if (path.endsWith('page=1')) return Array(100).fill(row)
    return [
      { ...row, id: 2, user: { id: 4, login: 'author' } },
      { ...row, id: 3, user: { id: 5, login: 'app', type: 'Bot' } },
      { ...row, id: 4, created_at: '2025-12-31T15:59:59Z', updated_at: row.created_at },
      { ...row, id: 5, created_at: '2026-01-01T16:00:00Z' }
    ]
  }
  const rows = await collect(api, 'org/repo', { ...range, excludeBots: true })
  assert.deepEqual(rows, [{ id: 3, login: 'dev', month: '2026-01', pr: '3' }])
  assert.equal((await collect(api, 'org/repo', range)).length, 2)
  await assert.rejects(collect((path, body) => (body ? { data: { nodes: [null] } } : api(path)), 'org/repo', range))
})

test('repository-scoped PR numbers and failed repositories', () => {
  const row = { id: 3, login: 'dev', month: '2026-01', pr: '3' }
  const { users, repos, total } = summarize([
    { name: 'a', rows: [row, row] },
    { name: 'b', rows: [row] },
    { name: 'c', error: '403' }
  ])
  assert.equal(total, 3)
  assert.equal(users[0].prs, 2)
  assert.equal(users[0].months['2026-01'], 3)
  assert.equal(repos[2].count, null)
})

test('transient errors retry, access errors fail', async () => {
  let calls = 0
  const api = client(
    'test',
    async () => (++calls === 1 ? new Response('', { status: 502 }) : new Response('[]')),
    async () => {}
  )
  assert.deepEqual(await api('/'), [])
  assert.equal(calls, 2)
  await assert.rejects(client('test', async () => new Response('', { status: 403 }))('/'), /403/)
})

test('Excel, CSV and JSON agree, failed repositories remain visible', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { default: ExcelJS } = await import('exceljs')
  const { report } = await import('../scripts/review-statistics/report.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'review-stats-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const meta = { from: '2026-01-01', to: '2026-01-31', unknown: [], excludeBots: true }
  const results = [
    { name: 'a', rows: [{ id: 1, login: 'user', month: '2026-01', pr: '2' }] },
    { name: 'b', error: 'HTTP 403' }
  ]
  t.mock.method(console, 'log', () => {})
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary) {
    delete process.env.GITHUB_STEP_SUMMARY
    t.after(() => {
      process.env.GITHUB_STEP_SUMMARY = summary
    })
  }
  await report(results, meta, dir)
  const base = join(dir, 'opentiny-review-statistics_2026-01-01_2026-01-31')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(base + '.xlsx')
  assert.equal(workbook.worksheets.length, 5)
  assert.equal(workbook.getWorksheet('人员汇总').getCell('C2').value, 1)
  assert.equal(workbook.getWorksheet('仓库汇总').getCell('G3').value, 'HTTP 403')
  assert.match(readFileSync(base + '.csv', 'utf8'), /1,user,1,1,1/)
  assert.equal(JSON.parse(readFileSync(base + '.json')).state, '不完整')
})
