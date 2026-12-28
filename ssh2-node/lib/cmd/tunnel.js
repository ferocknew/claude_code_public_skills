/**
 * tunnel 子命令：远程端口转发（SSH 隧道）
 *
 * 把远程主机可达的目标端口，映射到本地端口。
 * 典型用途：通过跳板机访问内网数据库/内部服务。
 *
 * 用法:
 *   node skill.js tunnel --ssh <连接参数> --local 13306 --remote-host 192.0.2.10 --remote-port 3306
 *   node skill.js tunnel --ssh <连接参数> --local 13306 --remote-host 192.0.2.10 --remote-port 3306 --run "cmd"
 *
 * 默认行为：建立隧道后持续运行（Ctrl+C 退出）。
 * 指定 --run 时：隧道就绪后执行本地命令，命令结束即关闭隧道。
 */

const net = require("net");
const { spawn } = require("child_process");
const { connect } = require("../ssh");
const { resolveSshConfig, validateSshConfig } = require("../env");
const { handleError, buildForwardHint } = require("../errors");

/**
 * 解析端口参数：未传返回 { value: undefined }，必须是 1-65535 的纯数字整数
 * @param {*} raw - 原始选项值
 * @param {string} [label] - 错误文案中的选项名
 * @returns {{value?: number, error?: string}}
 */
function parsePort(raw, label = "--local") {
  if (raw === undefined) return { value: undefined };
  const s = String(raw);
  if (!/^[0-9]+$/.test(s)) {
    return { error: `${label} 无效: ${raw}（应为 1-65535 的整数）` };
  }
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    return { error: `${label} 无效: ${raw}（应为 1-65535 的整数）` };
  }
  return { value: n };
}

/**
 * @param {string[]} args - 未使用
 * @param {Object} options
 */
async function cmdTunnel(args, options) {
  const config = resolveSshConfig(options);
  const invalid = validateSshConfig(config);
  if (invalid) {
    handleError(new Error(invalid), "SSH 配置不完整", 2);
    return;
  }

  const localParsed = parsePort(options.local, "--local");
  if (localParsed.error) {
    handleError(new Error(localParsed.error), "tunnel 参数不完整", 2);
    return;
  }
  const localPort = localParsed.value;
  if (localPort === undefined) {
    handleError(new Error("缺少 --local（本地监听端口）"), "tunnel 参数不完整", 2);
    return;
  }

  const remoteHost = options["remote-host"] || options.remotehost;
  const rawRemotePort =
    options["remote-port"] !== undefined ? options["remote-port"] : options.remoteport;
  const remoteParsed = parsePort(rawRemotePort, "--remote-port");
  if (remoteParsed.error) {
    handleError(new Error(remoteParsed.error), "tunnel 参数不完整", 2);
    return;
  }
  const remotePort = remoteParsed.value;

  if (!remoteHost || remotePort === undefined) {
    handleError(
      new Error("缺少 --remote-host / --remote-port（目标主机与端口）"),
      "tunnel 参数不完整",
      2
    );
    return;
  }

  let conn;
  try {
    conn = await connect(config);
  } catch (e) {
    handleError(e, "建立 SSH 连接失败");
    return;
  }

  let closing = false; // 主动关闭时忽略 conn 的 error / close
  let disconnected = false;
  let child = null;

  // 本地监听 + forwardOut：只依赖服务器允许直连目标地址，通用性最好
  const server = net.createServer((socket) => {
    conn.forwardOut(
      socket.remoteAddress || "127.0.0.1",
      socket.remotePort || 0,
      remoteHost,
      remotePort,
      (err, stream) => {
        if (err) {
          const message = err instanceof Error ? err.message : String(err);
          const payload = { error: "端口转发失败", message };
          if (err && typeof err.reason === "number") payload.reason = err.reason;
          const hint = buildForwardHint(err);
          if (hint) payload.hint = hint;
          process.stderr.write(JSON.stringify(payload) + "\n");
          socket.destroy();
          return;
        }
        socket.pipe(stream).pipe(socket);
        socket.on("error", () => stream.close());
        stream.on("error", () => socket.destroy());
      }
    );
  });

  let serverClosed = false;
  const closeServer = () => {
    if (serverClosed) return;
    serverClosed = true;
    try {
      server.close();
    } catch (_) {
      // server 尚未开始监听时忽略关闭错误
    }
  };

  // 建连后监听主连接的生命周期：非主动断开时关闭本地监听、结束 --run 子进程并以 1 退出
  const onDisconnect = (message) => {
    if (closing || disconnected) return;
    disconnected = true;
    closeServer();
    if (child) child.kill();
    process.stderr.write(
      JSON.stringify({ error: "SSH 隧道连接断开", message }) + "\n",
      () => process.exit(1)
    );
  };
  conn.on("error", (err) => onDisconnect(err && err.message ? err.message : String(err)));
  conn.on("close", () => onDisconnect("连接已关闭"));

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(localPort, "127.0.0.1", resolve);
    });
  } catch (e) {
    closing = true;
    conn.end();
    handleError(e, `本地端口 ${localPort} 监听失败`);
    return;
  }
  if (disconnected) return;

  const info = {
    tunnel: `127.0.0.1:${localPort} -> ${config.host} -> ${remoteHost}:${remotePort}`,
    localPort,
    remoteHost,
    remotePort,
    sshHost: config.host,
    ready: true,
  };
  if (config.hostKey) info.hostKey = config.hostKey;

  // 指定 --run 时执行本地命令，命令退出后关闭隧道
  if (options.run) {
    console.log(JSON.stringify({ ...info, running: options.run }, null, 2));

    child = spawn(options.run, { shell: true, stdio: "inherit" });
    child.on("exit", (code) => {
      if (disconnected) return;
      closing = true;
      closeServer();
      conn.end();
      process.exit(code === null ? 0 : code);
    });
    return;
  }

  console.log(JSON.stringify(info, null, 2));

  const shutdown = () => {
    if (disconnected) return;
    closing = true;
    closeServer();
    conn.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = { cmdTunnel, parsePort };
