// ============================================================
// client.js 注册名冒烟测试（零依赖，直接 node 运行）
//
// 背景：DSH 客户端 ModuleLoader 按模块图 row.id 拉取 bundle，脚本执行后要求
// __ModuleLoader__.load() 的 id 与之完全一致（允许尾部 "/client"，会被
// stripClientSuffix 去掉），否则抛：
//     client-modules: bundle <url> loaded without registering "<id>"
//
// v1.7.0 发布时 client.js 里的 id 漏了 scope 前缀（写成裸名），导致所有从
// 插件市场安装的用户客户端加载失败。本测试就是拦住这类回归。
//
// 运行：node test/client-registration.test.js
// ============================================================
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const source = readFileSync(join(root, 'client.js'), 'utf8')

/** 与宿主 @deepseek-ai/dsh-client-modules/lib/client.js 的 stripClientSuffix 保持一致的语义 */
const stripClientSuffix = (spec) => String(spec).replace(/\/client$/, '')

/**
 * 故障注入：把「模块 id 的单一事实源」换成别的值。
 *
 * client.js 里模块 id 只有一个字面量（`var DSH_BUNDLE_ID = "<包名>"`），
 * `__ModuleLoader__.load({ id: DSH_BUNDLE_ID })` 与自建 <style> 的 data-plugin
 * 归属标记都复用它 —— 所以注入点也只有这一处，注入后两个消费点同时变错，
 * 正是要复现的 v1.7.0 事故形态。
 *
 * @param text - client.js 源码。
 * @param id - 要写进去的错误 id。
 * @returns 替换后的源码。
 * @throws 当源码里找不到唯一事实源声明时（防「测试悄悄失去注入能力」）。
 */
function corruptBundleId(text, id) {
  const patched = text.replace(/(var DSH_BUNDLE_ID = )"[^"]*"/, `$1"${id}"`)
  if (patched === text) throw new Error('未能替换 client.js 中的 DSH_BUNDLE_ID 字面量')
  return patched
}

let failures = 0
function check(name, condition, detail) {
  if (condition) {
    console.log(`  PASS  ${name}`)
  } else {
    failures++
    console.log(`  FAIL  ${name}`)
    if (detail !== undefined) console.log(`        ${detail}`)
  }
}

/**
 * 在沙箱里执行 client.js，复刻宿主加载器的行为：
 *   - 预置的 shell 模块占位 id 进 loadCache（不进 factories）
 *   - __ModuleLoader__.load 即 register，按 strip 后的 id 写 factories，重复即抛
 */
function runBundle(declaredId, { pendingQueue = null } = {}) {
  const factories = new Map()
  const loadCache = new Map([['@deepseek-ai/dsh-client-runtime', {}]])
  const errors = []
  const registrations = []
  let captured = null
  const queued = pendingQueue === null ? null : [...pendingQueue]

  const originalLoad = (registration) => {
    captured = registration
    if (!registration || typeof registration.id !== 'string') {
      throw new Error('client-modules: __ModuleLoader__.load requires { id, factory }')
    }
    // queue 模式：load 只入队，等模块系统 create() 时逐条重放（alpha.3/rc.5 boot 的真实行为）
    if (queued !== null) {
      queued.push(registration)
      return
    }
    const id = stripClientSuffix(registration.id)
    if (loadCache.has(id) || factories.has(id)) {
      throw new Error(`client-modules: duplicate factory registration for "${registration.id}" (bundle executed twice without invalidate?)`)
    }
    registrations.push(id)
    factories.set(id, registration.factory)
  }

  const loader = queued !== null
    ? { mode: 'queue', load: originalLoad, pendingQueue: queued }
    : { load: originalLoad, factories, loadCache }

  const win = { __ModuleLoader__: loader }
  const sandbox = {
    window: win,
    console: {
      log: (...a) => console.log('    [bundle]', ...a),
      warn: (...a) => console.log('    [bundle:warn]', ...a),
      error: (...a) => errors.push(a.map(String).join(' ')),
    },
    document: { currentScript: { src: `/plugins/??${declaredId}/client.js&rev=test` } },
    location: { search: `?${declaredId}/client.js&rev=test` },
    setTimeout, clearTimeout,
  }
  sandbox.globalThis = sandbox
  runInContext(source, createContext(sandbox), { filename: 'client.js' })

  return { factories, registrations, errors, loader, registration: captured }
}

