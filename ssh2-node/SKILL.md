---
name: ssh2-node
version: 1.0.0
display_name: SSH 客户端
display_name_en: SSH Client
description: 当用户要求"SSH 连接远程主机"、"远程执行命令"、"上传下载文件到服务器"、"SFTP 传输"、"建立 SSH 隧道"、"端口转发"、"跳板机访问内网数据库"、"生成 SSH 密钥"时使用此 skill。基于 ssh2 实现，零依赖打包（node skill.js 直接可用，无需 npm install）。
description_zh: 零依赖 SSH/SFTP 客户端，支持远程执行命令、多命令会话、文件上传下载、目录管理、本地端口转发与密钥生成，主机密钥可通过指纹或 known_hosts 校验。
description_en: Zero-dependency SSH/SFTP client supporting remote command execution, multi-command sessions, recursive upload/download, directory management, local port forwarding, and key generation.
skill_version: 270102.113803
---

# SSH 客户端工具（ssh2-node）

基于 `ssh2` 的 SSH/SFTP/隧道客户端，**已打包为单文件，无需 npm install**。

## 快速开始

```bash
# 执行单条远程命令
node skill.js exec "uname -a" --ssh host:192.0.2.10,user:xxx,password:xxx

# 上传目录（递归）
node skill.js sftp put ./dist /var/www/html --ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519

# 建立隧道（跳板机访问内网 MySQL）
node skill.js tunnel --local 13306 --remote-host 192.0.2.10 --remote-port 3306 --ssh host:192.0.2.10,user:xxx,password:xxx
```

## 命令总表

| 命令 | 别名 | 用途 | 关键参数 |
|------|------|------|----------|
| `exec <命令>` | `run` | 执行单条远程命令 | `--cwd` `--pty` `--timeout` `--stdin` `--max-buffer` |
| `shell <cmd1> [cmd2]` | `script` | 同一连接执行多条命令 | `--keep-going` `--cwd` `--pty` `--timeout` `--max-buffer` |
| `sftp put <本地> <远程>` | `file` | 上传文件或目录（递归） | `--concurrency` |
| `sftp get <远程> <本地>` | `file` | 下载文件或目录（递归） | `--concurrency` |
| `sftp ls <目录>` | `file` | 列出目录 | 无 |
| `sftp mkdir <目录>` | `file` | 递归创建远程目录 | 无 |
| `sftp rm <路径>` | `file` | 删除远程文件 | 无 |
| `sftp stat <路径>` | `file` | 查看远程文件属性 | 无 |
| `tunnel` | `forward` | 端口转发 | `--local` `--remote-host` `--remote-port` `--run` |
| `keygen` | 无 | 生成本地密钥对 | `--type` `--out` `--bits` `--passphrase` `--comment` `--cipher` `--force` |

命令别名与原命令完全等价：`exec`=`run`、`shell`=`script`、`sftp`=`file`、`tunnel`=`forward`。

## SSH 连接参数（`--ssh`，所有命令通用）

格式为逗号分隔的 `key:value`，键名大小写不敏感：

| 字段 | 说明 | 必需 |
|------|------|------|
| `host` | 主机地址 | 是 |
| `user` / `username` | 用户名 | 是 |
| `port` | SSH 端口，1-65535（默认 22） | 否 |
| `password` | 密码认证（可含逗号） | 二选一 |
| `key` / `privatekey` | 私钥文件路径，支持 `~` 与 `~/` 展开 | 二选一 |
| `passphrase` | 私钥口令（加密私钥必需） | 否 |
| `timeout` | 连接超时毫秒，大于 0（默认 20000） | 否 |
| `keepalive` | 心跳间隔毫秒，大于等于 0，0 表示关闭（默认 10000） | 否 |
| `fingerprint` | 强制校验主机密钥指纹，格式 `SHA256:<base64>` | 否 |
| `trykeyboardinteractive` | 启用 keyboard-interactive 认证（可裸写或 `:1` / `:true`） | 否 |
| `insecure` | 跳过主机密钥校验（可裸写或 `:1` / `:true`） | 否 |
| `quiet` | 抑制主机密钥提示类告警（可裸写或 `:1` / `:true`；建议改用 known_hosts 录入） | 否 |

