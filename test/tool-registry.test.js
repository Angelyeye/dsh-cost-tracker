// ============================================================
// Agent 工具注册契约测试（零依赖，直接 node 运行）
//   node test/tool-registry.test.js
//
// 拦的是 DSH 0.2.3-alpha.3「工具执行器改为 Native/PTC 可组合注册表」这类迁移：
//   · 插件必须继续走 ctx.tools.register(ToolDefinition)（alpha.3 仍受支持）；
//   · 不得再引用 setExecutor / ToolExecutor / register(tool, { when }) / createRunCodeTool
//     等已移除接口（旧执行器 API 在 alpha.3 上不存在）；
//   · 每个定义必须同时具备 parameters(type=object)、output.schema、output.render、execute，
//     否则在 Native 直调或 PTC run_code 绑定里会缺一不可。
//
// Native/PTC 的真实组合（NativeToolRegistry / PtcToolRegistry）需要 alpha.3 安装目录，
// 由 scripts/verify-alpha3-tools.mjs 单独验证，不默认进 CI（避免下载 651 个包）。
// ============================================================
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TOOL_NAMES = ['cost_prices', 'cost_reset', 'cost_recompute', 'cost_import', 'cost_peak', 'cost_stats', 'cost_sync']

let failures = 0
function check(name, condition, detail) {
  if (condition) console.log(`  PASS  ${name}`)
  else {
    failures++
    console.log(`  FAIL  ${name}`)
    if (detail !== undefined) console.log(`        ${detail}`)
  }
}

const home = mkdtempSync(join(tmpdir(), 'dsh-cost-tools-'))
const storages = join(home, 'storages')
mkdirSync(storages, { recursive: true })
process.env.DSH_HOME = home
process.env.DSH_COST_TRACKER_STORE = join(storages, 'cost-tracker-records.json')
delete process.env.DSH_COST_TRACKER_LOG

const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const plugin = (await import('../index.js')).default
const registered = new Map()
const ctx = {
  get: () => undefined,
  on: () => {},
  effect: () => () => {},
  tools: { register: (def) => registered.set(def.name, def) },
  webServer: { register: () => {} },
}
plugin.apply(ctx)

console.log('dsh-cost-tracker Agent 工具注册契约测试')
console.log('')

console.log('[1] 7 个工具全部注册（ctx.tools.register 仍是 alpha.3 受支持入口）')
{
  check('注册工具数 = 7', registered.size === TOOL_NAMES.length, `实际 ${registered.size}: ${JSON.stringify([...registered.keys()])}`)
  for (const name of TOOL_NAMES) check(`存在 ${name}`, registered.has(name))
}

console.log('[2] 每个 ToolDefinition 契约完整（Native/PTC 共用同一份定义）')
for (const name of TOOL_NAMES) {
  const def = registered.get(name)
  if (!def) {
    check(`${name}: 定义存在`, false)
    continue
  }
  check(`${name}: parameters 是 JSON Schema object`,
    !!def.parameters && def.parameters.type === 'object',
    JSON.stringify(def.parameters))
  check(`${name}: output.schema 存在`, !!def.output && !!def.output.schema, JSON.stringify(def.output && Object.keys(def.output)))
  check(`${name}: output.render 是函数`, !!def.output && typeof def.output.render === 'function')
  check(`${name}: execute 是函数`, typeof def.execute === 'function')
  check(`${name}: description 非空`, typeof def.description === 'string' && def.description.length > 0)
}

