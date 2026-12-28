# 发布说明

GitHub 仓库：<https://github.com/sqxy090123/dsh-css-compact>

npm 包名：`dsh-css-compact`

> 当前状态：`dsh-css-compact@0.2.1` 已发布到 npm（<https://www.npmjs.com/package/dsh-css-compact>，`latest = 0.2.1`）。0.2.1 恢复了 `get_all_blocks` 工具（0.2.0 中误删），与 `find_block_before`（带 `limit` 上限）一起提供；不注入提示词。发布工作流已改为 npm trusted publishing（OIDC，不再使用 `NPM_TOKEN` secret）。

## 发布前检查

```powershell
npm test
npm pack --dry-run
```

当前包内容包含 `index.js`、`host.js`、`config.js`、`core.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`README.md` 与 `LICENSE`，不包含测试和临时文件。

## 通过 GitHub Actions 发布（推荐，trusted publishing）

仓库包含 `.github/workflows/publish.yml`，只支持 `workflow_dispatch` 手动触发，不会在 push 时自动发布。它使用 OIDC 信任发布，不需要在 GitHub Secrets 里保存 npm 令牌。

首次使用前在 npmjs.com 配置 trusted publisher（需要登录 npm 账号）：

1. 打开 npm 上 `dsh-css-compact` 的 **Settings → Trusted publishing**（包尚未发布时，在账号的 **Trusted Publishers / Pending publisher** 中为该包名新增）。
2. 选择 **GitHub Actions**，填写：
   - Organization or user：`sqxy090123`
   - Repository：`dsh-css-compact`
   - Workflow filename：`publish.yml`
   - Environment：留空
3. 在 GitHub **Actions → Publish npm package → Run workflow** 中填写版本标签，例如 `v0.2.0`。

工作流会先运行测试与打包检查，再用 `npm publish --provenance` 发布并创建 GitHub Release。

## 本地手动发布

需要先在本机登录 npm（`npm login --registry=https://registry.npmjs.org`，或提供有效的 npm 令牌）：

```powershell
npm test
npm publish --access public --registry https://registry.npmjs.org
```

发布后创建对应的 Git tag 和 GitHub Release。
