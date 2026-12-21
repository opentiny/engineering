import { setTimeout as sleep } from 'node:timers/promises'

export function client(token, send = fetch, wait = sleep) {
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
  let resume = 0
  return async function request(path, body) {
    for (let n = 0; n <= 4; n++) {
      while (resume > Date.now()) await wait(resume - Date.now())
      let response
      try {
        response = await send('https://api.github.com' + path, {
          headers,
          signal: AbortSignal.timeout(60000),
          ...(body && { method: 'POST', body: JSON.stringify(body) })
        })
        if (response.ok) {
          const result = await response.json()
          if (!result.errors) return result
          if (!result.errors.some((e) => e.type === 'RATE_LIMITED')) throw new Error('GraphQL error')
        }
      } catch (error) {
        if (error.message === 'GraphQL error' || n === 4) throw error
        await wait(1000 * 2 ** n)
        continue
      }
      const h = response.headers
      const limited =
        response.ok ||
        response.status === 429 ||
        (response.status === 403 &&
          (h.has('retry-after') ||
            h.get('x-ratelimit-remaining') === '0' ||
            /secondary rate limit/i.test(await response.text())))
      if (n === 4 || (!limited && response.status < 500)) throw new Error('GitHub HTTP ' + response.status)
      if (limited) {
        resume = Math.max(
          resume,
          Date.now() + 1000 * (Number(h.get('retry-after')) || 60 * 2 ** n),
          h.get('x-ratelimit-remaining') === '0' ? Number(h.get('x-ratelimit-reset')) * 1000 + 1000 : 0
        )
      } else await wait(1000 * 2 ** n)
    }
  }
}

export async function* pages(api, path) {
  for (let page = 1; ; page++) {
    const rows = await api(path + '&per_page=100&page=' + page)
    if (!Array.isArray(rows)) throw new Error('Invalid GitHub response')
    yield* rows
    if (rows.length < 100) return
  }
}

export async function collect(api, repo, { start, end, excludeBots }) {
  const candidates = new Map()
  const missing = new Map()
  const since = new Date(start - 1000).toISOString()
  const path = '/repos/' + repo + '/pulls/comments?sort=created&direction=asc&since=' + since
  for await (const row of pages(api, path)) {
    const created = Date.parse(row.created_at)
    if (created >= end) break
    if (created < start || !row.user || (excludeBots && (row.user.type === 'Bot' || /\[bot\]$/i.test(row.user.login))))
      continue
    const pr = row.pull_request_url.split('/').pop()
    missing.set(pr, row.node_id)
    candidates.set(row.id, {
      pr,
      id: row.user.id,
      login: row.user.login,
      month: new Date(created + 28800000).toISOString().slice(0, 7)
    })
  }
  const authors = new Map()
  const entries = [...missing]
  const query =
    'query($ids:[ID!]!){ nodes(ids:$ids){ ... on PullRequestReviewComment { pullRequest { number author { login } } } } }'
  for (let i = 0; i < entries.length; i += 100) {
    const batch = entries.slice(i, i + 100)
    const { data } = await api('/graphql', { query, variables: { ids: batch.map(([, id]) => id) } })
    for (const node of data.nodes) {
      const pr = node?.pullRequest
      if (!pr) throw new Error('PR unavailable')
      authors.set(String(pr.number), pr.author?.login.toLowerCase())
    }
  }
  return [...candidates.values()].filter((row) => {
    if (!authors.has(row.pr)) throw new Error('Missing PR')
    return authors.get(row.pr) !== row.login.toLowerCase()
  })
}