逗号切分规则：仅当逗号后（跳过前导空白）紧随已知键名加 `:`，或剩余文本恰为裸写 `insecure` / `trykeyboardinteractive` / `quiet` 时，该逗号才是字段分隔符；否则它属于前一个值——因此密码可以包含逗号，但形如「逗号 host:x」的片段会被切分。私钥路径支持 `~`、`~/` 展开，不支持 `~用户名` 形式。

```bash
# 密码认证
--ssh host:192.0.2.10,user:xxx,password:xxx

# 私钥认证
--ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519

# 加密私钥（必须带 passphrase，否则报认证失败）
--ssh host:192.0.2.10,user:xxx,key:~/.ssh/deploy_key,passphrase:xxx

# 非标准端口
--ssh host:192.0.2.10,port:2222,user:xxx,password:xxx

# 强制校验主机密钥指纹
--ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519,fingerprint:SHA256:xxxxx
```

默认读取入口同目录的 `.env`（打包后即 `skill.js` 所在目录），`--dotenv-file <路径>` 可指定其他文件；连接参数也可用环境变量提供（见「环境变量」）。`--no-dotenv` 可完全禁用 `.env`，且优先于 `--dotenv-file`；`--dotenv-file` 指定的文件不存在时以退出码 2 结束。

## 主机密钥校验

默认只核对本机 `~/.ssh/known_hosts`（可用 `SSH_KNOWN_HOSTS` 指定路径，支持 `~` 展开）的**已有记录**，不会写入或修改任何文件。

**首选做法：把主机密钥录入 known_hosts**，既消除每次连接的告警，又能真正防范中间人攻击。核对指纹无误后执行：

```bash
ssh-keyscan 192.0.2.10 >> ~/.ssh/known_hosts
```

也可以改用固定指纹，每次连接强制比对：

```bash
--ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519,fingerprint:SHA256:xxxxx
```

行为说明：

- 无记录的主机照常连接，但在 stderr 输出一行告警：`{"warning":"主机密钥未记录在 known_hosts","host":"...","algorithm":"...","fingerprint":"..."}`。
- 主机在 known_hosts 有记录、但没有本次协商的公钥类型时同样照常连接，并输出相同告警。
- 指纹不一致会拒绝连接，报 `主机密钥校验失败: ...`。
- `--ssh insecure` / `--insecure` / `SSH_INSECURE=1` 显式跳过校验，并在 stderr 输出 `{"warning":"已跳过主机密钥校验（--insecure）",...}`。
- `fingerprint` 与 `insecure` 同时给出时以 `fingerprint` 为准。

### 抑制告警（quiet）

主机密钥告警只是提示，但会污染输出、消耗不必要的 LLM token。若暂时不想维护 known_hosts，可用静默开关抑制上述两类提示类告警（`主机密钥未记录在 known_hosts` 与 `已跳过主机密钥校验（--insecure）`）：

```bash
node skill.js exec "uname -a" --quiet --ssh host:192.0.2.10,user:xxx,password:xxx
node skill.js exec "uname -a" --ssh host:192.0.2.10,user:xxx,password:xxx,quiet
SSH_HOSTKEY_QUIET=1 node skill.js exec "uname -a" --ssh host:192.0.2.10,user:xxx,password:xxx
```

- 优先级：`--quiet` > `--ssh quiet` > 环境变量 `SSH_HOSTKEY_QUIET=1`；默认关闭。
- quiet 只抑制提示类告警，**不影响指纹校验失败**（仍会拒绝连接），成功输出中的 `hostKey` 字段也照常保留。
- 抑制会降低主机密钥变化的可见性，生产环境仍推荐把主机密钥写入 known_hosts。

