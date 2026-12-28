# 发布说明

GitHub 仓库：<https://github.com/sqxy090123/dsh-css-compact>

npm 包名：`dsh-css-compact`

> 当前状态：GitHub 仓库已创建并同步；npm 包元数据、打包检查和手动发布工作流已准备，但尚未执行 `npm publish`，所以 npm 上暂时没有该包的版本页面。

## 发布前检查

```powershell
npm test
npm pack --dry-run
```

当前包内容包含 `index.js`、`host.js`、`config.js`、`core.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`README.md` 与 `LICENSE`，不包含测试和临时文件。

## 手动发布到 npm

1. 确认已登录 npm，并且该账号有权发布 `dsh-css-compact`：

   ```powershell
   npm whoami --registry=https://registry.npmjs.org
   ```

2. 确认 `package.json` 的版本号（首次发布前可改为 `0.2.0`）和 `repository` 地址正确。
3. 运行测试并发布：

   ```powershell
   npm test
   npm publish --access public --registry=https://registry.npmjs.org
   ```

4. 发布后创建对应的 Git tag 和 GitHub Release。

## 通过 GitHub Actions 手动发布

仓库包含 `.github/workflows/publish.yml`，只支持 `workflow_dispatch` 手动触发，不会在 push 时自动发布。

使用前需要在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 添加 `NPM_TOKEN`（npm 的 automation token）。然后在 **Actions → Publish npm package → Run workflow** 中填写版本标签，例如 `v0.2.0`。

发布前请确认版本号、`NPM_TOKEN` 权限和 npm 账号的 2FA/发布策略。