console.log(`client.js 注册名冒烟测试`)
console.log(`  package.json name = ${pkg.name}`)
console.log('')

// ---- 1. 核心断言：注册名必须等于包名（加载器的硬要求） ----
console.log('[1] 注册名与包名一致')
{
  const { factories, registrations, errors } = runBundle(pkg.name)
  check(
    `加载后 factories 中存在 "${pkg.name}"`,
    factories.has(pkg.name),
    `实际注册了: ${JSON.stringify([...factories.keys()])}`,
  )
  check(
    '注册名严格等于 package.json 的 name',
    registrations.length === 1 && registrations[0] === pkg.name,
    `registered=${JSON.stringify(registrations)} expected=${pkg.name}`,
  )
  check('未产生任何 console.error', errors.length === 0, `errors=${JSON.stringify(errors)}`)
}

// ---- 2. 确认工厂是可用的函数（没有注册空壳） ----
console.log('\n[2] 注册的工厂可用')
{
  const { factories } = runBundle(pkg.name)
  const factory = factories.get(pkg.name)
  check('factory 是函数', typeof factory === 'function')
  const built = factory((spec) => {
    if (spec === 'react') return { createElement: () => null, useState: () => [], useEffect: () => {}, useRef: () => ({}) }
    throw new Error(`测试用的 require 未预置: ${spec}`)
  })
  // 契约：factory 返回该 bundle 的 exports 记录（ClientBundleRegistration.factory）
  check('factory 返回 exports 对象', typeof built === 'object' && built !== null)
  // 插件面：exports.apply(ctx)
  check('exports.apply 是函数（插件面）', typeof built?.apply === 'function')
  // 启动面：WebBootEntry.inject 是依赖的包名行数组
  check(
    'exports.inject 是 string[]（启动图契约）',
    Array.isArray(built?.inject) && built.inject.every((s) => typeof s === 'string'),
    `inject=${JSON.stringify(built?.inject)}`,
  )
}

// ---- 3. 允许 "/client" 后缀写法（加载器会 strip 掉） ----
console.log('\n[3] 尾部 "/client" 写法同样通过')
{
  const { factories } = runBundle(`${pkg.name}/client`)
  check(`"${pkg.name}/client" strip 后命中包名`, factories.has(pkg.name))
}

// ---- 3b. 归属标记（data-plugin）与注册 id 共用同一个事实源 ----
// client.js 里模块 id 只有一个字面量（var DSH_BUNDLE_ID），注册与 <style> 的
// data-plugin 都读它；护栏那行是**刻意独立**的第二份副本（见 client.js 注释），
// 两份都必须等于 package.json 的 name，否则运行期 HMR 会误删本插件样式。
console.log('\n[3b] data-plugin 归属标记与注册 id 同源')
{
  const m = /var DSH_BUNDLE_ID = "([^"]*)"/.exec(source)
  check('存在模块 id 单一事实源 DSH_BUNDLE_ID', !!m, '未找到 var DSH_BUNDLE_ID = "..."')
  check(`DSH_BUNDLE_ID 等于包名（${pkg.name}）`, !!m && m[1] === pkg.name, m ? m[1] : 'missing')
  check('注册对象复用 DSH_BUNDLE_ID（不再手写第二份字面量）',
    /var DSH_REGISTRATION = \{\s*\n\s*id: DSH_BUNDLE_ID,/.test(source))
  check('load() 只接收注册对象（不再内联注册字面量）',
    /window\.__ModuleLoader__\.load\(DSH_REGISTRATION\)/.test(source))
  check('样式表 data-plugin 复用 DSH_BUNDLE_ID',
    /setAttribute\("data-plugin", DSH_BUNDLE_ID\)/.test(source))
  check('注册对象带 meta().stylesheets（alpha.3 由 renderer 安装样式）',
    /meta: function \(\)/.test(source) && /stylesheets\[/.test(source) && /DSH_STYLESHEET_PATH/.test(source))
  const g = /var _DSH_BUNDLE_ID = "([^"]*)"/.exec(source)
  check('护栏的独立期望值同样等于包名',
    !!g && g[1] === pkg.name, g ? g[1] : 'missing')
}