连接成功后每条输出都带 `hostKey` 字段：`{ algorithm, fingerprint, trust }`，`trust` 取值：

| trust | 含义 |
|-------|------|
| `pinned` | 与 `--ssh fingerprint` 指定指纹一致 |
| `known` | 与 known_hosts 中同类型记录一致 |
| `other-type` | known_hosts 有该主机记录但没有同类型记录（照常连接并告警） |
| `unknown` | known_hosts 无记录（照常连接并告警） |
| `insecure` | 显式跳过校验 |

## 输出格式

**成功输出 JSON 到 stdout，错误输出 JSON 到 stderr**，便于程序与 LLM 解析。

```bash
# exec 输出（shell 的每条结果同样含 code / signal / truncated）
{
  "command": "uname -a",
  "host": "192.0.2.10",
  "stdout": "Linux host 5.15.0\n",
  "stderr": "",
  "code": 0,
  "signal": null,
  "truncated": false,
  "hostKey": { "algorithm": "ssh-ed25519", "fingerprint": "SHA256:...", "trust": "known" }
}

# 错误输出（stderr）
{"error": "执行远程命令失败", "message": "All configured authentication methods failed", "hint": "认证失败：..."}
```

- `truncated`：任一路输出超过 `--max-buffer` 被截断时为 `true`（不中断命令）。
- `signal`：命令被信号终止时为信号名，否则 `null`。
- `hostKey`：本次连接使用的主机密钥，含义见「主机密钥校验」。
- `shell` 顶层含 `total`（声明命令总数）、`executed`（实际执行条数）、`aborted`（遇错提前中止时为 `true`，中止命令即 `results` 末项）、`results` 与 `hostKey`。
- `sftp put` 另含 `skipped` 数组，`sftp` 全部子命令输出 `hostKey`、`tunnel` 输出同样带 `hostKey`。

**退出码**：远程命令返回非零时沿用该退出码（`0` 成功）；参数错误为 `2`；连接/认证等失败为 `1`；隧道连接断开为 `1`。

## 通用选项

| 选项 | 适用命令 | 说明 |
|------|----------|------|
| `--ssh <参数>` | 全部（keygen 除外） | 连接参数，见上 |
| `--insecure` | 全部（keygen 除外） | 等同 `--ssh insecure`，跳过主机密钥校验 |
| `--try-keyboard-interactive` | 全部（keygen 除外） | 开启 keyboard-interactive 应答 |
| `--trykeyboardinteractive` | 全部（keygen 除外） | 同上（无连字符写法） |
| `--quiet` | 全部（keygen 除外） | 抑制主机密钥提示类告警（等同 `--ssh quiet`，建议改用 known_hosts 录入） |
| `--cwd <目录>` | exec / shell | 执行前切换到该远程目录；cd 失败则后续命令不执行 |
| `--pty` | exec / shell | 分配伪终端（screen/tmux/sudo 等需要） |
| `--timeout <毫秒>` | exec / shell | 单条命令执行超时 |
| `--stdin` | exec | 把本地 stdin 转发给远端命令（需重定向或管道） |
| `--max-buffer <字节数>` | exec / shell | 单路输出上限，默认 10485760 |
| `--concurrency <n>` | sftp put / get | 传输并发数，1-64，默认 4 |
| `--dotenv-file <路径>` | 全部 | 指定 .env 文件，替代默认位置 |
| `--no-dotenv` | 全部 | 不加载 .env（优先于 --dotenv-file） |
| `--keep-going` | shell | 某条命令失败后继续执行剩余命令 |
| `--local <端口>` | tunnel | 本地监听端口 |
| `--remote-host <主机>` | tunnel | 目标主机（从 SSH 服务器视角） |
| `--remote-port <端口>` | tunnel | 目标端口 |
| `--run <命令>` | tunnel | 隧道就绪后执行本地命令，结束后关闭隧道 |
| `--type <类型>` | keygen | ed25519 / ecdsa / rsa（默认 ed25519） |
| `--out <路径>` | keygen | 私钥输出路径（默认 ~/.ssh/id_<type>） |
| `--bits <位数>` | keygen | RSA 位数，不小于 2048（默认 4096）；ecdsa 默认 256，--bits 可取 256、384、521 |
| `--passphrase <口令>` | keygen | 为私钥设置口令 |
| `--comment <注释>` | keygen | 公钥注释 |
| `--cipher <算法>` | keygen | 私钥加密算法（默认 aes256-cbc，仅配合 --passphrase） |
| `--force` | keygen | 覆盖已存在密钥，必须同时显式指定 `--out` |
| `-h, --help` | 全部 | 显示帮助 |
| `-v, --version` | 全部 | 显示版本 |

