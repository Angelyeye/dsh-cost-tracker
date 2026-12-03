# 升级到 DSH 0.2.3-alpha.3：兼容性说明

> 适用插件版本：`@angelyeye/dsh-cost-tracker@1.13.0`
> 目标宿主：`@deepseek-ai/dsh@0.2.3-alpha.3`
> 对照宿主：`@deepseek-ai/dsh@0.2.2-rc.5`
> 本文记录本版本实际执行的验证命令与结果；未执行的项会明确标注「未验证」。

---

## 1. 结论与支持范围

| 项 | 状态 |
|---|---|
| `0.2.3-alpha.3` 安装 / 加载 / 启用 | **已验证**（默认、`style`、`scriptandstyle` 三种客户端模式） |
| `0.2.2-rc.5` 回归 | **已验证**（安装、启动、看板、侧边栏、导航图标、HTTP API、0 条本插件 console error） |
| 更老宿主（`>=0.1.0-rc.1`） | 保留 legacy 兜底，**未逐版本验证**；不承诺 UI 细节 |
| 7 个 Agent 工具的注册 / Native / PTC 组合层 | **已验证**（`NativeToolRegistry` + `PtcToolRegistry`） |
| 真实模型直调 / `run_code` 嵌套执行 | **未验证**（受 B1：无 mock/replay LLM 或测试凭据） |
| Node 要求 | alpha.3 `engines.node` 为 `^24.22.3 \|\| >=26.13.1`；CI 使用 Node 24.x |

`package.json` 的 `engines.dsh`：

```json
">=0.1.0-rc.1 || >=0.2.2-rc.5 || >=0.2.3-alpha.3"
```

DSH 的兼容性检查使用 `semver.satisfies(runtime, range, { includePrerelease: true })`，该范围显式覆盖 `0.2.3-alpha.3` 预发布。

---

## 2. 升级步骤

1. 确认 Node 版本：

   ```bash
   node --version   # 需要 v24.22.3+（或 >=26.13.1）
   ```

2. 升级宿主：

   ```bash
   npm install -g @deepseek-ai/dsh@0.2.3-alpha.3
   ```

3. 升级插件（二选一）：

   ```bash
   dsh plugin --profile web add @angelyeye/dsh-cost-tracker@1.13.0
   # 或在插件市场 / 设置 → 插件市场 中升级
   ```

4. 重启 `dsh web` 并刷新浏览器。升级后：

   - 看板、输入框花费胶囊、侧边栏峰谷条应正常显示；
   - 设置左侧出现「花费统计」，图标来自官方 `settings.section.icon` 插槽；
   - 控制台不应出现 `[dsh-cost-tracker] ...` 错误或 `client bundle 注册名与包名不一致`。

5. 验证启动与配置：

   ```bash
   DSH_HOME=/tmp/dsh-home dsh --profile web --dump-config | grep -A2 'id: dsh-cost-tracker'
   ```

   期望看到：

   ```yaml
   - id: dsh-cost-tracker
     name: '@angelyeye/dsh-cost-tracker'
   ```

---

## 3. Release notes 适用性矩阵（14 项）

