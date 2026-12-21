export function dates(from, to, now = Date.now()) {
  const today = new Date(now + 28800000).toISOString().slice(0, 10)
  from ||= today.slice(0, 4) + '-01-01'
  to ||= today
  function parse(value) {
    const time = Date.parse(value + 'T00:00:00Z')
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== value
    )
      throw new Error('日期无效 YYYY-MM-DD')
    return time - 28800000
  }
  const start = parse(from),
    end = parse(to) + 86400000
  if (start >= end) throw new Error('起始日期晚于结束日期')
  return { from, to, start, end }
}

export function select(config, scope, repositories) {
  const { organization, groups, exclude = [] } = config
  const all = Object.values(groups).flat()
  if (
    organization !== 'opentiny' ||
    !Array.isArray(exclude) ||
    !Object.values(groups).every(Array.isArray) ||
    ![...all, ...exclude].every((name) => typeof name === 'string' && /^[\w.-]+$/.test(name) && !/^\.+$/.test(name)) ||
    new Set(all.map((x) => x.toLowerCase())).size !== all.length
  )
    throw new Error('仓库配置无效或重复')
  const selected = repositories
    ? repositories.split(',').map((x) => x.trim())
    : !scope || scope === 'all'
      ? all
      : Object.hasOwn(groups, scope)
        ? groups[scope]
        : []
  if (selected.some((x) => !all.includes(x) || (repositories && exclude.includes(x))))
    throw new Error('指定仓库未配置或被排除')
  const names = [...new Set(selected.filter((x) => !exclude.includes(x)))]
  if (!names.length) throw new Error('分组无效或仓库为空')
  return names
}
