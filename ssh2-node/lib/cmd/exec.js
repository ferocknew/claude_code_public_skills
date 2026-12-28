/**
 * exec 子命令：在远程主机执行命令
 *
 * 用法:
 *   node skill.js exec <command> --ssh <连接参数> [options]
 */

const { withConnection, exec } = require("../ssh");
const { resolveSshConfig, validateSshConfig } = require("../env");
const { handleError } = require("../errors");

/**
 * 解析 --max-buffer：缺省返回 undefined（由 exec 使用默认上限），必须是大于 0 的字节数
 * @param {*} raw
 * @returns {{value?: number, error?: string}}
 */
function parseMaxBuffer(raw) {
  if (raw === undefined) return { value: undefined };
  const s = String(raw);
  if (!/^[0-9]+$/.test(s)) {
    return { error: `--max-buffer 无效: ${raw}（应为大于 0 的字节数）` };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 1) {
    return { error: `--max-buffer 无效: ${raw}（应为大于 0 的字节数）` };
  }
  return { value: n };
}

/**
 * 解析 --timeout：缺省返回 undefined（不限时），必须是大于 0 的毫秒数
 * @param {*} raw
 * @returns {{value?: number, error?: string}}
 */
function parseTimeout(raw) {
  if (raw === undefined) return { value: undefined };
  const s = String(raw);
  if (!/^[0-9]+$/.test(s)) {
    return { error: `--timeout 无效: ${raw}（应为大于 0 的毫秒数）` };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 1) {
    return { error: `--timeout 无效: ${raw}（应为大于 0 的毫秒数）` };
  }
  return { value: n };
}

/**
 * @param {string[]} args - 位置参数（第一个是命令）
 * @param {Object} options - 命令行选项
 */
async function cmdExec(args, options) {
  const command = args[0];
  if (!command) {
    handleError(new Error("缺少要执行的命令"), "exec 需要命令参数", 2);
    return;
  }

  const parsedMaxBuffer = parseMaxBuffer(options["max-buffer"]);
  if (parsedMaxBuffer.error) {
    handleError(new Error(parsedMaxBuffer.error), "exec 参数错误", 2);
    return;
  }

  const parsedTimeout = parseTimeout(options.timeout);
  if (parsedTimeout.error) {
    handleError(new Error(parsedTimeout.error), "exec 参数错误", 2);
    return;
  }

  // 本地 stdin 是交互终端时无法判断输入何时结束，直接提示改用重定向或管道
  if (options.stdin && process.stdin.isTTY) {
    handleError(
      new Error("--stdin 需要重定向输入，例如 < 本地文件 或管道"),
      "exec 参数错误",
      2
    );
    return;
  }

  const config = resolveSshConfig(options);
  const invalid = validateSshConfig(config);
  if (invalid) {
    handleError(new Error(invalid), "SSH 配置不完整", 2);
    return;
  }

  try {
    const result = await withConnection(config, (conn) =>
      exec(conn, command, {
        cwd: options.cwd,
        pty: !!options.pty,
        timeout: parsedTimeout.value,
        stdin: !!options.stdin,
        maxBuffer: parsedMaxBuffer.value,
      })
    );

    // 统一 JSON 输出，便于 LLM 解析；hostKey 取连接阶段回写的主机密钥信息
    const payload = {
      command,
      host: config.host,
      stdout: result.stdout,
      stderr: result.stderr,
      code: result.code,
      signal: result.signal,
      truncated: result.truncated,
      hostKey: config.hostKey || null,
    };

    // 非零退出码沿用远端退出码；写完整 JSON 后再异步退出，避免大输出被 process.exit 截断
    const exitCode = result.code === 0 ? 0 : result.code === null ? 1 : result.code;
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n", () => process.exit(exitCode));
  } catch (e) {
    handleError(e, "执行远程命令失败");
    return;
  }
}

module.exports = { cmdExec, parseMaxBuffer, parseTimeout };