// ---- 4. 反向验证：裸名必须被判定为不一致（复现 v1.7.0 的故障） ----
console.log('\n[4] 反向验证：注册名不等于包名时必须报警')
{
  const bare = pkg.name.includes('/') ? pkg.name.split('/').pop() : `${pkg.name}-wrong`
  const patched = corruptBundleId(source, bare)
  if (patched === source) {
    check('能够构造出错样本', false, '未能替换 client.js 中的 id 字面量')
  } else {
    const factories = new Map()
    const loadCache = new Map()
    const factoriesKeys = []
    const errors = []
    const originalLoad = (reg) => { factoriesKeys.push(stripClientSuffix(reg.id)); factories.set(stripClientSuffix(reg.id), reg.factory) }
    const loader = { load: originalLoad, factories, loadCache }
    const sandbox = {
      window: { __ModuleLoader__: loader },
      console: { log: () => {}, warn: () => {}, error: (...a) => errors.push(a.map(String).join(' ')) },
      document: { currentScript: { src: `/plugins/??${pkg.name}/client.js&rev=test` } },
      location: { search: `?${pkg.name}/client.js&rev=test` },
    }
    sandbox.globalThis = sandbox
    runInContext(patched, createContext(sandbox), { filename: 'client.js（错样本）' })
    check(
      `以裸名 "${bare}" 注册时，护栏给出明确报错`,
      errors.some((e) => e.includes('注册名与包名不一致')),
      `errors=${JSON.stringify(errors)}`,
    )
    check(
      '报错信息里点明了期望的包名',
      errors.some((e) => e.includes(pkg.name)),
    )
    check('故障注入下也不包装全局 loader.load', loader.load === originalLoad)
  }
}

// ---- 5. loader 处于 pending queue 模式时也要能报错 ----
console.log('\n[5] pending queue 模式（loader 尚未就绪）')
{
  const bare = pkg.name.includes('/') ? pkg.name.split('/').pop() : `${pkg.name}-wrong`
  const patched = corruptBundleId(source, bare)
  const errors = []
  const queue = []
  const originalLoad = (reg) => { queue.push(reg) }
  const loader = { load: originalLoad, pendingQueue: queue }
  const sandbox = {
    window: { __ModuleLoader__: loader },
    console: { log: () => {}, warn: () => {}, error: (...a) => errors.push(a.map(String).join(' ')) },
    document: { currentScript: null },
    location: { search: '' },
  }
  sandbox.globalThis = sandbox
  runInContext(patched, createContext(sandbox), { filename: 'client.js（错样本/queue）' })
  check('入队后仍报出注册名不一致', errors.some((e) => e.includes('注册名与包名不一致')), `errors=${JSON.stringify(errors)}`)
  check('未破坏原有的入队行为', queue.length === 1 && typeof queue[0].factory === 'function')
  check('queue 模式下也不包装全局 loader.load', loader.load === originalLoad)
}

