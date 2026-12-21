import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { client, collect, pages } from './github.mjs'
import { dates, select } from './statistics.mjs'
import { report } from './report.mjs'

async function run() {
  const env = process.env
  const string = { type: 'string' }
  const { values } = parseArgs({
    options: {
      'start-date': string,
      'end-date': string,
      scope: string,
      repositories: string,
      'include-bots': { type: 'boolean' }
    }
  })
  const meta = {
    ...dates(values['start-date'] || env.START_DATE, values['end-date'] || env.END_DATE),
    excludeBots: !values['include-bots'] && env.EXCLUDE_BOTS !== 'false',
    unknown: []
  }
  const config = JSON.parse(readFileSync(new URL('./repositories.json', import.meta.url), 'utf8'))
  const names = select(config, values.scope || env.SCOPE, values.repositories || env.REPOSITORIES)
  if (!env.GITHUB_TOKEN) throw new Error('请设置 GITHUB_TOKEN')
  const api = client(env.GITHUB_TOKEN)
  const known = new Set([...Object.values(config.groups).flat(), ...(config.exclude ?? [])])
  try {
    for await (const repo of pages(api, '/orgs/opentiny/repos?type=all')) {
      if (!known.has(repo.name)) meta.unknown.push(repo.name)
    }
    if (meta.unknown.length) console.log('未配置仓库', meta.unknown.join(', '))
  } catch {
    meta.discoveryError = '组织仓库清单获取失败'
  }
  const results = names.map((name) => ({ name, calls: 0 }))
  const queue = results.values()
  async function worker() {
    for (const result of queue) {
      const begin = Date.now()
      try {
        result.rows = await collect(
          (...args) => {
            result.calls++
            return api(...args)
          },
          'opentiny/' + result.name,
          meta
        )
      } catch (error) {
        result.error = error.message
      }
      result.ms = Date.now() - begin
      console.log(result.name, result.error || result.rows.length, result.calls + ' calls', result.ms + ' ms')
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker))
  await report(results, meta)
  if (meta.discoveryError || results.some((r) => r.error)) process.exitCode = 1
}

run().catch((error) => {
  console.error(error instanceof SyntaxError ? '仓库配置 JSON 无效' : error.message)
  process.exitCode = 1
})
