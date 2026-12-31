# 最新的版本：0.2.5

## fix:
 - `get_block_lines` 的 `to` 原先恒为请求的结束行，字符预算截断时仍返回请求的 `to` 且 `truncated` 只看块尾，模型可能误以为整个窗口都已读完；现在 `to` 是最后一条实际返回的行号，还有后续行时附带 `nextFrom`，`truncated` 与 `budgetExceeded`/`skipped` 语义分开。
 - `get_block_lines` 的超长行原先只能读前 400 个字符，命中在行中后段时无法继续读；新增 `line_offset` 参数，可从指定字符偏移继续读取。
 - 当 ChatNodeStore 不提供 `values()` 时，隐藏计划缓存把 `undefined === undefined` 当成新鲜，可能复用陈旧计划；现在缺少该信号时跳过缓存。
 - 块标题的内联 `outline:none` 压掉了样式表里的 `:focus-visible` 规则，键盘焦点环不可见；已移除该内联样式。
 - 无效的压缩时间戳会让 `new Date(...).toISOString()` 抛错（Host 投影与 Client 块节点各一处）；现在回退为空字符串。
 - `get_all_blocks` 用普通对象作 UUID 映射，`compactionId` 为 `__proto__` 时会静默丢失该块；改用无原型对象。
 - `Intl.DateTimeFormat` 的 `hour12:false` 在部分 locale 下可能显示 24:00；改用 `hourCycle: 'h23'`。
 - 块标题的 `aria-label` 重复播报“已压缩对话”；已去重。
 - 打开抽屉时会不必要地重建默认快照，导致其它会话的行重渲染；现在仅在设置变化时重建。
 - 三个模型工具的描述过长，且 `find_block_before` 的描述自相矛盾（“Call this first” 与 “Call get_all_blocks first” 同时出现）；已精简并统一为“先 get_all_blocks”。
 - 超过 16 MB 的单个块会被缓存、挤掉其它缓存后又把自己挤掉（缓存抖动）；现在超过预算的块不入缓存。
 - 同一块的并发查询会重复读取与派生事件；现在共享同一个进行中的 Promise。
 - `build.yml` 把 `id-token: write` 授予了跑测试的同一个 job；已拆分为 `test` 与 `publish` 两个 job，只有 `publish` 拥有 OIDC 权限。
 - 文档漂移：locale 描述仍写“两个模型工具”、README 写“点击边框收起”（实现只有标题可点）；已更新。

## new:
 - `get_block_lines` 新增 `line_offset` 参数，可在超长行内继续向后读取；返回值新增 `nextFrom`。
 - `get_all_blocks` 新增可选 `limit` 参数（1–200），只返回最近的若干个块。

## os:
 - 新年快乐！
