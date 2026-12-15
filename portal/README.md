# Motion Studio 官网

[ms.hotuns.me](https://ms.hotuns.me/) 是独立的 Astro 静态站点。服务器使用 Caddy。桌面程序、原有 Sealos 站点、更新清单和分享服务仍沿用各自的发布流程。

## 内容来源

- `src/pages/` 包含首页、文档、手柄支持、下载和更新日志。站内搜索读取构建时生成的 `search.json`，关键词只在浏览器内处理。
- `../docs/guide/index.html` 提供 18 章教程和固定章节 ID。`src/data.ts` 将章节拆页，添加新版操作提示，并导入选定的进阶 Markdown。调整教程结构时保留章节 ID、旧锚点及截图标记，检查 PDF 分页。
- `../docs/chinese-controller-guide.md` 是手柄筛选和切换方法的数据源。修改表格后要检查连接类型、独立背键、待验证状态及链接。引用的设备能力需要实机核对。
- 下载地址读取 `../src-tauri/sealos-release-url.txt` 中的发布源。页面只接受符合预期域名、版本和文件名的两个 Windows 安装文件地址。清单不可用时链接指向 GitHub Releases。
- `../docs/releases/v*.md` 生成可搜索的历史版本。新版本尚未静态构建时，更新页会将已通过地址检查的清单中的新版说明按纯文本显示。发布新版后重新构建官网，更新历史索引和教程。
- 封面模型和许可证沿用仓库资源。模型变更后运行开发服务器，再执行 `node render.mjs http://127.0.0.1:4321/`，刷新无 WebGL 时的预览图。演示只处理页面手势，不读取手柄。

## 本地工作

在本目录下使用 Node.js 22.13+、npm 和本机 Chrome / Edge。可通过 `CHROME_PATH` 指定 Chromium 可执行文件。打印中文需要系统安装中文字体。

```powershell
npm ci
npm run dev
```

`npm run build` 生成 `dist/` 并使用无头 Chromium 将图文教程打印为 `dist/manual.pdf`，在仓库 `output/pdf/` 同步导出一份。旧的 Sealos PDF 单独保留。预览构建产物用 `npm run preview`。在 `npm run check` 与 `npm test` 中校验 TypeScript、站内链接、手机和平板宽度、下载清单回退、模型、搜索及教程交互。测试在本地拦截请求，使用模拟清单。

## 发布和回滚

现有源站目录为 `/srv/motionstudio`。部署账号使用本机 SSH 代理或默认密钥，需要已核实的 SSH 主机记录、非交互 sudo、tar 和 Compose。凭据和服务器地址不写入仓库。

```powershell
$env:MS_PORTAL_SSH = 'ubuntu@服务器地址'
npm run deploy
```

该命令先检查、构建和测试，再传输静态产物。脚本核对归档 SHA-256，解包到单独版本目录，以原子替换方式更新 `www/current` 软链接。通过源站 HTTPS 核对首页哈希，失败时恢复前一版本。核对公网首页、下载链接、教程和 PDF。保留最近可用版本以便回滚，定期检查空间。

在服务器上回滚到发布输出中的上一版时，先核对具体目录名和内容。

```sh
cd /srv/motionstudio/www
readlink current
ls -d release-*
previous=替换为已确认的目录名
test -s "$previous/index.html" && sudo ln -s "$previous" rollback-next && sudo mv -Tf rollback-next current
curl -fsS --resolve ms.hotuns.me:443:127.0.0.1 https://ms.hotuns.me/ -o /dev/null
```

`deploy/compose.yaml` 和 `deploy/Caddyfile` 与首次部署的入口配置一致。常规内容发布不替换入口。首次搭建时将这两个文件放到 `/srv/motionstudio`，创建 `www` 和指向初始静态目录的 `www/current` 相对软链接，再执行 `sudo docker compose up -d`。Caddy 使用持久证书卷，静态目录只读，容器日志保留 3 份、每份 5 MB。Cloudflare 回源建议为本域名单独选用 Full (strict)。在验证前保留对代理转发的 HTTPS 请求头的兼容。
