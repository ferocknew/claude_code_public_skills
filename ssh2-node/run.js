#!/usr/bin/env node
/**
 * SSH 客户端工具（基于 ssh2）
 *
 * 用法:
 *   node skill.js <command> [args...] [options]
 *
 * 命令（括号内为别名）:
 *   exec (run)        执行单条远程命令
 *   shell (script)    在同一连接上执行多条命令
 *   sftp (file)       文件传输与远程文件操作（put/get/ls/mkdir/rm/stat）
 *   tunnel (forward)  端口转发（本地端口 -> 远程可达目标）
 *   keygen            生成本地 SSH 密钥对
 *
 * 本工具将依赖打包为单文件，无需 npm install。
 */

// 版本号（打包时通过 __VERSION 注入）
const SKILL_VERSION = typeof __VERSION !== "undefined" ? __VERSION : "0.0.1-dev";

const fs = require("fs");
const path = require("path");
const { parseArgs } = require("./lib/parser");
const { handleError } = require("./lib/errors");
const { loadDotEnv } = require("./lib/env");
const { cmdExec, cmdShell, cmdSftp, cmdTunnel, cmdKeygen } = require("./lib/cmd");

/**
 * 显示帮助
 */
function showHelp() {
  console.log(`
SSH 客户端工具 v${SKILL_VERSION}

用法:
  node skill.js <command> [args...] [options]

命令:
  exec <command>                          执行单条远程命令
  shell <cmd1> [cmd2] ...                 同一连接执行多条命令
  sftp <put|get|ls|mkdir|rm|stat> ...     文件传输与远程文件操作
  tunnel --local <端口> --remote-host <h> --remote-port <p>
                                          建立端口转发隧道
  tunnel ... --run <命令>                 隧道就绪后运行该命令，隧道断开时一并结束；
                                          子进程输出与隧道 JSON 同在 stdout
  keygen [--type ed25519] [--out <路径>]  生成本地密钥对
         [--bits <位数>] [--passphrase <口令>] [--comment <文本>]
         [--cipher <算法>] [--force]
                                          --bits：rsa 不小于 2048（默认 4096），ecdsa 取 256/384/521（默认 256）；
                                          --cipher 加密私钥时生效（默认 aes256-cbc）；
                                          --force 覆盖已有密钥，必须同时显式给出 --out

命令别名:
  exec=run    shell=script    sftp=file    tunnel=forward

SSH 连接参数（--ssh，逗号分隔，键名大小写不敏感，所有命令通用）:
  host:<地址>                  主机地址（必需）
  user:<用户名>                用户名（必需），别名 username
  port:<端口>                  SSH 端口，1-65535（默认 22）
  password:<密码>              密码认证（可含逗号）
  key:<私钥路径>               私钥认证，支持 ~ 展开，别名 privatekey
  passphrase:<口令>            私钥口令（加密私钥必需）
  timeout:<毫秒>               连接超时，大于 0（默认 20000）
  keepalive:<毫秒>             心跳间隔，大于等于 0，0 表示关闭（默认 10000）
  fingerprint:<SHA256:...>     强制校验主机密钥指纹
  trykeyboardinteractive       启用 keyboard-interactive 认证（可写 :1 / :true）
  insecure                     跳过主机密钥校验
  quiet                        抑制主机密钥提示类告警（可写 :1 / :true；建议改用 known_hosts 录入）

通用选项:
  --ssh <连接串>               连接参数，见上
  --insecure                   等同于 --ssh insecure
  --try-keyboard-interactive   开启 keyboard-interactive 应答
  --trykeyboardinteractive     同上（无连字符写法）
  --quiet                      抑制主机密钥提示类告警（等同 --ssh quiet，建议改用 known_hosts 录入）
  --cwd <目录>                 执行前切换到该远程目录（exec/shell）
  --pty                        分配伪终端（screen/tmux/sudo 等需要）
  --timeout <毫秒>             命令执行超时
  --stdin                      把本地 stdin 转发给远端命令（exec）
  --max-buffer <字节数>        单路输出上限，默认 10485760（exec/shell）
  --concurrency <n>            传输并发数，1-64，默认 4（sftp put/get）
  --dotenv-file <路径>         指定 .env 文件，替代默认位置
  --no-dotenv                  不加载 .env（优先于 --dotenv-file）
  -h, --help                   显示帮助
  -v, --version                显示版本

环境变量（作为 --ssh 的默认值，优先级：CLI > 环境变量 > .env > 默认值）:
  SSH_HOST          主机地址
  SSH_USER          用户名
  SSH_USERNAME      用户名（SSH_USER 的别名）
  SSH_PORT          SSH 端口（默认 22）
  SSH_PASSWORD      密码
  SSH_KEY           私钥路径
  SSH_PASSPHRASE    私钥口令
  SSH_TIMEOUT       连接超时毫秒（默认 20000）
  SSH_KEEPALIVE     心跳间隔毫秒（默认 10000，0 表示关闭）
  SSH_FINGERPRINT   期望的主机密钥指纹（SHA256:<base64>）
  SSH_INSECURE      设为 1 跳过主机密钥校验
  SSH_TRY_KEYBOARD  设为 1 开启 keyboard-interactive 应答
  SSH_KNOWN_HOSTS   known_hosts 路径（默认 ~/.ssh/known_hosts）
  SSH_HOSTKEY_QUIET 设为 1 抑制主机密钥提示类告警（减少噪音与 token 消耗）

.env 文件:
  默认读取与入口同目录的 .env（打包后即 skill.js 所在目录）；
  可用 --dotenv-file <路径> 指定其他文件；已存在的环境变量不会被覆盖。
  需要完全禁用 .env 时用 --no-dotenv；--dotenv-file 指定的文件不存在会以参数错误退出。

exec 示例:
  node skill.js exec "uname -a" --ssh host:192.0.2.10,user:xxx,password:xxx
  node skill.js exec "df -h" --ssh host:example.com,user:xxx,key:~/.ssh/id_ed25519
  node skill.js exec "sudo systemctl status nginx" --pty --ssh host:192.0.2.10,user:xxx,password:xxx
  node skill.js exec "ls -la" --cwd /var/log --ssh host:192.0.2.10,user:xxx,password:xxx
  node skill.js exec "cat > /tmp/remote.bin" --stdin --ssh host:192.0.2.10,user:xxx,password:xxx < ./local.bin

shell 示例:
  node skill.js shell "cd /app && git pull" "npm install" "pm2 reload app" --ssh host:192.0.2.10,user:xxx,key:~/.ssh/deploy
  node skill.js shell "false" "echo still-runs" --keep-going --ssh host:192.0.2.10,user:xxx,password:xxx

sftp 示例:
  node skill.js sftp put ./dist /var/www/html --concurrency 8 --ssh host:192.0.2.10,user:xxx,key:~/.ssh/id_ed25519
  node skill.js sftp get /var/log/app.log ./app.log --ssh host:192.0.2.10,user:xxx,password:xxx
  node skill.js sftp ls /var/log --ssh host:192.0.2.10,user:xxx,password:xxx
  node skill.js sftp mkdir /data/backup --ssh host:192.0.2.10,user:xxx,password:xxx
  node skill.js sftp stat /etc/nginx/nginx.conf --ssh host:192.0.2.10,user:xxx,password:xxx
  # Windows Git Bash 会改写 / 开头的远端路径，本工具按 MSYS 默认映射自动还原

tunnel 示例:
  # 通过跳板机访问内网 MySQL（本地 13306 -> 192.0.2.10:3306）
  node skill.js tunnel --local 13306 --remote-host 192.0.2.10 --remote-port 3306 \\
    --ssh host:example.com,user:xxx,key:~/.ssh/id_ed25519

keygen 示例:
  node skill.js keygen --type ed25519 --out ~/.ssh/deploy_key --comment "deploy"
  node skill.js keygen --type rsa --bits 4096 --passphrase xxx

输出:
  所有命令输出 JSON 到 stdout，错误输出 JSON 到 stderr，便于程序与 LLM 解析。
`);
}

