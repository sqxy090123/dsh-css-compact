# dsh-css-compact

把 DeepSeek Harness 压缩前的对话折叠为可展开的 `<block>` 抽屉，让长对话在聊天页只保留压缩块和后续消息，降低大量历史消息的 CSS 布局与绘制开销。

适用版本：DSH `0.4.0-rc.1`。

- GitHub：<https://github.com/sqxy090123/dsh-css-compact>
- npm 包名：`dsh-css-compact`（当前尚未发布版本）

## 功能

- 在每次成功压缩后，根据 `compaction/summary` 的 `shadowedSeqs` 生成一个块。
- 每个块都是一个抽屉：
  - 默认收起；聊天页用 CSS 隐藏块内的原始消息，只显示一行块信息：压缩时间、对话轮数、消耗 token、v4 UUID。
  - 点击块标题行（或按 Enter / Space）展开；再次点击收起。
  - 展开后直接显示 DSH 主 Chat 流中的原生消息行，复用用户/助手气泡、Markdown、推理、工具卡片、系统提示等官方渲染器，因此格式与主对话一致。
  - 块标题保留在压缩信息处；原生消息行位于标题上方，展开后向上滚动即可查看。
  - 打开状态下块内行使用 `content-visibility:auto`，浏览器只对视口附近的行做布局与绘制，离屏行跳过渲染工作。
- 默认同一个对话窗口（按 Session 区分）最多同时展开一个抽屉；超过上限时关闭最早打开的抽屉（FIFO）。
- 默认展开的抽屉在块整体（标题行与抽屉内容）移出浏览器可视绘制区时自动收起；切换会话、块卸载时也会收起。
- 每次压缩后的第一次模型步骤会注入：
  - 一条要求立即调用 `css_compact` 的提示词；
  - 一份当前已有块的 JSON，格式为：
    ```json
    {
      "550e8400-e29b-41d4-a716-446655440000": {
        "compact_time": "2026-12-28T10:34:25.000Z",
        "round": 12,
        "used_token": 3456
      }
    }
    ```
- 提供模型工具：
  - `css_compact`：无参数，登记并返回当前会话最新的块。
  - `get_all_blocks`：无参数，返回当前会话全部块元数据 JSON。
  - `find_block_before(uuid, query)`：在被折叠的原始消息里查找字符串。

## 抽屉设置

插件 Config 提供两个可热更新的配置项：

| 配置项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `maxOpenDrawers` | 整数 `1`–`20` | `1` | 同一对话窗口最多同时展开的抽屉数。打开超过上限时，按打开顺序关闭最早的抽屉。 |
| `closeOnLeaveViewport` | 布尔 | `true` | 展开的抽屉块整体（标题行与抽屉内容）移出可视绘制区时自动收起。关闭后不会因移出视口自动收起，但仍会在块卸载、切换会话、FIFO 超限或调小 `maxOpenDrawers` 时收起。 |

在 DSH 的插件配置中修改 `css-compact` 行的 `config` 即可，例如：

```yaml
config:
  maxOpenDrawers: 2
  closeOnLeaveViewport: true
```

两个字段都声明为 volatile，修改后会同步到已打开的页面并立即生效；把 `maxOpenDrawers` 调小会立刻收起最早打开的抽屉。配置只影响当前 Client 会话的抽屉状态，不会写入会话日志。

## 设计说明

DSH 的会话日志是追加式的，旧消息事件不能原地改写。本插件因此不修改日志，而是：

1. Host 端从 `compaction/summary` 事件派生块；
2. Client 端把带 UUID 的块标题保留在 `compaction/summary` 对应的压缩信息位置，并用 `<style>` 生成的 CSS 规则把块内原始消息行设为 `display:none`；隐藏范围包括：
   - 锚点落在 `shadowedSeqs`（以及事件自带的 `shadowedRange`）内的行；
   - 被压缩 Turn 中排在 `shadowedRange` 之后、压缩摘要之前的尾部行（工作区改动卡片、Turn 收尾行等）；
   - 成员行全部被隐藏的步骤过程分组（`data-chat-group-key`）——DSH 的分组标题不是节点行，必须整组隐藏，否则压缩后仍会残留“已调用工具……”这类标题；
   - 原生压缩标记行（`manual-compaction` / `compaction`）始终保持可见，压缩摘要之后的消息不受影响；
3. 点击块时，CSS 不再隐藏该块的原生行，而是让 DSH 官方 Chat 渲染器直接显示它们（这些行位于块标题上方），并为它们加上 `content-visibility:auto`；
4. 多个块范围重叠时，已打开块覆盖的原生行不会被其他关闭块的隐藏规则遮住；
5. 停用插件时，块节点、样式、Host 工具和配置一起卸载，所有对话立即恢复原始消息。

