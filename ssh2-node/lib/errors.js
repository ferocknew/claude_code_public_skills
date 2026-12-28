/**
 * 错误处理
 *
 * 统一以 JSON 输出到 stderr，便于 LLM 解析。
 */

/**
 * 输出错误并退出
 * @param {Error|string} error - 错误对象或消息
 * @param {string} context - 错误上下文
 * @param {number} code - 退出码
 */
function handleError(error, context = "", code = 1) {
  const message = error instanceof Error ? error.message : String(error);
  const payload = { error: context || "操作失败", message };

  // 针对常见 SSH 错误给出可执行提示
  const hint = buildHint(message);
  if (hint) payload.hint = hint;

  process.stderr.write(JSON.stringify(payload) + "\n", () => process.exit(code));
}

/**
 * 根据错误消息生成排查提示
 * @param {string} message
 * @returns {string|null}
 */
function buildHint(message) {
  if (/主机密钥校验失败/.test(message)) {
    return "主机身份校验未通过：确认服务器是否重装或更换了密钥；核对无误后更新 ~/.ssh/known_hosts，或用 --ssh fingerprint:<SHA256:...> 指定期望指纹";
  }
  if (/远端 SFTP 子系统不可用/.test(message)) {
    return "远端没有 SFTP 子系统：改用 exec --stdin 流式上传，例如 node skill.js exec 'cat > /path/file' --stdin --ssh ... < 本地文件；不要用 base64 拼进命令行";
  }
  if (/All configured authentication methods failed/i.test(message)) {
    return "认证失败：确认用户名/密码正确；使用加密私钥时需同时提供 passphrase；服务器若只允许 keyboard-interactive，请加 --try-keyboard-interactive";
  }
  if (/Cannot parse privateKey/i.test(message) || /bad private key/i.test(message)) {
    return "私钥解析失败：确认私钥格式为 OpenSSH/PEM，且未被加密或已提供正确 passphrase";
  }
  if (/ECONNREFUSED/i.test(message)) {
    return "连接被拒绝：确认目标主机 SSH 服务已启动，端口是否正确（默认 22）";
  }
  if (/ETIMEDOUT|Timed out while waiting/i.test(message)) {
    return "连接超时：确认网络可达、防火墙放行；可加大 --ssh timeout:<毫秒>（或环境变量 SSH_TIMEOUT）";
  }
  if (/ENOTFOUND|getaddrinfo/i.test(message)) {
    return "主机名无法解析：确认 --ssh host:<地址>（或环境变量 SSH_HOST）拼写正确，或 DNS 与网络可用";
  }
  if (/ENOENT/i.test(message)) {
    return "本地文件不存在：确认路径拼写正确";
  }
  if (/No such file/i.test(message)) {
    return "远程路径不存在：先用 ls 子命令确认远程目录结构";
  }
  if (/Permission denied/i.test(message)) {
    return "权限不足：确认目标路径对当前用户可读写";
  }
  if (/EADDRINUSE/.test(message)) {
    return "本地端口已被占用：换一个 --local 端口，或先查出占用进程（macOS 与 Linux 可用 lsof -i :<端口>）";
  }
  return null;
}

/**
 * 根据 forwardOut（direct-tcpip）失败原因生成排查提示
 * @param {Error|Object} err
 * @returns {string|null}
 */
function buildForwardHint(err) {
  const reason = err && typeof err === "object" ? err.reason : undefined;
  const message = err instanceof Error ? err.message : String(err || "");
  if (reason === 1 || /administratively prohibited|forbidden by server settings/i.test(message)) {
    return "服务端拒绝端口转发：请确认 sshd 允许 TCP 转发（sshd -T | grep -i allowtcpforwarding）";
  }
  if (reason === 2 || /connect failed|connection refused/i.test(message)) {
    return "远端无法连接到目标地址或端口：请确认 --remote-host 与 --remote-port（从 SSH 服务器视角）可达且服务已启动";
  }
  if (reason === 4) {
    return "服务端通道资源不足：请稍后重试或减少并发连接";
  }
  return null;
}

module.exports = { handleError, buildHint, buildForwardHint };