布尔选项（如 `--pty`、`--stdin`、`--insecure`）可放在位置参数前后任意位置，不吞掉后面的命令；所有选项都支持 `--key=value` 写法（值保留后续的 `=`）。

## 环境变量

作为 `--ssh` 的默认值，优先级：CLI > 已有环境变量 > `.env` > 默认值。

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `SSH_HOST` | 主机地址 | 无 |
| `SSH_USER` | 用户名 | 无 |
| `SSH_USERNAME` | 用户名（`SSH_USER` 的别名） | 无 |
| `SSH_PORT` | SSH 端口 | `22` |
| `SSH_PASSWORD` | 密码 | 无 |
| `SSH_KEY` | 私钥路径 | 无 |
| `SSH_PASSPHRASE` | 私钥口令 | 无 |
| `SSH_TIMEOUT` | 连接超时毫秒 | `20000` |
| `SSH_KEEPALIVE` | 心跳间隔毫秒（0 关闭） | `10000` |
| `SSH_FINGERPRINT` | 期望的主机密钥指纹 `SHA256:<base64>` | 无 |
| `SSH_INSECURE` | 设为 `1` 跳过主机密钥校验 | 关闭 |
| `SSH_TRY_KEYBOARD` | 设为 `1` 开启 keyboard-interactive 应答 | 关闭 |
| `SSH_KNOWN_HOSTS` | known_hosts 路径 | `~/.ssh/known_hosts` |
| `SSH_HOSTKEY_QUIET` | 设为 `1` 抑制主机密钥提示类告警（减少噪音与 token 消耗） | 关闭 |

`.env` 默认读取入口同目录（打包后即 `skill.js` 所在目录），`--dotenv-file <路径>` 可指定其他文件；已存在的环境变量不会被覆盖。模板见同目录 `.env.example`。`--no-dotenv` 可完全禁用 `.env`，且优先于 `--dotenv-file`；`--dotenv-file` 指定的文件不存在时以退出码 2 结束。

## 典型用法

### 1. 在指定工作目录执行

```bash
node skill.js exec "ls -la" --cwd /var/log --ssh host:192.0.2.10,user:xxx,password:xxx
```

`--cwd` 失败（目录不存在）时后续命令不会执行。

### 2. 需要伪终端的命令（sudo / screen / tmux）

```bash
node skill.js exec "sudo systemctl restart nginx" --pty --ssh host:192.0.2.10,user:xxx,password:xxx
```

不加 `--pty` 时，`sudo` 可能因无 TTY 而拒绝或卡住。

### 3. 部署流程（多条命令，遇错即停）

```bash
node skill.js shell \
  "cd /app && git pull origin main" \
  "npm install --production" \
  "pm2 reload app --update-env" \
  --ssh host:192.0.2.10,user:xxx,key:~/.ssh/deploy
```

默认遇错即停；加 `--keep-going` 则继续执行剩余命令。

### 4. 上传构建产物

```bash
node skill.js sftp put ./dist /var/www/html --ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519
```

目标是目录时会递归上传，目录不存在会自动创建；单文件上传会自动创建父目录。目标为已存在目录或以 `/` 结尾时，文件放入该目录下。`sftp get` 的本地目标同理。