console.log('[3] 未使用 alpha.3 已移除/未提供的旧执行器接口')
{
  check('不含 setExecutor', !/setExecutor/.test(source))
  check('不含 ToolExecutor 类引用', !/ToolExecutor/.test(source))
  check('不含 register(tool, { when }) 形态', !/\.register\([^)]*,\s*\{\s*when\s*:/.test(source))
  check('不含 createRunCodeTool', !/createRunCodeTool/.test(source))
  check('不含旧执行器包路径（tool-executor-native / tool-executor-ptc）',
    !/tool-executor-(native|ptc)/.test(source))
}

console.log('[4] 全部 7 个工具各执行一次成功调用（注册对象不是空壳）')
{
  const prices = await registered.get('cost_prices').execute({})
  check('cost_prices 返回价格时代与峰谷规则',
    !!prices && Array.isArray(prices.eras) && typeof prices.peakWindows === 'string', JSON.stringify(prices && Object.keys(prices)))
  const pricesText = registered.get('cost_prices').output.render({}, prices)
  check('cost_prices 的 output.render 产出文本块',
    Array.isArray(pricesText) && pricesText[0] && typeof pricesText[0].text === 'string' && pricesText[0].text.includes('单价表'))

  const peak = await registered.get('cost_peak').execute({})
  check('cost_peak 返回可渲染的峰谷相位',
    !!peak && !!peak.phase && typeof peak.phase.nextAtMs === 'number', JSON.stringify(peak && Object.keys(peak)))
  const peakText = registered.get('cost_peak').output.render({}, peak)
  check('cost_peak 的 output.render 产出文本块',
    Array.isArray(peakText) && peakText[0] && peakText[0].text.includes('当前档位'))

  const stats = await registered.get('cost_stats').execute({ days: 7, scope: 'local' })
  check('cost_stats(local) 返回 days/scope/local 口径且 ok',
    !!stats && stats.ok === true && stats.days === 7 && stats.scope === 'local' && !!stats.local,
    JSON.stringify(stats && Object.keys(stats)))
  const statsText = registered.get('cost_stats').output.render({ days: 7 }, stats)
  check('cost_stats 的 output.render 产出文本块',
    Array.isArray(statsText) && statsText[0] && statsText[0].text.includes('花费统计'))

  const sync = await registered.get('cost_sync').execute({ action: 'status' })
  check('cost_sync(status) 返回非空状态对象', !!sync && typeof sync === 'object' && Object.keys(sync).length > 0)
  const syncText = registered.get('cost_sync').output.render({ action: 'status' }, sync)
  check('cost_sync 的 output.render 产出文本块',
    Array.isArray(syncText) && syncText[0] && syncText[0].text.includes('云端同步'))

  const recompute = await registered.get('cost_recompute').execute({})
  check('cost_recompute(默认试算) 返回扫描/修正口径且 ok',
    !!recompute && recompute.ok === true && typeof recompute.scanned === 'number' && typeof recompute.changed === 'number',
    JSON.stringify(recompute && Object.keys(recompute)))
  const recomputeText = registered.get('cost_recompute').output.render({}, recompute)
  check('cost_recompute 的 output.render 产出文本块',
    Array.isArray(recomputeText) && recomputeText[0] && recomputeText[0].text.includes('费用重算'))

  const imported = await registered.get('cost_import').execute({})
  check('cost_import(默认状态) 返回累计导入口径',
    !!imported && typeof imported.totalImported === 'number' && typeof imported.autoImport === 'boolean',
    JSON.stringify(imported && Object.keys(imported)))
  const importText = registered.get('cost_import').output.render({}, imported)
  check('cost_import 的 output.render 产出文本块',
    Array.isArray(importText) && importText[0] && importText[0].text.includes('历史导入状态'))

  const reset = await registered.get('cost_reset').execute({})
  check('cost_reset 返回清空条数', !!reset && typeof reset.cleared === 'number', JSON.stringify(reset))
  const resetText = registered.get('cost_reset').output.render({}, reset)
  check('cost_reset 的 output.render 产出文本块',
    Array.isArray(resetText) && resetText[0] && /已清空 \d+ 条花费记录/.test(resetText[0].text))
}

console.log('[5] 错误参数不使进程崩溃（结构化错误由工具自身决定）')
{
  // 参数 schema 允许 additionalProperties；这里只验证 execute 接受空对象/异常形状不抛未捕获错。
  const results = []
  for (const name of ['cost_peak', 'cost_prices', 'cost_stats']) {
    try {
      const out = await registered.get(name).execute({ unexpected: true })
      results.push([name, !!out && out.ok !== false])
    } catch (e) {
      results.push([name, false])
    }
  }
  check('附带未知字段时代表性工具仍返回结果（additionalProperties 兼容）',
    results.every(([, ok]) => ok), JSON.stringify(results))
}

rmSync(home, { recursive: true, force: true })

console.log('')
if (failures > 0) {
  console.log(`FAILED: ${failures} 项断言未通过`)
  process.exit(1)
}
console.log('OK: 全部断言通过')
process.exit(0)
