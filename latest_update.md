# 最新的版本：0.2.3

## fix:
 - 在被折叠内容非常长（被压缩序号超过约 10 万个）时，`find_block_before` 使用展开运算符求范围可能触发 `RangeError` 栈溢出；改为循环计算最小/最大序号。
 - `find_block_before` 的 `query` 为空或只有空白时会把空串当作匹配并返回前若干行；现在返回 400 提示，且 `query` 最长 200 个字符。
 - `find_block_before` 的结果原先只有行数上限、没有字符预算，超长行可能让工具结果膨胀到数 MB；现在默认最多 4000 字符（`max_chars` 可调 500–20000），单行超过 400 字符时围绕匹配位置截断并附带 `textOffset`。
 - `find_block_before` 原先默认区分大小写，查询 `github` 而原文是 `GitHub` 时会误报未找到；现在默认不区分大小写，可用 `case_sensitive: true` 要求精确大小写，零命中时也会给出更可操作的提示。
 - 每次查询都会重新读取并派生整个块，重复查询同一块时浪费 I/O 与 CPU；现在按块缓存派生后的行文本（每会话 16 MB 上限的 LRU），并在 `find_block_before` 与 `get_block_lines` 之间共享。
 - 读取或派生被折叠消息失败时，异常原先会直接穿透到工具层；现在返回 `500: failed to read folded messages (...)`。
 - 会话投影的 `turnsBySeq` 原先每个事件都全量拷贝一次，长会话下是 O(n²)；改为只在 `turn/start` 时记录一段 `{ start, turn }`，查找时二分定位。
 - 会话投影通过 wire 下发给 Client 的块数据包含 `shadowedSeqs` 等内部字段，与 Client 自己的节点数据重复；现在只下发 `uuid`、`compact_time`、`round`、`used_token`。
 - 每个块行在每次渲染时都会各自重算隐藏范围并重建 CSS 文本；现在按聊天快照共享一份隐藏计划与样式文本，块行只读取自己的部分；分组订阅的依赖也从每次变化的 `entries` 数组改为分组键签名。
 - 块标题的时间格式化每次渲染都会新建 `Intl.DateTimeFormat`；现在复用同一个 formatter。

## new:
 - 新增 `get_block_lines(uuid, from, to)` 工具，可按行号读取被折叠原始消息的一段窗口（最多 200 行），与 `find_block_before` 共享缓存，用于查看命中行前后的上下文。
 - `find_block_before` 新增 `case_sensitive` 与 `max_chars` 参数，并在零命中、截断时给出更可操作的结果说明。

## os:
 - 修复了一些已知问题，刷了一些视频（）
