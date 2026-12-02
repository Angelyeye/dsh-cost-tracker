#!/usr/bin/env node
// ============================================================
// alpha.3 客户端 Cordis 生命周期 smoke（不默认进 CI）
//
// 用法：
//   DSH_ALPHA3_ROOT=/path/to/node_modules-parent node scripts/verify-alpha3-client-lifecycle.mjs
//
// 为什么单独验证：`client.js` 的缺 slots warning 只有在 apply() 真正执行时
// 才可达；把 slots 写成必需注入会让 Cordis 在服务缺席时保持 fiber pending，
// apply() 永不执行（boot audit 只显示 “waiting for activation”）。本脚本用
// alpha.3 自带的真实 Cordis 复现旧语义，并验证当前 client.js：
//   · 空注入下 apply 执行；
//   · 服务始终缺席时 250ms 后输出一次可定位 warning；
//   · 服务先存在 / 晚到两种情况都能挂载全部插槽且不误报。
// ============================================================
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createContext, runInContext } from 'node:vm'

const root = process.env.DSH_ALPHA3_ROOT
if (!root) {
  console.error('缺少 DSH_ALPHA3_ROOT（指向安装 @deepseek-ai/dsh@0.2.3-alpha.3 的目录）')
  process.exit(2)
}
const MODULES = root.endsWith('node_modules') ? root : join(root, 'node_modules')
const { Context } = await import(pathToFileURL(join(MODULES, '@deepseek-ai/cordis/lib/index.js')).href)
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let failures = 0
function check(name, condition, detail) {
  if (condition) console.log(`  PASS  ${name}`)
  else {
    failures++
    console.log(`  FAIL  ${name}`)
    if (detail !== undefined) console.log(`        ${detail}`)
  }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function loadClient() {
  let captured = null
  const warnings = []
  const styleTags = []
  const document = {
    createElement(tag) {
      const el = {
        tagName: tag, style: {}, attrs: {}, textContent: '',
        setAttribute(name, value) { this.attrs[name] = String(value) },
        getAttribute(name) { return name in this.attrs ? this.attrs[name] : null },
        appendChild() {}, remove() { el.removed = true },
      }
      if (String(tag).toLowerCase() === 'style') styleTags.push(el)
      return el
    },
    head: { appendChild() {} },
    body: { appendChild() {}, removeChild() {} },
    querySelector: () => null,
    addEventListener() {}, removeEventListener() {},
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: (reg) => { captured = reg } } },
    document,
    console: { log() {}, warn: (...args) => warnings.push(args.map(String).join(' ')), error() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  }
  sandbox.globalThis = sandbox
  runInContext(source, createContext(sandbox), { filename: 'client.js（alpha.3 lifecycle smoke）' })
  const mod = captured.factory(() => ({
    createElement: () => null,
    useState: (value) => [value, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: null }),
  }))
  return { mod, registration: captured, warnings, styleTags }
}

function makeSlots() {
  const calls = []
  const slots = {
    inject(name, callback) { calls.push(name); callback(); return () => {} },
    register(meta) { return () => {} },
    entries() { return [] },
  }
  return { slots, calls }
}

console.log('dsh-cost-tracker alpha.3 客户端 Cordis 生命周期 smoke')
console.log(`  alpha.3 root = ${MODULES}`)
console.log('')

const { mod, registration } = loadClient()
console.log('[1] 注册契约（旧 bug 的根因是必需注入）')
check('模块注册对象存在', !!registration && typeof registration.factory === 'function')
check('client 不再声明 slots 为必需注入', Array.isArray(mod.inject) && mod.inject.length === 0, JSON.stringify(mod.inject))

console.log('[2] 对照实验：必需注入在服务缺席时 apply 不执行（复现旧实现）')
{
  const ctx = new Context()
  let applied = false
  ctx.plugin({ inject: ['slots'], apply() { applied = true } })
  await tick()
  check('inject:["slots"] 且无 slots provider 时 applied=false', applied === false)
}

console.log('[3] 当前实现：slots 始终缺席')
{
  const ctx = new Context()
  const { mod: current, warnings, styleTags } = loadClient()
  ctx.plugin(current)
  await tick()
  check('apply 已执行（rc.5 兜底路径插入 1 个 <style>）', styleTags.length === 1, JSON.stringify(styleTags.length))
  await sleep(400)
  check('250ms 后输出恰好一次 warning', warnings.length === 1, JSON.stringify(warnings))
  check('warning 含插件名、slots、ui-slots 包名',
    warnings.length === 1 && warnings[0].includes('dsh-cost-tracker')
      && warnings[0].includes('slots') && warnings[0].includes('@deepseek-ai/dsh-client-ui-slots'))
}

console.log('[4] slots 先存在：立即挂载，不误报告警')
{
  const ctx = new Context()
  const { slots, calls } = makeSlots()
  ctx.provide('slots', slots)
  const { mod: current, warnings } = loadClient()
  ctx.plugin(current)
  await tick()
  await sleep(400)
  check('5 个插槽全部注册（settings.section / icon / 卡片 / 胶囊 / 侧边栏）', calls.length === 5, JSON.stringify(calls))
  check('不缺服务时不输出 warning', warnings.length === 0, JSON.stringify(warnings))
}

console.log('[5] slots 晚到：子 fiber 等待后挂载，不误报告警')
{
  const ctx = new Context()
  const { slots, calls } = makeSlots()
  const { mod: current, warnings } = loadClient()
  ctx.plugin(current)
  await sleep(100)
  check('100ms 时仍未误报', warnings.length === 0, JSON.stringify(warnings))
  ctx.provide('slots', slots)
  await tick()
  await sleep(400)
  check('服务出现后 5 个插槽全部注册', calls.length === 5, JSON.stringify(calls))
  check('晚到挂载后不输出 warning', warnings.length === 0, JSON.stringify(warnings))
}

console.log('')
if (failures > 0) {
  console.log(`FAILED: ${failures} 项断言未通过`)
  process.exit(1)
}
console.log('OK: alpha.3 客户端 Cordis 生命周期通过（缺 slots warning 可达；先到/晚到均挂载）')