| # | 上游变更 | 是否影响本插件 | 本次处理 | 验证 |
|---|---|---|---|---|
| 1 | 工具执行器改为可组合 Native/PTC 注册表 | 部分 | 继续使用 `ctx.tools.register(ToolDefinition)`；不引入旧 executor API；补契约测试与组合 smoke | `test/tool-registry.test.js`；`scripts/verify-alpha3-tools.mjs` 在 alpha.3 上 7 个 Native 工具 / 7 个 PTC bindings 通过 |
| 2 | Web/Desktop 升级 React 19 | 是（运行时） | 代码只用 `createElement/useState/useEffect/useRef`，无需改 API；真实 alpha.3 浏览器验证 | 默认 / `style` / `scriptandstyle` 三模式下看板、侧边栏、图标渲染；0 条 React 错误 |
| 3 | Web 插件按包启用 JS/样式隔离 | 是 | 样式迁移到 `meta().stylesheets`；`applyStyles()` 保留 rc.5 手工 `<style>` 兜底；宿主 `@scope` 自动生效 | `style` 与 `scriptandstyle` 下 `style[data-plugin][data-path]` 只有 1 个、含 `@scope`；计算样式 `grid` / `14px 16px` / `10px` |
| 4 | `ui-slots` / `ui-primitives` / `ui-dockkit` 改为插件包 | 部分 | 不直接 import；`slots` 不作为必需注入（改为 `ctx.inject` 分阶段等待）；缺 `slots` 时 250ms 后输出一次明确 warning，不抛异常 | `client-render.test.js` 缺 slots / 晚到用例；`scripts/verify-alpha3-client-lifecycle.mjs` 真实 Cordis；真实 roster 禁用 `ui-slots` 时观察到 warning |
| 5 | 文件编辑模式切到 `apply_patch` | 否 | 不引用编辑工具名，只统计 LLM 调用 | 静态审计 + 全量测试 |
| 6 | Office 工具重命名 `document_*`；PDF 后端 | 否 | 不引用 Office/PDF 工具 | 静态审计 + 启动回归 |
| 7 | 文件系统 API 新增 `writeBytes` | 否 | 插件用 `node:fs` 写本地存储，不走 Host fs 服务 | 存储测试与真实启动 |
| 8 | MCP 服务器按独立插件条目增删/启停 | 否 | 不注册/不读取 MCP | 静态审计 + 启动回归 |
| 9 | 按 Bundle 声明依赖路径加载同名包 | 可能 | `cordis.patch.yml` 仍只按包名插入自身，loader id 保持 `dsh-cost-tracker` | `dsh plugin add link:` + `--dump-config` 在 alpha.3 / rc.5 均只出现 1 行 |
| 10 | SDK 默认组合含 `cordis_inspect`、连接 MCP | 否 | Web-only，不使用 SDK profile | 文档不承诺 SDK 行为 |
| 11 | pi-ai 部署方可追加模型路由 | 部分 | 插件只读 `settings.describe()` 的 `llm-pi-ai`，不写用户配置 | `settings-compat.test.js` 新增用户 provider + 部署追加路由形状 |
| 12 | 插件可向自动化任务提交观测数据 | 否 | 未使用 | 静态审计 |
| 13 | 实验性执行环境（本地/SSH） | 否 | 未使用 | 静态审计 |
| 14 | Node.js `24.22.3` / `26.13.1` | 是（开发/CI） | CI 使用 Node 24.x；README 写明；所有验证记录 Node 版本 | `node --version` = `v24.22.3`；`npm test` exit 0 |

---

## 4. 本版本的关键行为变化

### 4.1 注册名护栏不再误报其他 bundle

根因：旧护栏在 alpha.3 的 boot queue 形态下包装全局 `loader.load`，把同一组合里其他插件的每次注册都误判为本插件注册名错误（alpha.3 实测 74 条、rc.5 67 条）。

现在护栏只比较本插件自己的 `DSH_REGISTRATION.id`，绝不覆盖 `loader.load`；v1.7.0 类事故仍会报一次。升级后控制台不再有这类噪声。

### 4.2 样式安装方式

| 宿主 | 样式节点 | 隔离 |
|---|---|---|
| `0.2.3-alpha.3` | `style[data-plugin="@angelyeye/dsh-cost-tracker"][data-path="src/client/cost-tracker.css"]` | `style` / `scriptandstyle` 下由 renderer 包 `@scope` |
| `0.2.2-rc.5` | `style[data-plugin][data-plugin-css="cost-tracker-plugin"]` | 无隔离能力，全局样式 |

- 依赖旧 `data-plugin-css` 选择器的外部主题/脚本，在 alpha.3 上需要改用 `data-path`。
- `[data-slot="sidebar.footer.action"]` 宿主选择器仍保留；在 `style` 隔离下它匹配不到宿主祖先，属于已知例外（见 §5）。

### 4.3 导航图标

- 改为注册官方 `settings.section.icon` 插槽（`id: "cost-dashboard"`，与 `settings.section` 一致）。
- **不再**在启动时读取/改写 `@deepseek-ai/dsh-client-ui-settings-general/lib/client.js`，也不再创建 `.cost-tracker-bak`。
- 插槽缺失的更老宿主自动回落齿轮。

### 4.4 自定义 roster 缺 `slots` 时的诊断

`slots` 不能声明为 Cordis 的**必需注入**：必需服务缺席时 Cordis 会让 fiber 一直 pending，`apply()` 根本不会执行，插件内的 warning 不可达，宿主 boot audit 只会显示该插件 “waiting for activation”。

v1.13.0 的处理：

- `exports.inject = []`，`apply()` 一定执行；
- `apply()` 内用 `ctx.inject(["slots"], …)` 等待服务：服务晚到仍会自动挂载全部插槽；
- 250ms 内服务仍未出现时，输出一次包含 `dsh-cost-tracker`、`slots`、`@deepseek-ai/dsh-client-ui-slots` 的 `console.warn`，不抛未捕获异常；
- 该诊断在 alpha.3 真实 Cordis 与真实“禁用 `ui-slots`” roster 中均观察到（见 §7.5）。

---

## 5. 已知不兼容项

