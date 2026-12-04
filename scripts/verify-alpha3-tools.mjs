#!/usr/bin/env node
// ============================================================
// alpha.3 Native/PTC 工具组合 smoke（不默认进 CI）
//
// 用法：
//   DSH_ALPHA3_ROOT=/path/to/node_modules-parent node scripts/verify-alpha3-tools.mjs
//
// 期望 DSH_ALPHA3_ROOT 指向安装了 @deepseek-ai/dsh@0.2.3-alpha.3 的目录
// （即 `node_modules` 的父目录，可直接传 profile 根目录或临时安装目录）。
//
// 验证范围（组合/注册层）：
//   · NativeToolRegistry 接受 7 个 ToolDefinition，getAll() 名称一致；
//   · PtcToolRegistry 接受 7 个定义后 getAll() 只有 run_code，bindings() 含 7 个绑定；
//   · 直接按模型工具名查 PTC 注册表不会拿到定义（绑定不是直接工具）。
//
// 明确边界：没有 mock/replay LLM 或测试凭据（B1）时，不执行 run_code 嵌套调用，
// 也不声称 Native 模型直调 / 真实 LLM 记账已验证。
// ============================================================
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const root = process.env.DSH_ALPHA3_ROOT
if (!root) {
  console.error('缺少 DSH_ALPHA3_ROOT（指向安装 @deepseek-ai/dsh@0.2.3-alpha.3 的目录）')
  process.exit(2)
}

const IMPL_ROOT = root.endsWith('node_modules') ? root : join(root, 'node_modules')
const loadPkg = (spec) => import(pathToFileURL(join(IMPL_ROOT, spec)).href)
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

const { Context } = await loadPkg('@deepseek-ai/cordis/lib/index.js')
const { NativeToolRegistry } = await loadPkg('@deepseek-ai/dsh-tools/lib/pipeline.js')
const { PtcToolRegistry } = await loadPkg('@deepseek-ai/dsh-tool-registry-ptc/lib/index.js')

const home = mkdtempSync(join(tmpdir(), 'dsh-cost-alpha3-tools-'))
mkdirSync(join(home, 'storages'), { recursive: true })
process.env.DSH_HOME = home
delete process.env.DSH_COST_TRACKER_LOG

const plugin = (await import('../index.js')).default
const registered = new Map()
plugin.apply({
  get: () => undefined,
  on: () => {},
  effect: () => () => {},
  tools: { register: (def) => registered.set(def.name, def) },
  webServer: { register: () => {} },
})
const defs = TOOL_NAMES.map((name) => registered.get(name)).filter(Boolean)

console.log('dsh-cost-tracker alpha.3 Native/PTC 工具组合 smoke')
console.log(`  alpha.3 root = ${IMPL_ROOT}`)
console.log('')

console.log('[1] 插件注册的定义')
check('7 个定义全部来自 ctx.tools.register', defs.length === 7, `实际 ${defs.length}: ${JSON.stringify([...registered.keys()])}`)

console.log('[2] NativeToolRegistry（模型直接调用）')
{
  const native = new NativeToolRegistry('cost-tracker smoke')
  for (const def of defs) native.register(def)
  const names = native.getAll().map((t) => t.name).sort()
  check('Native 根提供全部 7 个工具', names.join(',') === [...TOOL_NAMES].sort().join(','), JSON.stringify(names))
  check('Native 注册顺序/对象未被改写', defs.every((d) => native.get(d.name) === d))
}

console.log('[3] PtcToolRegistry（run_code 程序绑定）')
{
  const ctx = new Context()
  const ptc = new PtcToolRegistry(ctx, { name: 'run_code' })
  for (const def of defs) ptc.register(def)
  const entries = ptc.getAll().map((t) => t.name)
  check('PTC 根的直接工具只有 run_code（绑定不暴露为模型工具）', entries.length === 1 && entries[0] === 'run_code', JSON.stringify(entries))
  const bindings = ptc.bindings().map((t) => t.name).sort()
  check('PTC bindings() 含全部 7 个绑定', bindings.join(',') === [...TOOL_NAMES].sort().join(','), JSON.stringify(bindings))
  check('按模型工具名直接查 PTC 注册表拿不到绑定（unknown tool 语义）',
    TOOL_NAMES.every((name) => ptc.get(name) === undefined))
  ctx.effect(() => () => {})
}

rmSync(home, { recursive: true, force: true })

console.log('')
if (failures > 0) {
  console.log(`FAILED: ${failures} 项断言未通过`)
  process.exit(1)
}
console.log('OK: 注册/组合层通过。执行层（Native 模型直调 / run_code 嵌套调用）未验证：受 B1（mock/replay 或测试凭据）阻塞。')
