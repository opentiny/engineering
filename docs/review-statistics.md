# OpenTiny 检视意见统计

在 engineering 的 Actions 中选择「OpenTiny 检视意见统计」并点击 Run workflow。直接运行会统计北京时间今年 1 月 1 日至今天的全部已配置仓库。公开工作流的日志、人员排名、下载文件均按公开资料处理。

| 输入 | 说明 |
| --- | --- |
| start_date / end_date | YYYY-MM-DD，包含首尾两天，留空分别取今年元旦和今天 |
| scope | all 或单个配置分组 |
| repositories | 例如 tiny-vue,tiny-robot，仅允许清单中的仓库，优先于分组 |
| exclude_bots | 默认开启，排除 GitHub Bot 类型和名称以 [bot] 结尾的账户 |

检视意见指 PR 代码行评论和回复，包含已关闭及已合并的 PR。排除 PR 作者本人和无法识别评论人的记录。普通讨论、审批和 Review 总评不计入。以评论创建时间为准，旧评论在统计期内被编辑不会增加计数。每条评论按 ID 去重，按 GitHub 用户 ID 跨仓库汇总。相同编号的不同仓库 PR 分开计数。

## 本地使用

需要 Node.js 22 或更高版本和可读取目标仓库的 GitHub 凭证。在项目根目录执行。

```bash
npm install --ignore-scripts
GITHUB_TOKEN="$(gh auth token)" npm run review:stats
GITHUB_TOKEN="$(gh auth token)" npm run review:stats -- --start-date 2026-01-01 --end-date 2026-03-31 --scope tiny-vue
GITHUB_TOKEN="$(gh auth token)" npm run review:stats -- --repositories tiny-vue,tiny-robot --include-bots
```

统一维护 [repositories.json](../scripts/review-statistics/repositories.json)，其中所有仓库名称均公开。配置中 organization 固定为 opentiny。groups 按分组列出仓库短名，仓库不能重复，exclude 中的名称不参与统计。调整分组时同步更新工作流下拉选项。每次运行检查当前凭证可见的组织仓库，提示未配置项目，不自动加入统计。

## Actions 配置与清理

在 engineering 的 Settings → Secrets and variables → Actions 中添加 REVIEW_TOKEN，仅授予目标仓库 Pull requests 读取权限。未配置时使用内置令牌，只能统计可访问的仓库。选择无权限的私有仓库会导致报告不完整。

先下载并确认报告可用，再回到 Actions 的工作流运行列表，点击对应记录右侧的「…」→ Delete workflow run 并确认。删除后关联报告也会删除，其他人已经下载的副本会保留。

## 查看报告

Actions Summary 展示前 100 名及仓库统计。下载 review-statistics 产物（保留 30 天），本地输出在 tmp/review-statistics/，相同日期范围再次运行会覆盖旧文件。

- Excel 含人员汇总、人员仓库明细、月度统计、仓库汇总、运行信息。月度表只显示有意见的月份。
- CSV 含完整人员排名，JSON 含人员、仓库、时间范围及异常信息。
- 采集以三个仓库并发，每页最多 100 条，按 PR 去重后批量查询作者。调用数为逻辑请求次数，不含重试与组织清单请求。
- 仓库查询失败时丢弃该仓库的部分结果，失败仓库不计为零。仓库失败或清单检查异常会标记报告不完整并返回非零状态。检查权限和 API 限额后重新运行。