1. **比 rc.5 更老的宿主未逐版本验证**：会走手工样式兜底与齿轮图标，UI 细节不承诺。
2. **`style` / `scriptandstyle` 隔离下，`[data-slot="sidebar.footer.action"]` 宿主布局规则不生效**：`@scope` 只作用于本插件子树，多插件在侧边栏底部的纵向堆叠由宿主决定。插件自身内容样式完整。
3. **`script` 隔离下跨 realm 的 `window` 事件不互通**：设置页与侧边栏/胶囊之间的即时广播仍在本插件内部工作；宿主或其他插件在页面 `window` 上派发的事件不会到达隔离 realm，Web Notification 可能不可用。
4. **自定义 Web roster 未包含 `ui-slots` / `ui-primitives` / `ui-dockkit` 时，插件 UI 无法挂载**：本插件会输出一次包含 `dsh-cost-tracker`、`slots`、`@deepseek-ai/dsh-client-ui-slots` 的 warning，且自身不抛异常。但宿主 `ui-renderer` 等包本身依赖 `ui-slots`，真实禁用该行时宿主会以 “required entries did not activate” 结束启动；这是宿主组合约束，不是插件崩溃。
5. **真实 LLM 工具调用未验证**：Native 模型直调、PTC `run_code` 嵌套执行、真实记账需要 B1（mock/replay 或测试凭据）。本次只验证注册/组合层。
6. **旧版导航图标补丁可能残留在已安装用户的宿主文件中**：v1.13.0 不再写入也不会自动还原；插槽图标优先生效。建议重装 DSH 或从 `client.js.cost-tracker-bak` 恢复官方文件。
7. **在 alpha.3 上，依赖 `style[data-plugin-css="cost-tracker-plugin"]` 的外部脚本/主题会失效**：新契约是 `style[data-plugin][data-path]`；rc.5 仍保留旧标签。
8. **声明 `0.2.3+` 但未实装 `meta().stylesheets` 的自建 shell**：样式能力门按 release 版本判断 renderer 已接管，不会再走 rc.5 手工 `<style>` 兜底。目标 alpha.3 已验证正常；alpha.1/2 与自建 shell 未逐版本验证，若自建 shell 只报版本号而无 renderer 能力，可能出现无样式。

---

## 6. 回滚

- 重新安装 `@angelyeye/dsh-cost-tracker@1.12.0` 并刷新页面。旧版本会恢复手工 `<style>` 注入（以及旧宿主上的 nav-icon 补丁路径）。
- 数据不迁移、不重写：`cost-tracker-records.json`、`cost-tracker-config.json`、`cost-tracker-prices.json`、`cost-tracker-import.json` 在升级/回滚后仍按原格式读取。
- 若旧版曾改写宿主设置外壳，可从 `.../dsh-client-ui-settings-general/lib/client.js.cost-tracker-bak` 恢复，或重装 DSH。

---

## 7. 本次验证命令与真实结果

### 7.1 自动化（Node 24.22.3）

```bash
node --version   # v24.22.3
npm test         # exit 0
```

结果：`npm test` 退出码 **0**，26 个测试文件真实执行、**862** 条 PASS（含新增 `tool-registry.test.js`、纳入门禁的 `fast-tier.test.js` / `token-format.test.js`），无跳过、无 `|| true`。关键子项：

```bash
node test/storage.test.js        # 91 passed, 0 failed（固定 2026-05-28 与真实时钟两条路径）
node test/client-registration.test.js  # 0 条 console.error；queue/live/空 queue/故障注入全通过
node test/client-render.test.js  # meta 样式、rc.5 兜底、图标插槽、缺 slots warning 全通过
node test/tool-registry.test.js  # 7 个 ToolDefinition 契约 + 全部 7 个 execute/render 通过
node test/settings-compat.test.js # 用户 provider + 部署追加路由只读通过
```

### 7.2 alpha.3 真实宿主（默认 / style / scriptandstyle）

宿主：

```bash
dsh --version   # 0.2.3-alpha.3
# 全新 DSH_HOME 下走官方安装路径
DSH_HOME=/tmp/dsh-home dsh plugin --profile web add link:/path/to/dsh-cost-tracker
# exit 0；profile dependencies/bundles 均出现 @angelyeye/dsh-cost-tracker
DSH_HOME=/tmp/dsh-home dsh --profile web --dump-config | grep -A2 dsh-cost-tracker
# - id: dsh-cost-tracker
#   name: '@angelyeye/dsh-cost-tracker'
```

启动日志：`cost tracker ready (static) · source=dsh syncVer=1 ...`。

浏览器断言（三种模式）：

