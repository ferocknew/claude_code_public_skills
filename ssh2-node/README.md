# ssh2-node

基于 [ssh2](https://github.com/mscdex/ssh2) 的 SSH 客户端工具，用于远程命令执行、SFTP 文件传输和端口转发。

**零依赖**：已打包为单个 `skill.js`，不需要 `npm install`，直接 `node skill.js` 即可使用。

## 为什么用它

相比系统 `ssh` / `scp` / `sshpass`：

| 能力 | ssh2-node | 系统 ssh 命令 |
|------|-----------|---------------|
| 密码认证免交互 | 原生支持 | 需 sshpass（Linux）或手工输密码 |
| 输出结构化 | JSON（便于程序处理） | 纯文本，需解析 |
| 端口转发 | 内置 `tunnel` 命令 | 需手写 `-L` 参数并管理进程 |
| 跨平台一致 | Windows / macOS / Linux 相同行为 | Windows 的 ssh 行为有差异 |
| 错误提示 | 中文可执行提示（`hint` 字段） | 英文原始报错 |

## 快速开始

```bash
# 1. 执行远程命令
node skill.js exec "uname -a" --ssh host:192.0.2.10,user:xxx,password:xxx

# 2. 上传文件
node skill.js sftp put ./dist /var/www/html --ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519

# 3. 建立隧道
node skill.js tunnel --local 13306 --remote-host 192.0.2.10 --remote-port 3306 \
  --ssh host:192.0.2.10,user:xxx,password:xxx
```

## 命令一览

| 命令（别名） | 说明 |
|------|------|
| `exec`（`run`） | 执行单条远程命令 |
| `shell`（`script`） | 同一连接执行多条命令，支持 `--keep-going` |
| `sftp`（`file`） | 文件传输与远程文件操作：`put/get/ls/mkdir/rm/stat` |
| `tunnel`（`forward`） | 端口转发（本地 → 远程可达目标） |
| `keygen` | 生成 SSH 密钥对 |

完整参数说明见 `SKILL.md` 或 `node skill.js --help`。

## 连接参数

统一通过 `--ssh` 传入，逗号分隔的 `key:value`，键名大小写不敏感：

| 键 | 说明 |
|------|------|
| `host` | 主机地址（必需） |
| `user` / `username` | 用户名（必需） |
| `port` | SSH 端口，1-65535（默认 22） |
| `password` | 密码认证（可含逗号） |
| `key` / `privatekey` | 私钥路径，支持 `~` 与 `~/` 展开 |
| `passphrase` | 私钥口令（加密私钥必需） |
| `timeout` | 连接超时毫秒（默认 20000） |
| `keepalive` | 心跳间隔毫秒，0 表示关闭（默认 10000） |
| `fingerprint` | 强制校验主机密钥指纹，格式 `SHA256:<base64>` |
| `trykeyboardinteractive` | 启用 keyboard-interactive 认证应答 |
| `insecure` | 跳过主机密钥校验 |
| `quiet` | 抑制主机密钥提示类告警（建议改用 known_hosts 录入） |

```bash
# 密码认证
--ssh host:192.0.2.10,user:xxx,password:xxx

# 私钥认证
--ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519

# 加密私钥
--ssh host:192.0.2.10,user:xxx,key:~/.ssh/deploy,passphrase:xxx
```

逗号切分：只有逗号后紧跟已知键名加 `:`（或恰为 `insecure` / `trykeyboardinteractive`）时才作为分隔符，因此密码可以含逗号；私钥路径支持 `~`、`~/` 展开。

`--ssh` 的默认值也可由环境变量提供（优先级：CLI > 已有环境变量 > `.env` > 默认值）：`SSH_HOST`、`SSH_USER`、`SSH_USERNAME`、`SSH_PORT`、`SSH_PASSWORD`、`SSH_KEY`、`SSH_PASSPHRASE`、`SSH_TIMEOUT`、`SSH_KEEPALIVE`、`SSH_FINGERPRINT`、`SSH_INSECURE`（设为 `1`）、`SSH_TRY_KEYBOARD`（设为 `1`）、`SSH_KNOWN_HOSTS`、`SSH_HOSTKEY_QUIET`（设为 `1`）。默认读取入口同目录的 `.env`，可用 `--dotenv-file <路径>` 指定其他文件，模板见 `.env.example`。`--no-dotenv` 可完全禁用 `.env`，且优先于 `--dotenv-file`；`--dotenv-file` 指定的文件不存在时以退出码 2 结束。

## 主机密钥校验

默认只核对本机 `~/.ssh/known_hosts`（`SSH_KNOWN_HOSTS` 可指定路径，支持 `~` 展开）中**已有记录**，不写入、不修改任何文件。

**首选做法：把主机密钥录入 known_hosts**，既消除每次连接的告警，又能真正防范中间人攻击。核对指纹无误后执行 `ssh-keyscan 192.0.2.10 >> ~/.ssh/known_hosts`；也可改用固定指纹 `--ssh fingerprint:SHA256:<base64>` 强制比对。

行为说明：

- 无记录的主机照常连接，但在 stderr 输出一行告警：`{"warning":"主机密钥未记录在 known_hosts",...}`。
- 记录存在但公钥类型不同，同样照常连接并告警。
- 指纹不一致会拒绝连接。
- `--ssh insecure` / `--insecure` / `SSH_INSECURE=1` 显式跳过校验。

若暂时不想维护 known_hosts，可用静默开关抑制上述两类提示类告警，减少噪音与不必要的 token 消耗：`--ssh quiet`、`--quiet`（顶层标志）或 `SSH_HOSTKEY_QUIET=1`；优先级 `--quiet` > `--ssh quiet` > 环境变量，默认关闭。quiet 只抑制提示类告警，**不影响指纹校验失败**（仍会拒绝连接），成功输出中的 `hostKey` 字段照常保留；抑制会降低主机密钥变化的可见性，生产环境仍推荐写入 known_hosts。

连接成功后输出带 `hostKey` 字段 `{ algorithm, fingerprint, trust }`，`trust` 取值为 `pinned`（指纹一致）、`known`（known_hosts 同类型记录一致）、`other-type`（仅有其他类型记录）、`unknown`（无记录）、`insecure`（跳过校验）。

## 常用选项

| 选项 | 适用命令 | 说明 |
|------|----------|------|
| `--insecure` | 连接类 | 等同 `--ssh insecure` |
| `--try-keyboard-interactive` / `--trykeyboardinteractive` | 连接类 | 开启 keyboard-interactive 应答 |
| `--quiet` | 连接类 | 抑制主机密钥提示类告警（等同 `--ssh quiet`，建议改用 known_hosts 录入） |
| `--cwd <目录>` | exec / shell | 执行前切换远程目录，cd 失败则后续命令不执行 |
| `--pty` | exec / shell | 分配伪终端 |
| `--timeout <毫秒>` | exec / shell | 单条命令执行超时 |
| `--stdin` | exec | 转发本地 stdin（需重定向或管道） |
| `--max-buffer <字节数>` | exec / shell | 单路输出上限，默认 10485760 |
| `--concurrency <n>` | sftp put / get | 传输并发数，1-64，默认 4 |
| `--dotenv-file <路径>` | 全部 | 指定 .env 文件 |
| `--no-dotenv` | 全部 | 不加载 .env（优先于 --dotenv-file） |
| `--keep-going` | shell | 失败后继续执行剩余命令 |
| `--local` / `--remote-host` / `--remote-port` / `--run` | tunnel | 本地端口、目标主机、目标端口、就绪后执行的本地命令 |
| `--type` / `--out` / `--bits` / `--passphrase` / `--comment` / `--cipher` / `--force` | keygen | 密钥类型、输出路径、RSA 位数、口令、注释、加密算法、覆盖；ecdsa 默认 256，--bits 可取 256、384、521 |
| `-h, --help` / `-v, --version` | 全部 | 显示帮助 / 显示版本 |

布尔选项可放在位置参数前后任意位置，所有选项支持 `--key=value` 写法。

## 输出与退出码

- 成功：JSON 到 stdout；失败：`{"error": "...", "message": "...", "hint": "..."}` 到 stderr
- `exec` 输出含 `command`、`host`、`stdout`、`stderr`、`code`、`signal`、`truncated`、`hostKey`
- `shell` 输出含 `host`、`total`（声明条数）、`executed`（实际执行条数）、`aborted`（遇错提前中止时为 `true`）、`results[]`、`hostKey`；`sftp put` 另含 `skipped[]`
- 退出码：远程命令非零时沿用该退出码；参数错误为 2；连接/认证等失败为 1；隧道连接断开为 1

```bash
node skill.js exec "test -f /etc/nginx/nginx.conf" --ssh ... && echo "文件存在"
```

## 传输退路

远端没有 SFTP 子系统、或 `sftp` 传输失败时，改用 `exec --stdin` 流式上传：

```bash
node skill.js exec 'cat > /path/file' --stdin --ssh host:192.0.2.10,user:xxx,password:xxx < ./local.bin
```

不要把文件 base64 拼进命令行，也不要用字符串参数传递文件内容。

## 常见场景

### 部署应用

```bash
node skill.js shell \
  "cd /app && git pull" \
  "npm install --production" \
  "pm2 reload app" \
  --ssh host:192.0.2.10,user:xxx,key:~/.ssh/deploy
```

### 通过跳板机连内网数据库

```bash
# 终端 1：建立隧道
node skill.js tunnel --local 13306 --remote-host 192.0.2.10 --remote-port 3306 \
  --ssh host:192.0.2.10,user:xxx,password:xxx

# 终端 2：连接
mysql -h 127.0.0.1 -P 13306 -u xxx -p
```

### 隧道随命令自动关闭

```bash
node skill.js tunnel --local 13306 --remote-host 192.0.2.10 --remote-port 3306 \
  --run "mysql -h 127.0.0.1 -P 13306 -u xxx -p -e 'show databases'" \
  --ssh host:192.0.2.10,user:xxx,password:xxx
```

`--run` 的子进程共享 stdout，会与隧道 JSON 混流；需要解析 JSON 时不要加 `--run`。

## 从源码构建

```bash
pnpm install
pnpm run build     # run.js -> skill.js
node skill.js --help
```

打包时 `ssh2` 的原生模块必须标记为 external，`build.js` 已配置好。产物约 781 KB，运行时自动回退到纯 JS 实现，功能不受影响。

## 已知限制

- 不支持交互式 shell 会话（请用系统 `ssh`）
- 不支持 X11 转发
- `sftp rm` 只删除文件，不递归删除目录
- 隧道仅支持本地转发，不支持远程转发

## 许可

MIT
