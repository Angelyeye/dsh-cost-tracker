# 花费统计 · 设置导航图标

图标文件：`icon.svg`（16×16，`currentColor`，深浅主题自适应）。
设计：双柱（统计图表）+ 描边 ¥（花费），与 DSH 内置 16px outline 图标风格一致。
多尺寸 / 深浅色 / 导航行效果预览：`icon-preview.html`。

## 当前生效方式（v1.13.0 起：官方插槽）

DSH 0.2.3-alpha.3 与 0.2.2-rc.5 的 settings shell 都声明了
`settings.section.icon`（`kind: "list"`, `inline: true`, `scope: "root"`），
并按 `{ only: row.id, fallback: navIcon(row.id) }` 渲染：

```js
renderSlot('settings.section.icon', { size: 16, active: row.id === active }, {
  only: row.id,
  fallback: navIcon(row.id),
})
```

插件在 `client.js` 的 `apply()` 中注册：

```js
slots.inject("settings.section.icon", () => slots.register(
  { name: "settings.section.icon", id: "cost-dashboard", order: 30 },
  (props) => pluginIcon((props && props.size) || 16),
))
```

- `id` 必须与 `settings.section` 的 `id`（`cost-dashboard`）完全一致；
- 组件接收 `{ size, active }`，这里只使用 `size`；
- 插槽缺失的更老宿主由宿主自动回退齿轮；
- **插件不再读取/写入宿主 `client.js`**，也不创建 `.cost-tracker-bak`。

## 历史实现（v1.1.0 – v1.12.0，已移除）

旧版本在 Host 启动时执行 `ensureNavIconPatch()`，向：

```text
<dsh 安装目录>/node_modules/@deepseek-ai/dsh-client-ui-settings-general/lib/client.js
```

的 `function navIcon(id)` 开头插入 `cost-dashboard` 分支，并首次备份原文件为
`client.js.cost-tracker-bak`。该做法依赖宿主产物内部变量名与压缩结构，且会修改
只读安装目录；alpha.3 起改为官方插槽后已整体删除。

## 升级后仍看到齿轮 / 想清理旧补丁

1. 确认插件版本 `>= 1.13.0`（`dsh plugin --profile web list` 或插件市场）；
2. 刷新页面（客户端 bundle 有 no-cache 语义）；
3. 若旧版补丁仍在，宿主文件里可能残留 `cost-dashboard` 分支：
   - 推荐：重装/升级 DSH，覆盖 `dsh-client-ui-settings-general`；
   - 或从同目录 `client.js.cost-tracker-bak` 恢复官方文件；
4. 新插槽图标优先生效，残留补丁不会阻断启动；清理只是为了让宿主文件回到官方状态。

## 手动替换图标（仅自定义构建）

如果你的部署需要不同图标，建议直接修改插件源码中的 `pluginIcon()`（`client.js`），
不要改宿主文件；重新加载插件客户端 bundle 后刷新页面即可。
