/**
 * SSH 连接封装
 *
 * 把 ssh2 的回调/事件式 API 包装成 Promise，供各子命令复用。
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { StringDecoder } = require("string_decoder");
const { Client } = require("ssh2");
const { createHostVerifier } = require("./hostkey");

// 内部标记：materializeConfig 把校验器挂在不可枚举 Symbol 上供 connect 读取，不传给 ssh2
const HOSTKEY_VERIFIER = Symbol("hostkeyVerifier");

/**
 * 展开路径开头的 ~ 与 ~/；~用户名 形式不支持
 * @param {string} p
 * @returns {string}
 */
function expandHomePath(p) {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  if (process.platform === "win32" && p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  if (p.startsWith("~")) {
    throw new Error(`不支持 ~用户名 形式的路径，请用绝对路径: ${p}`);
  }
  return p;
}

/**
 * 读取私钥内容，并把路径字段转成 ssh2 需要的 privateKey；同时把主机密钥校验策略转成 hostVerifier
 * @param {Object} config - resolveSshConfig 产出的配置
 * @returns {Object} 可直接传给 client.connect 的配置
 */
function materializeConfig(config) {
  const out = { ...config };
  if (out._privateKeyPath) {
    const keyPath = expandHomePath(out._privateKeyPath);
    try {
      out.privateKey = fs.readFileSync(keyPath);
    } catch (e) {
      throw new Error(`读取私钥失败: ${keyPath} (${e.message})`);
    }
    delete out._privateKeyPath;
  }

  const hostKey = out._hostKey || {
    fingerprint: null,
    insecure: false,
    knownHostsPath: undefined,
  };
  const knownHostsPath = hostKey.knownHostsPath
    ? expandHomePath(hostKey.knownHostsPath)
    : hostKey.knownHostsPath;
  const verifier = createHostVerifier({
    fingerprint: hostKey.fingerprint,
    insecure: hostKey.insecure,
    knownHostsPath,
    host: out.host,
    port: out.port,
  });
  let rejected = false;
  const rawVerifier = verifier.hostVerifier;
  out.hostVerifier = (keyBuf) => {
    const ok = rawVerifier(keyBuf);
    if (!ok) rejected = true;
    return ok;
  };
  delete out._hostKey;
  Object.defineProperty(out, HOSTKEY_VERIFIER, {
    value: { verifier, wasRejected: () => rejected, quiet: hostKey.quiet === true },
    enumerable: false,
  });
  return out;
}

/**
 * 拼接主机密钥「提示类」告警对象：仅在 trust 为 unknown / other-type / insecure 时返回，
 * 其余（known / pinned）返回 null。是否写 stderr 由调用方按 quiet 开关决定。
 * @param {{trust: string|null, algorithm: string|null, fingerprint: string|null}} res 校验结果
 * @param {string} host 主机地址
 * @returns {Object|null}
 */
function hostKeyWarning(res, host) {
  if (res.trust === "other-type" || res.trust === "unknown") {
    return {
      warning: "主机密钥未记录在 known_hosts",
      host,
      algorithm: res.algorithm,
      fingerprint: res.fingerprint,
    };
  }
  if (res.trust === "insecure") {
    return {
      warning: "已跳过主机密钥校验（--insecure）",
      host,
      algorithm: res.algorithm,
      fingerprint: res.fingerprint,
    };
  }
  return null;
}

/**
 * 建立 SSH 连接
 * @param {Object} config - resolveSshConfig 产出的配置
 * @returns {Promise<Client>} 已就绪的连接
 */
function connect(config) {
  return new Promise((resolve, reject) => {
    let connConfig;
    try {
      connConfig = materializeConfig(config);
    } catch (e) {
      reject(e);
      return;
    }

    const meta = connConfig[HOSTKEY_VERIFIER];
    const conn = new Client();
    let settled = false;

    // 握手完成前连接断开时 ssh2 可能只发 end/close 而不发 error，兜底让 connect 一定 settle
    const onPreHandshakeClose = () => {
      if (settled) return;
      settleReject(new Error("SSH 连接在握手完成前断开"));
    };

    const settleResolve = (value) => {
      if (settled) return;
      settled = true;
      conn.removeListener("close", onPreHandshakeClose);
      conn.removeListener("end", onPreHandshakeClose);
      resolve(value);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      conn.removeListener("close", onPreHandshakeClose);
      conn.removeListener("end", onPreHandshakeClose);
      reject(err);
    };

    conn.on("close", onPreHandshakeClose);
    conn.on("end", onPreHandshakeClose);

    conn.on("ready", () => {
      if (settled) return;
      const res = meta.verifier.result();
      config.hostKey = {
        algorithm: res.algorithm,
        fingerprint: res.fingerprint,
        trust: res.trust,
      };
      // 主机密钥提示类告警；quiet 开启时抑制，减少噪音与不必要的 token 消耗
      const warning = hostKeyWarning(res, connConfig.host);
      if (warning && !meta.quiet) {
        process.stderr.write(JSON.stringify(warning) + "\n");
      }
      settleResolve(conn);
    });

    conn.on("error", (err) => {
      if (settled) return;
      if (meta.wasRejected()) {
        const res = meta.verifier.result();
        settleReject(
          new Error(
            `主机密钥校验失败: ${res.reason}（算法 ${res.algorithm}，实际指纹 ${res.fingerprint}）`
          )
        );
        conn.destroy();
        return;
      }
      settleReject(err);
    });

    conn.on("keyboard-interactive", (name, instructions, lang, prompts, finish) => {
      if (settled) return;
      // 服务器要求 keyboard-interactive 时，用密码回答第一个提示
      if (!connConfig.password) {
        settleReject(new Error("服务器要求 keyboard-interactive 认证，但未提供密码"));
        conn.end();
        return;
      }
      finish([connConfig.password]);
    });

    try {
      conn.connect(connConfig);
    } catch (e) {
      settleReject(e);
    }
  });
}

/**
 * 建立连接、执行回调、确保关闭
 * @param {Object} config
 * @param {(conn: Client) => Promise<any>} fn
 * @returns {Promise<any>}
 */
async function withConnection(config, fn) {
  const conn = await connect(config);

  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      conn.removeListener("error", onError);
      conn.removeListener("close", onClose);
    };

    const fail = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      conn.destroy();
      reject(new Error(`SSH 连接在操作期间断开: ${message}`));
    };

    const onError = (err) => {
      fail(err && err.message ? err.message : String(err));
    };
    const onClose = () => {
      fail("连接已关闭");
    };

    conn.on("error", onError);
    conn.on("close", onClose);

    // 用 then 的拒绝回调接住 fn 尚未完成的 Promise，避免连接断开后留下未处理的拒绝
    Promise.resolve()
      .then(() => fn(conn))
      .then(
        (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          conn.end();
          resolve(value);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          conn.end();
          reject(err);
        }
      );
  });
}

