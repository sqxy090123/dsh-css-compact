# 最新的版本：0.2.6

## fix:
 - 焦点环的 `outline` 依赖 `--dsw-alias-brand-primary`，变量未定义时整条声明失效、键盘焦点环再次消失；现在加 `currentColor` 回退。
 - `line_offset` 原先对窗口内每一行都生效，多行窗口里较短的行会返回 `text: ""`，模型可能误判为这些行是空的；现在要求 `from === to`（单行窗口），否则返回 400。
 - `get_block_lines` 在 `from` 超过总行数时返回 `to = from - 1`（大于真实行数），容易误导模型；现在 `to` 等于 `totalLines` 并返回 `empty: true`。
 - 工具定义常驻字符数因新增参数反而从 3472 增至 3543；精简参数说明后合计 3369 字符（描述 1825 + schema 1544），低于 0.2.4。
 - `build.yml` 的 `publish` job 在每次推送 main 时仍会执行检出与安装步骤；现在用 job 级 `if` 只在 tag 或 `workflow_dispatch` 时运行。
 - README 补充“折叠内容无法被浏览器 Ctrl+F 找到”的已知限制。
 - `messageText` 增加对 `tool-result` 形状内容块的防御性展开（DSH 0.4.1 的工具结果实际是 `role: 'tool'` 的普通内容块，此分支用于其他 provider/插件贡献的形状）。

## new:
 - 无。

## os:
 - 感谢使用 dsh-css-compact，欢迎在 GitHub Issues 反馈问题或建议。新年快乐！
