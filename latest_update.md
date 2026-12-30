# 最新的版本：0.2.4

## fix:
 - `get_block_lines` 只限制了返回行数（最多 200 行）却没有字符预算和单行裁剪，被折叠内容里很长的行（如压缩后的 JSON 工具返回）可能让工具结果膨胀到数 MB；现在默认最多 4000 字符（`max_chars` 可调 500–20000），单行超过 400 个字符时只保留前 400 个字符并附 `textOffset: 0`，被预算跳过的行会在结果中带 `budgetExceeded: true` 与 `skipped`。
 - 隐藏计划缓存只比较 `order`、`nodes` 等对象身份，而 DSH 的 ChatNodeStore 会原地更新节点且 `order` 身份不变，可能命中陈旧计划；现在通过节点 store 的版本数组与分组件的成员数组身份校验并在变化时重建。
 - 步骤过程分组头只在单个块隐藏其全部成员时才会隐藏，两个块各隐藏一半成员时分组头会残留；现在按所有块隐藏行的并集统一判断，并且每个分组只判断一次。
 - 匹配行裁剪的 `textOffset` 在大小写转换改变字符串长度时（例如 `İ`）会偏移；现在按原始文本索引重新定位。
 - `escapeAttribute` 补充换页符转义。
 - 将 `engines.dsh` 与 README 中的适配版本从 `0.4.0-rc.1` 更新为 `0.4.1-alpha.1`。
 - `package.json` 的描述中工具列表补全为 `get_all_blocks`、`find_block_before` 与 `get_block_lines`。

## new:
 - `get_block_lines` 新增 `max_chars` 参数（整数 `500`–`20000`，默认 `4000`），并在结果被预算截断时返回 `budgetExceeded` 与 `skipped`。

## os:
 - 修复了一些已知问题，优化了agent对于工具的调用，看了一些小说（）