| 断言 | 默认 | `style` | `scriptandstyle` |
|---|---|---|---|
| 本插件 `style[data-plugin][data-path]` 数量 | 1 | 1 | 1 |
| 样式文本含 `@scope ([data-plugin="@angelyeye/dsh-cost-tracker"])` | 否 | 是 | 是 |
| 侧边栏 `.cost-ps` 计算 `display` | `flex` | `flex` | `flex` |
| 看板 `.cost-cards` 计算 `display` | `grid` | `grid` | `grid` |
| `.cost-card` padding / border-radius | `14px 16px` / `10px` | 同左 | 同左 |
| 导航图标 `svg width/height` | `16/16` | `16/16` | `16/16` |
| 本插件 console error | 0 | 0 | 0 |

> 输入区胶囊需要真实会话才会挂载；本次未创建会话，胶囊只由 `client-render.test.js` 组件测试覆盖（见 §7.7）。

HTTP API（页面内）：

```js
await fetch('/api/cost-tracker/dashboard', { method: 'POST', body: '{}' })
// 200, { ok: true, realCost: 0, today: {...}, ... 20 keys }
```

宿主文件不被改写：

```bash
sha256sum node_modules/@deepseek-ai/dsh-client-ui-settings-general/lib/client.js
# 启动前后一致：31205a19e649d54e1ad72b9d36f3c43eee3b4383876bd293f106963fc5cc78ab
stat -c '%Y %s' .../client.js
# mtime/size 启动前后一致：1796237429 / 100412
```

> 注：该宿主安装目录在验证前已由旧版插件打过补丁；本次验证先用 `.cost-tracker-bak` 还原为官方文件，再启动 alpha.3。启动前后哈希与 mtime 均未变化，证明 v1.13.0 不再写宿主文件。

### 7.3 rc.5 回归

```bash
dsh --version   # 0.2.2-rc.5
```

- 启动日志含 `cost tracker ready`；
- 本插件样式节点为 `style[data-plugin][data-plugin-css="cost-tracker-plugin"]`（1 个，无 `@scope`）；
- 看板 `.cost-cards` = `grid`、卡片 padding/radius 生效；
- 设置左侧「花费统计」图标 `svg width/height = 16/16`（官方插槽生效，不是齿轮）；
- `POST /api/cost-tracker/dashboard` = 200；
- 当前页面本插件 console error = 0。

### 7.4 客户端 Cordis 生命周期（alpha.3）

```bash
DSH_ALPHA3_ROOT=/path/to/dsh-install npm run verify:alpha3-client
```

真实结果：必需注入反例 `applied=false`；当前实现 `apply()` 执行、250ms 后 warning 恰好一次且包含插件名 / `slots` / `ui-slots` 包名；slots 先到与 100ms 晚到均注册 5 个插槽且 0 条误报。

### 7.5 缺 `ui-slots` 的真实 roster

在临时 alpha.3 profile 的 `cordis.patch.yml` 中把 `ui-slots` 条目设为 `disabled: true` 后启动 Web：

- 浏览器控制台出现且仅出现一次：
  `[dsh-cost-tracker] slots 服务缺失：插件 UI 无法挂载（看板/胶囊/侧边栏）。请在 Web profile 的 bundles/roster 中加入 @deepseek-ai/dsh-client-ui-slots；插件记账与 Agent 工具不受影响。`
- 插件没有抛未捕获异常；
- 宿主自身报告 `web boot: 6 required entries did not activate`（`ui-renderer` 等直接依赖 `ui-slots`），页面因此无法启动。该失败属于宿主组合要求，不可能由插件单独修复；文档据此明确边界。

### 7.6 Native / PTC 组合层

```bash
DSH_ALPHA3_ROOT=/path/to/dsh-install npm run verify:alpha3-tools
```

真实结果（alpha.3）：

```text
PASS 7 个定义全部来自 ctx.tools.register
PASS Native 根提供全部 7 个工具
PASS PTC 根的直接工具只有 run_code（绑定不暴露为模型工具）
PASS PTC bindings() 含全部 7 个绑定
PASS 按模型工具名直接查 PTC 注册表拿不到绑定（unknown tool 语义）
OK: 注册/组合层通过。执行层（Native 模型直调 / run_code 嵌套调用）未验证：受 B1 阻塞。
```

### 7.7 未验证 / 阻塞项

| 编号 | 缺口 | 影响 |
|---|---|---|
| B1 | alpha.3 可用的 mock/replay LLM 或测试凭据 | 未执行真实 Native 模型直调、PTC `run_code` 嵌套调用、真实 LLM 记账；不在发布说明中声称已通过 |
| B2 | `script`（仅脚本）隔离的产品支持范围 | 本次不承诺跨 realm `window` 事件；样式通过 `meta` 已解决 |
| B3 | 比 rc.5 更老的宿主 | 仅 legacy 兜底，未逐版本验证 |