// ---------- [6] 配置入口的两种外壳：兼容卡片必须保留，齿轮页必须存在 ----------
// v1.8.0 缺陷：拿 `slots.entries("settings.plugin.item").length > 0` 当"宿主是否声明了该插槽"
// 的探测。entries 返回的是**已经注册进该槽的条目**，而条目正是由各插件在插槽声明之后才注册的，
// 所以在插件 apply 阶段它恒为空 → 卡片永远注册不上（旧宿主的「设置 → 插件 → 插件配置」里看不到）。
// 宿主的官方卡片（dsh-client-ui-settings-plugins）与 dsh-context 都是无条件 slots.inject。
//
// v1.9.3：DSH 0.1.7-alpha.2 删除了该插槽（「内置插件」分区改成只读清单），配置入口内迁到
// 本插件自己的「设置 → 花费统计」分区（页头齿轮 → 配置页 → 返回键）。卡片注册**保留**：
// 插槽不存在时回调不触发即自动失效，仍声明它的旧宿主照旧可用；两处共用同一个 ConfigPanel。
console.log('[6] 配置入口外壳（兼容卡片 + 分区内齿轮页）')
{
  check('无条件 inject "settings.plugin.item"（不得再用 entries 探测）',
    /slots\.inject\(\s*pluginItemKey\s*,/.test(source) && !/entries\(\s*pluginItemKey\s*\)/.test(source),
    '应为 slots.inject(pluginItemKey, () => slots.register(...))，且不含 slots.entries(pluginItemKey) 守卫')
  check('卡片条目键 = settings 命名空间 "cost-tracker"',
    /name:\s*pluginItemKey\s*,\s*key:\s*"cost-tracker"/.test(source),
    '宿主按命名空间为键派发 settings.plugin.item，键必须与 installSection 的 ns 一致')
  check('与宿主 installSection 的命名空间一致',
    /installSection\([^,]+,\s*'cost-tracker'/.test(readFileSync(join(root, 'index.js'), 'utf8')))
  check('两种外壳来自同一个配置组件（mode 只有 card / page 两条分支）',
    /slots\.inject\(pluginItemKey, \(\) => slots\.register\(\s*\{[^}]*\},\s*\(\) => e\(ConfigPanel, \{ mode: "card" \}\),?/.test(source) &&
    /e\(ConfigPanel, \{ mode: "page", onBack:/.test(source),
    '未找到 ConfigPanel 的 card / page 两种注册方式')
  check('齿轮入口与返回键都在（图标 + 可访问名）',
    /className: "cost-gear"/.test(source) && /"aria-label": "花费统计设置"/.test(source) &&
    /className: "cost-back"/.test(source) && /"aria-label": "返回花费统计看板"/.test(source),
    '缺少齿轮或返回键标记')
  check('分区入口渲染的是路由壳（看板 ⇄ 配置页），不是直接渲染看板',
    /\(\) => e\(CostSection, \{\}\)/.test(source) && !/\(\) => e\(Dashboard, \{\}\)/.test(source),
    'settings.section 应渲染 CostSection（内部切换视图）')
}

// ---------- [7] 版本号单一事实源：package.json 与 index.js 的 PLUGIN_VERSION 必须一致 ----------
// 两处手写版本号曾各自漂移（v1.8.6 发布时 package.json 已改、index.js 仍是 1.8.5），
// 而 index.js 的常量会随上报信封发给云端，用于排查"某设备跑的是哪个版本"——
// 漂移会让云端看到错误的版本号。此断言把它变成发布闸门。
console.log('[7] 版本号一致性（package.json = index.js PLUGIN_VERSION）')
{
  const indexSource = readFileSync(join(root, 'index.js'), 'utf8')
  const m = /const PLUGIN_VERSION = '([^']+)'/.exec(indexSource)
  check('index.js 中存在 PLUGIN_VERSION 常量', !!m)
  check(`PLUGIN_VERSION 等于 package.json 版本（${pkg.version}）`, !!m && m[1] === pkg.version,
    m ? `index.js=${m[1]} / package.json=${pkg.version}` : '未找到常量')
}


// ---------- [8] alpha.3 boot queue：批量加载其他 bundle 不得误报 ----------
// 事故现场：alpha.3 启动时 loader 是 queue 形态，同一组合里还有几十个插件。
// 旧护栏包装全局 load 后，把每个其他 bundle 的注册都报成「本插件注册名错误」
// （alpha.3 实测 74 条）。这里固化最小复现：本 bundle 前后都插入别的插件，断言 0 条错误。
console.log('\n[8] alpha.3 boot queue：批量加载其他 bundle 不误报')
{
  const queue = []
  const loadCalls = []
  const errors = []
  const originalLoad = (reg) => { loadCalls.push(reg && reg.id); queue.push(reg) }
  const loader = { mode: 'queue', load: originalLoad, pendingQueue: queue }
  const run = () => {
    const sandbox = {
      window: { __ModuleLoader__: loader },
      console: { log: () => {}, warn: () => {}, error: (...a) => errors.push(a.map(String).join(' ')) },
      document: { currentScript: { src: `/plugins/??${pkg.name}/client.js&rev=test` } },
      location: { search: `?${pkg.name}/client.js&rev=test` },
    }
    sandbox.globalThis = sandbox
    runInContext(source, createContext(sandbox), { filename: 'client.js（alpha.3 queue）' })
  }

  // boot 前先有一个其他插件入队；本 bundle 执行；之后再注册第三个
  loader.load({ id: '@other/plugin-a', factory: () => ({}) })
  run()
  loader.load({ id: '@third/plugin-b', factory: () => ({}) })

  check('其他 bundle 的注册不产生本插件 console.error', errors.length === 0, JSON.stringify(errors))
  check('绝不包装/覆盖全局 loader.load（引用保持不变）', loader.load === originalLoad)
  check('本插件注册进入 pendingQueue（未被吞掉）',
    queue.length === 3 && queue[1] && queue[1].id === pkg.name,
    JSON.stringify(queue.map((r) => r && r.id)))
  check('本插件注册对象带 factory 与 meta', !!queue[1] && typeof queue[1].factory === 'function' && typeof queue[1].meta === 'function')

  // 模拟模块系统 create()：mode=queue -> live，重放 pendingQueue 到 factories
  const factories = new Map()
  for (const reg of queue.splice(0)) factories.set(stripClientSuffix(reg.id), reg.factory)
  loader.mode = 'live'
  loader.load = (reg) => factories.set(stripClientSuffix(reg.id), reg.factory)
  check('create() 重放后 factories 含本插件', factories.has(pkg.name), JSON.stringify([...factories.keys()]))
  check('重放后其他插件也在（互不影响）', factories.has('@other/plugin-a') && factories.has('@third/plugin-b'))
}

// ---------- [9] alpha.3 live 模式：factories 预置其他插件 ----------
console.log('\n[9] live 模式：factories 已有其他插件时不误报')
{
  const factories = new Map([['@other/plugin-a', () => ({})]])
  const errors = []
  const loader = {
    load: (reg) => factories.set(stripClientSuffix(reg.id), reg.factory),
    factories,
  }
  const sandbox = {
    window: { __ModuleLoader__: loader },
    console: { log: () => {}, warn: () => {}, error: (...a) => errors.push(a.map(String).join(' ')) },
    document: { currentScript: null },
    location: { search: '' },
  }
  sandbox.globalThis = sandbox
  runInContext(source, createContext(sandbox), { filename: 'client.js（alpha.3 live）' })
  check('live 模式 0 条本插件错误', errors.length === 0, JSON.stringify(errors))
  check('本插件 id 写入 factories', factories.has(pkg.name))
}

// ---------- [9b] alpha.3 live 形态：mode=live 但 pendingQueue 残留 ----------
// ClientModuleSystem 在 boot 后只把 mode 改成 live 并 splice pendingQueue，
// 数组本身仍然存在。护栏必须按 mode 判断，不能被残留的 pendingQueue 误判成 queue 模式。
console.log('\n[9b] live 模式（pendingQueue 残留）仍能发现宿主静默丢弃注册')
{
  const factories = new Map([['@other/plugin-a', () => ({})]])
  const queue = []
  const errors = []
  const loader = {
    mode: 'live',
    pendingQueue: queue,
    // 模拟宿主没有把本次注册写入 factories（静默丢弃）。
    load: (reg) => queue.push(reg),
    factories,
  }
  const sandbox = {
    window: { __ModuleLoader__: loader },
    console: { log: () => {}, warn: () => {}, error: (...a) => errors.push(a.map(String).join(' ')) },
    document: { currentScript: null },
    location: { search: '' },
  }
  sandbox.globalThis = sandbox
  runInContext(source, createContext(sandbox), { filename: 'client.js（alpha.3 live/pendingQueue 残留）' })
  check('live 模式静默丢弃注册时明确报错',
    errors.some((e) => e.includes('注册名与包名不一致')), `errors=${JSON.stringify(errors)}`)
  check('报错点明期望的包名', errors.some((e) => e.includes(pkg.name)))
}

// ---------- [9c] 同上但注册正常写入 factories：不得误报 ----------
console.log('\n[9c] live 模式（pendingQueue 残留）+ 正常注册不误报')
{
  const factories = new Map([['@other/plugin-a', () => ({})]])
  const queue = []
  const errors = []
  const loader = {
    mode: 'live',
    pendingQueue: queue,
    load: (reg) => factories.set(stripClientSuffix(reg.id), reg.factory),
    factories,
  }
  const sandbox = {
    window: { __ModuleLoader__: loader },
    console: { log: () => {}, warn: () => {}, error: (...a) => errors.push(a.map(String).join(' ')) },
    document: { currentScript: null },
    location: { search: '' },
  }
  sandbox.globalThis = sandbox
  runInContext(source, createContext(sandbox), { filename: 'client.js（alpha.3 live 正常）' })
  check('live 模式正常注册 0 条本插件错误', errors.length === 0, JSON.stringify(errors))
  check('本插件 id 写入 factories', factories.has(pkg.name))
}

// ---------- [10] 无 factories + 空 pendingQueue：不得包装 load / 不得误报 ----------
console.log('\n[10] 空 queue、无 factories：不包装 load')
{
  const queue = []
  const errors = []
  const originalLoad = (reg) => queue.push(reg)
  const loader = { load: originalLoad, pendingQueue: queue }
  const sandbox = {
    window: { __ModuleLoader__: loader },
    console: { log: () => {}, warn: () => {}, error: (...a) => errors.push(a.map(String).join(' ')) },
    document: { currentScript: null },
    location: { search: '' },
  }
  sandbox.globalThis = sandbox
  runInContext(source, createContext(sandbox), { filename: 'client.js（空 queue）' })
  check('空 queue 场景 0 条错误', errors.length === 0, JSON.stringify(errors))
  check('loader.load 未被包装', loader.load === originalLoad)
  check('本插件仍完成入队', queue.length === 1 && queue[0].id === pkg.name)
}

// ---------- [11] meta().stylesheets：alpha.3 样式注册契约 ----------
console.log('\n[11] meta().stylesheets 样式注册契约')
{
  const { registration } = runBundle(pkg.name)
  check('注册对象存在', !!registration && registration.id === pkg.name)
  const mod = registration.factory(() => ({
    createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {}, useRef: () => ({ current: null }),
  }))
  check('不以 slots 作为 Cordis 必需注入（否则必需服务缺席时 apply 永不执行）',
    Array.isArray(mod.inject) && mod.inject.length === 0,
    JSON.stringify(mod.inject))
  check('apply 用分阶段 ctx.inject(["slots"]) 等待服务并保留缺服务告警',
    /ctx\.inject\(\["slots"\]/.test(source) && /slots 服务缺失/.test(source))
  check('meta 是函数', !!registration && typeof registration.meta === 'function')
  let meta = null
  try { meta = registration.meta() } catch (e) { meta = { error: String(e && e.message ? e.message : e) } }
  const sheets = (meta && meta.stylesheets) || {}
  const paths = Object.keys(sheets)
  check('返回恰好一张样式表', paths.length === 1, JSON.stringify(paths))
  check('样式表路径稳定（src/client/cost-tracker.css）', paths[0] === 'src/client/cost-tracker.css', paths[0])
  const text = paths[0] && sheets[paths[0]] && typeof sheets[paths[0]].text === 'function'
    ? sheets[paths[0]].text({ asset: (ref) => ref })
    : ''
  check('样式文本含关键规则（.cost-wrap / .cost-card-value）',
    typeof text === 'string' && text.includes('.cost-wrap') && text.includes('.cost-card-value'),
    `len=${typeof text === 'string' ? text.length : typeof text}`)
  check('样式文本不含顶层 @import / @namespace（@scope 要求）',
    typeof text === 'string' && !/^\s*@(import|namespace)\b/m.test(text))
  check('源码不再包装 loader.load（防止误报回归）',
    !/loader\.load\s*=\s*function/.test(source) && !/queuedLoad/.test(source))
}

console.log('')
if (failures > 0) {
  console.log(`FAILED: ${failures} 项断言未通过`)
  process.exit(1)
}
console.log('OK: 全部断言通过')