### 5. 用 exec --stdin 流式写入远端文件

`--stdin` 把本地标准输入转发给远端命令，适合写入不需要 SFTP 的内容：

```bash
node skill.js exec 'cat > /path/to/remote.bin' --stdin --ssh host:192.0.2.10,user:xxx,password:xxx < ./local.bin
```

`--stdin` 必须配合重定向或管道；本地标准输入是交互式终端时会报参数错误。`--max-buffer <字节数>` 控制单路输出上限（默认 10485760），超过后丢弃后续数据并置 `truncated: true`。

### 6. 通过跳板机访问内网服务

```bash
# 前台运行，Ctrl+C 退出
node skill.js tunnel --local 13306 --remote-host 192.0.2.10 --remote-port 3306 \
  --ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519

# 另开终端即可连接
mysql -h 127.0.0.1 -P 13306 -u xxx -p
```

配合 `--run` 可让隧道随本地命令生命周期自动关闭：

```bash
node skill.js tunnel --local 13306 --remote-host 192.0.2.10 --remote-port 3306 \
  --run "mysql -h 127.0.0.1 -P 13306 -u xxx -p -e 'show databases'" \
  --ssh host:192.0.2.10,user:xxx,password:xxx
```

### 7. 生成密钥并部署公钥（不依赖本地 stdin）

```bash
# 生成密钥对
node skill.js keygen --type ed25519 --out ~/.ssh/deploy_key --comment "deploy"

# 上传公钥到远端，再追加进 authorized_keys（上传与追加都不依赖本地 stdin）
node skill.js sftp put ~/.ssh/deploy_key.pub /tmp/deploy_key.pub --ssh host:192.0.2.10,user:xxx,password:xxx
node skill.js exec "cat /tmp/deploy_key.pub >> ~/.ssh/authorized_keys && rm /tmp/deploy_key.pub" --ssh host:192.0.2.10,user:xxx,password:xxx
```

## 传输退路：SFTP 不可用时

远端没有 SFTP 子系统、或 `sftp` 传输失败时，改用 `exec --stdin` 流式上传：

```bash
node skill.js exec 'cat > /path/to/remote.bin' --stdin --ssh host:192.0.2.10,user:xxx,password:xxx < ./local.bin
```

不要把文件 base64 编码后拼进命令行，也不要用字符串参数传递文件内容——大文件会超出命令长度上限且浪费内存。

## sftp 说明

