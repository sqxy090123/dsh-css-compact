# 发布说明

GitHub 仓库：<https://github.com/sqxy090123/dsh-css-compact>

npm 包名：`dsh-css-compact`

> 当前状态：`dsh-css-compact@0.2.2` 已发布到 npm（<https://www.npmjs.com/package/dsh-css-compact>，`latest = 0.2.2`）。0.2.2 新增「插件 → CSS 压缩折叠 → 设置」界面配置 `maxOpenDrawers`（无需手改配置），并同步了 README 与工具描述；`get_all_blocks` 与 `find_block_before` 两个工具不变。发布工作流为 `.github/workflows/build.yml`，使用 npm trusted publishing（OIDC，不再使用 `NPM_TOKEN` secret）。

## 发布前检查

```powershell
npm test
npm pack --dry-run
```

当前包内容包含 `index.js`、`host.js`、`config.js`、`core.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`README.md` 与 `LICENSE`，不包含测试和临时文件。

## 通过 GitHub Actions 发布（推荐，trusted publishing）

仓库包含 `.github/workflows/build.yml`，使用 OIDC 信任发布，不需要在 GitHub Secrets 里保存 npm 令牌：

- 推送到 `main`：运行测试与打包检查，不发布。
- 推送 `v*` tag：测试与打包检查后发布到 npm。
- `workflow_dispatch` 手动触发：测试与打包检查后发布到 npm（发布前需在 `package.json` 中改好新版本号）。

首次使用前在 npmjs.com 配置 trusted publisher（需要登录 npm 账号）：

1. 打开 npm 上 `dsh-css-compact` 的 **Settings → Trusted publishing**（包尚未发布时，在账号的 **Trusted Publishers / Pending publisher** 中为该包名新增）。
2. 选择 **GitHub Actions**，填写：
   - Organization or user：`sqxy090123`
   - Repository：`dsh-css-compact`
   - Workflow filename：`build.yml`
   - Environment：留空
3. 发布新版本：先修改 `package.json` 的 `version` 并提交推送到 `main`，然后创建并推送对应的 tag，例如 `git tag v0.2.2 && git push origin v0.2.2`；或在 GitHub **Actions → build → Run workflow** 手动运行。

工作流会先运行测试与打包检查，再用 `npm publish --provenance` 发布。发布 job 需要 `id-token: write` 权限（已配置），npm 通过 OIDC 校验仓库与工作流文件名后签发临时凭据。

## 本地手动发布

需要先在本机登录 npm（`npm login --registry=https://registry.npmjs.org`，或提供有效的 npm 令牌）：

```powershell
npm test
npm publish --access public --registry https://registry.npmjs.org
```

发布后创建对应的 Git tag 和 GitHub Release。