const DEFAULT_MAX_BUFFER = 10485760;

/**
 * 在已就绪的连接上执行命令
 * @param {Client} conn
 * @param {string} command
 * @param {Object} opts - { cwd, pty, timeout, env, stdin, maxBuffer }
 * @returns {Promise<{stdout: string, stderr: string, code: number|null, signal: string|null, truncated: boolean}>}
 */
function exec(conn, command, opts = {}) {
  return new Promise((resolve, reject) => {
    const execOpts = {};
    if (opts.pty) execOpts.pty = true;
    if (opts.env) execOpts.env = opts.env;

    const timeoutMs = parseInt(opts.timeout || "0", 10);
    const maxBuffer =
      typeof opts.maxBuffer === "number" && Number.isFinite(opts.maxBuffer) && opts.maxBuffer > 0
        ? Math.floor(opts.maxBuffer)
        : DEFAULT_MAX_BUFFER;
    const useStdin = !!opts.stdin;

    const onReady = (err, stream) => {
      if (err) {
        reject(err);
        return;
      }

      let settled = false;
      let truncated = false;
      let timer = null;
      let stdinReleased = false;

      // 所有结束/失败路径统一释放本地 stdin，避免 --stdin 时进程挂住
      const releaseStdin = () => {
        if (!useStdin || stdinReleased) return;
        stdinReleased = true;
        process.stdin.destroy();
      };

      const onStreamError = (e) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        releaseStdin();
        reject(e);
      };

      // 每路输出用独立 StringDecoder 流式解码，多字节字符跨数据包不会被拆坏；
      // 同时按字节累计，超过 maxBuffer 后丢弃后续数据并置 truncated（不中断命令）。
      const makeSink = (target) => {
        const decoder = new StringDecoder("utf8");
        let text = "";
        let bytes = 0;
        let dropping = false;
        let ended = false;

        target.on("data", (chunk) => {
          if (dropping) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const remaining = maxBuffer - bytes;
          if (buf.length > remaining) {
            if (remaining > 0) {
              text += decoder.write(buf.subarray(0, remaining));
              bytes += remaining;
            }
            dropping = true;
            truncated = true;
            return;
          }
          bytes += buf.length;
          text += decoder.write(buf);
        });
        target.on("end", () => {
          if (ended) return;
          ended = true;
          text += decoder.end();
        });
        target.on("error", onStreamError);

        return {
          finish() {
            if (!ended) {
              ended = true;
              text += decoder.end();
            }
            return text;
          },
        };
      };

      const stdoutSink = makeSink(stream);
      const stderrSink = makeSink(stream.stderr);

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          stream.close();
          releaseStdin();
          reject(new Error(`命令执行超时（${timeoutMs}ms）`));
        }, timeoutMs);
      }

      // 不传 --stdin 时立即关闭远端 stdin，否则等待输入的命令（如 cat/wc）会一直挂到超时
      if (useStdin) process.stdin.pipe(stream);
      else stream.end();

      stream.on("close", (code, signal) => {
        const stdout = stdoutSink.finish();
        const stderr = stderrSink.finish();
        if (timer) clearTimeout(timer);
        releaseStdin();
        if (settled) return;
        settled = true;
        resolve({
          stdout,
          stderr,
          code: code === undefined ? null : code,
          signal: signal || null,
          truncated,
        });
      });
    };

    if (opts.cwd) {
      // 两行包装：cd 失败时立即 exit 阻断后续命令，避免原命令中的 ;、|| 穿透到错误目录执行
      const wrapped = `cd ${shellQuote(opts.cwd)} || exit $?\n${command}`;
      conn.exec(wrapped, execOpts, onReady);
    } else {
      conn.exec(command, execOpts, onReady);
    }
  });
}

/**
 * 单引号包裹并转义，用于安全拼接 shell 命令
 * @param {string} s
 * @returns {string}
 */
function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

/**
 * 获取 SFTP 会话
 * @param {Client} conn
 * @returns {Promise<import('ssh2').SFTPWrapper>}
 */
function sftp(conn) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) reject(err);
      else resolve(sftp);
    });
  });
}

module.exports = {
  connect,
  withConnection,
  exec,
  sftp,
  shellQuote,
  materializeConfig,
  expandHomePath,
  hostKeyWarning,
};