- `put` / `get` 支持 `--concurrency <n>`（1-64，默认 4）。
- 递归上传会跳过软链环（`reason: "symlink-loop"`）与非常规文件（FIFO / socket / 设备，`reason: "special-file"`），记入输出的 `skipped: [{ path, reason }]`。
- 上传保持本地文件权限（Windows 下固定 0644）。
- 递归下载遇到远端返回含 `/`、`\` 或 NUL 的文件名会整体中止，避免路径穿越。

## keygen 规则

- `--force` 覆盖已有密钥时必须同时显式给出 `--out`，否则拒绝执行，避免误覆写默认私钥。
- 未加 `--force` 时，私钥或 `.pub` 任一个已存在即拒绝（不覆盖）。
- RSA 位数必须为不小于 2048 的整数（默认 4096）。
- ECDSA 位数只允许 256、384、521（默认 256）；RSA 与 ECDSA 位数非法时均以退出码 2 拒绝。

## tunnel 说明

- 连接断开时以退出码 1 结束，并向 stderr 输出 `{"error":"SSH 隧道连接断开","message":"..."}`。
- `--run` 让隧道随本地命令生命周期自动关闭；但子进程共享 stdout，会与隧道 JSON 混流，需要解析 JSON 时不要加 `--run`。

## FAQ

**Q: 报 `All configured authentication methods failed`？**
按顺序排查：1) 用户名/密码是否正确；2) 私钥是否加密——加密私钥必须传 `passphrase`；3) 部分服务器只允许 keyboard-interactive，加 `--ssh trykeyboardinteractive`、`--try-keyboard-interactive`，或设 `SSH_TRY_KEYBOARD=1`。

**Q: 连接时 stderr 出现「主机密钥未记录在 known_hosts」告警？**
这是正常提示：本工具只核对已有记录、不写文件。首选把主机密钥录入 known_hosts（`ssh-keyscan 192.0.2.10 >> ~/.ssh/known_hosts`）或固定指纹 `--ssh fingerprint:SHA256:<base64>`，既消除告警又能防范中间人攻击；若只是不想被告警污染输出、消耗 token，可加 `--ssh quiet` / `--quiet` 或设 `SSH_HOSTKEY_QUIET=1` 抑制（会降低可见性）。指纹不一致会直接拒绝连接。

**Q: `sudo` 命令卡住或报 "no tty present"？**
加 `--pty`。

**Q: 上传时报 `No such file`？**
先 `node skill.js sftp ls <目录>` 确认远程路径存在；`sftp put` 会自动创建目标目录，但如果目标路径被当成文件（已有同名文件）会失败。

**Q: 上传/下载时输出里 `skipped` 有内容？**
递归上传跳过了软链环（`symlink-loop`）或非常规文件（`special-file`），属预期行为，不影响其余文件。

**Q: 报「远端 SFTP 子系统不可用」或 sftp 传输失败？**
改用 `exec --stdin` 流式上传：`node skill.js exec 'cat > /path/file' --stdin --ssh ... < 本地文件`；不要把文件 base64 拼进命令行。

**Q: 输出被截断（`truncated: true`）？**
单路输出超过 `--max-buffer`（默认 10485760 字节）被截断且未中断命令；需要完整输出时调大 `--max-buffer`。

**Q: `--stdin` 报「需要重定向输入」？**
`--stdin` 只能配合 `< 本地文件` 或管道使用；本地标准输入是交互式终端时会报参数错误。

**Q: Windows 上传路径报 `ENOENT: C:\tmp\...` 或 `sftp ls /tmp` 报 `No such file`？**
Git Bash 会在 node 启动前改写 `/` 开头的路径。本地路径请用 `./` 相对路径或完整 Windows 路径；远端路径本工具会按 MSYS 默认映射自动还原，非标准挂载可加 `MSYS_NO_PATHCONV=1` 后重试。

**Q: 隧道建好后连不上目标，或隧道中途断开？**
`--remote-host` 是**从 SSH 服务器视角**解析的地址：目标是服务器本机服务用 `--remote-host 127.0.0.1`，是内网其他机器填其内网地址；并确认服务器允许 TCP 转发（`AllowTcpForwarding`）。连接断开时进程以退出码 1 结束。

**Q: `exec` 和 `shell` 有什么区别？**
`exec` 执行单条命令；`shell` 在**同一次连接**内按顺序执行多条命令，省去反复建连的开销，并支持 `--keep-going`。

**Q: 需要交互式 Shell 或 X11 转发怎么办？**
本工具未实现交互式 shell（`invoke_shell`）和 X11 转发。交互式场景请直接用系统 `ssh`；如需用 `ssh2` 实现，可参考 `ssh2` 的 `shell()` 与 `x11()` API。

## 开发

```bash
pnpm install && pnpm run build   # run.js -> skill.js
node skill.js --help             # 验证
```

### 打包注意事项

`ssh2` 内含原生模块，`build.js` 中已配置以下 external（**缺一不可**，否则报 `No loader is configured for ".node" files`）：

```js
external: [
  "cpu-features",
  "./crypto/build/Release/sshcrypto.node",
  "./build/Release/sshcrypto.node",
  "../crypto/build/Release/sshcrypto.node",
  "../../crypto/build/Release/sshcrypto.node",
]
```

外部化后运行时 require 会失败，这是**预期行为**：`ssh2` 会自动回退到纯 JS 实现，功能不受影响（连接、exec、SFTP、密钥生成均已验证）。产物约 781 KB，零依赖可运行。