/**
 * 显示版本
 */
function showVersion() {
  console.log(`SSH 客户端工具 v${SKILL_VERSION}`);
  console.log("基于 ssh2（零依赖打包）");
}

/**
 * 主函数
 */
function main() {
  const { positional, options } = parseArgs(process.argv.slice(2));

  // 版本与帮助优先处理：查询类命令不应有副作用，也不应被 --dotenv-file 校验拦截
  if (options.v || options.version) {
    showVersion();
    return;
  }

  if (positional.length === 0 || options.h || options.help) {
    showHelp();
    return;
  }

  // 加载 .env：--no-dotenv 时完全跳过（并忽略 --dotenv-file）；
  // 默认与入口同目录，--dotenv-file 可指定其他文件（已存在的环境变量不覆盖）
  if (!options["no-dotenv"]) {
    // 显式指定 --dotenv-file 时先校验：裸写/空值或文件不存在均为参数错误（退出码 2）
    const dotenvFile = options["dotenv-file"];
    if (dotenvFile !== undefined) {
      if (typeof dotenvFile !== "string" || !dotenvFile.trim()) {
        handleError(new Error("--dotenv-file 需要指定文件路径"), "参数错误", 2);
        return;
      }
      const resolvedDotenv = path.resolve(dotenvFile.trim());
      if (!fs.existsSync(resolvedDotenv)) {
        handleError(new Error(`--dotenv-file 指定的文件不存在: ${resolvedDotenv}`), "参数错误", 2);
        return;
      }
    }

    loadDotEnv({
      baseDir: __dirname,
      file: typeof dotenvFile === "string" ? dotenvFile : undefined,
    });
  }

  const command = positional[0].toLowerCase();
  const args = positional.slice(1);

  const wrap = (fn) => {
    Promise.resolve()
      .then(() => fn(args, options))
      .catch((e) => handleError(e, `${command} 执行失败`));
  };

  switch (command) {
    case "exec":
    case "run":
      wrap(cmdExec);
      break;

    case "shell":
    case "script":
      wrap(cmdShell);
      break;

    case "sftp":
    case "file":
      wrap(cmdSftp);
      break;

    case "tunnel":
    case "forward":
      wrap(cmdTunnel);
      break;

    case "keygen":
      wrap(cmdKeygen);
      break;

    default:
      handleError(new Error(`未知命令: ${command}`), "使用 --help 查看可用命令", 2);
      return;
  }
}

// 顶层兜底：同步异常也走统一的 JSON 错误输出，不抛出裸堆栈
try {
  main();
} catch (e) {
  handleError(e, "程序错误");
}
