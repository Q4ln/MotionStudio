# Motion Studio 分享服务

客户端访问固定的 HTTPS 地址 https://ms-share-xxnaqnbp.sealosbja.site 。服务使用 Node 24 内置 HTTP、SQLite 和 zlib，单副本，独立 1 GiB PVC。无需软件发布凭证。容器以非 root 用户运行，禁止挂载服务账号令牌。NGINX 入口终止 TLS，代理须覆盖 X-Real-IP。

- POST /v1 接收 data、days 和随机 token。data 为 MS1.、MSG1. 离线码或 .msfilter JSON。token 为 32 个字节的十六进制字符串，仅客户端保留明文。重复提交同一有效凭证和相同内容复用原到期时间。每个来源 IP 每分钟最多 10 次提交，其他操作每分钟 100 次。
- GET /v1/MS-XXXX-XXXX 仅返回 data 和 expires。GET /s/MS-XXXX-XXXX 返回纯文本导入说明。任何拿到短码或链接的人都可读取。数据不是端到端加密的，不适合分享机密。服务不记录请求正文或撤销凭证，入口代理访问日志可能包含短码。
- DELETE /v1/MS-XXXX-XXXX 使用 Bearer 撤销凭证，立即删除。失效后读取返回 404。服务每 10 分钟清理到期条目。单条限制 512 KiB，滤波器限制 256 KiB，每个服务最多 5 万条且受存储容量限制。容量耗尽会拒绝新上传。
- 服务校验编码和基本格式。导入时客户端继续验证配置和脚本，预览后由用户确认。管理记录存储在当前 Studio 数据目录的 shares-v1.json，删除该文件将丢失撤销能力。已下载的副本无法远程删除。
- 客户端保留文件和离线长码。联网分享故障时可使用离线方式。

## 本地验证

仓库根目录执行 `npm run test:sharing`，使用 Node 22.13+。默认不连接公网。仅在确认允许访问正式分享服务时设置 MS_SHARE_SMOKE=1 并运行 `node --test tests/cloud-service.test.mjs`，或单独运行 Rust 忽略测试 short_code_live_synthetic。两者只使用合成数据，正常结束时撤销测试码。

## 维护

在已核实的 Sealos 工作区及命名空间中更新 ms-share-v1 ConfigMap 的 server.mjs，应用 sealos.yaml 后重启同名 Deployment。ConfigMap 文件经符号链接挂载，入口使用 --preserve-symlinks-main。检查 rollout 状态和 /health。重建 Deployment 时保留 PVC，避免清空未到期的分享。没有独立的异地备份，分享服务不可作为唯一备份。