这等价于“遍历所有对话并 unwrap”，但不需要重写历史，也不会因为卸载中断而留下半截数据。当前版本在 `compaction/summary` 落盘时即生成块，`css_compact` 是幂等确认并返回最新块，不负责改写历史。重新启用插件后，已有压缩事件会再次形成块；如果希望“必须调用 `css_compact` 后才折叠”或“重新启用后不自动折叠”，需要再约定持久化的激活状态。

### 字段含义

- **UUID**：直接使用 DSH 压缩事务的 `compactionId`。当前 DSH 用 `crypto.randomUUID()` 生成它，因此是真正的随机 v4 UUID，并且重启、恢复、分叉后保持稳定。
- **compact_time**：`compaction/summary` 事件时间，ISO 8601 字符串。
- **round**：`shadowedSeqs` 中人类用户消息、助手消息和工具结果所属的不同 `turn` 数；没有可识别轮次时回退为 1。
- **used_token**：`compaction/summary.shadowedTokenCount`，即被压缩内容按 DSH token meter 估算的 token 数，不是总结请求的计费 token。

### `find_block_before` 返回格式

- UUID 不存在：`404: uuid<uuid> not found.`
- UUID 存在但 query 不存在：`0: query<query> not found in uuid<uuid>`
- 找到：
  ```
  0: {"0":{"line":12,"text":"原始消息中的这一行","role":"user","seq":34}}
  ```
  `line` 是块内从 1 开始的累计行号，`text` 是匹配行，`role` 是消息角色，`seq` 是原始事件序号。匹配区分大小写，按单行子串查找。

## 安装

在 DSH 的 **Plugins** 页面选择 **Add plugin**，添加本地目录：

```
F:\dsh-workspace\plugins\dsh-css-compact
```

或由 `plugin_manager` 安装该目录。安装后插件默认启用；在 **Plugins** 中停用即可解除全部块折叠。

npm 版本发布后，也可以直接安装 `dsh-css-compact`；当前仓库尚未执行 `npm publish`。

## 已知限制

- 这是非破坏性折叠：旧消息仍在会话日志和 Chat 的 React 节点树中，只是不参与浏览器布局和绘制。若 CPU 热点来自 React 对旧消息节点的持续协调，而不是 CSS 布局/绘制，`display:none` 不能消除那部分开销。
- 打开抽屉后，离屏原生行通过 CSS `content-visibility:auto` 跳过布局与绘制，但 React 节点仍由 DSH 主 Chat 流持有；这不是把离屏节点从 React 树中卸载。若需要真正的 React 级虚拟化，需要 DSH 提供原生虚拟列表接口或修改 ChatFlow。
- 原生消息行在事件顺序上位于压缩标记之前，因此展开后内容显示在块标题上方，而不是下方；块标题仍留在压缩信息处，确保 UUID 和展开/收起入口可见。
- 折叠基于 DSH Client 暴露的 Chat 节点、Conversation 分组视图与 DOM 属性（`data-chat-node-key`、`data-chat-group-key`）；DSH 若改动这些属性或分组结构，需要同步调整。
- 抽屉内容来自当前 Client 已加载的 Chat 节点；如果某个旧块的消息已经被分页裁掉，打开时只能显示当前已加载的原生行。需要跨页查询原始内容时，模型可调用 `find_block_before`。
- 抽屉打开状态是内存态，不跨刷新持久化；同一 Session 若同时显示在多个 Chat 视图中，它们共享打开状态，任一视图触发自动关闭或卸载都会关闭该抽屉。
- `find_block_before` 只查询当前会话内的块，不跨会话搜索。
- 依赖 DSH 的 `compaction/summary` 事件结构；如果未来版本改变压缩事件字段，需要同步调整。
- 块 UUID 复用 `compactionId`；如果某个旧会话的 `compactionId` 不是 v4，不会伪造新的稳定 UUID。

## 开发

```powershell
npm test
npm run pack:check
```

主要文件：

- `index.js`：Host 插件入口，导出 `apply` 与 `Config`。
- `host.js`：Host 工具、会话投影、`agent/pre-step` 注入。
- `config.js`：`maxOpenDrawers` 与 `closeOnLeaveViewport` 的 Schemastery Config。
- `core.js`：投影、块生成、文本搜索等纯逻辑。
- `client.js`：Chat 块节点、抽屉状态管理、原生行显隐与视口跳过绘制规则。
