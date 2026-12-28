/**
 * sftp 子命令：文件传输与远程文件系统操作
 *
 * 用法:
 *   node skill.js sftp put <本地路径> <远程路径> --ssh <连接参数>
 *   node skill.js sftp get <远程路径> <本地路径> --ssh <连接参数>
 *   node skill.js sftp ls <远程目录> --ssh <连接参数>
 *   node skill.js sftp mkdir <远程目录> --ssh <连接参数>
 *   node skill.js sftp rm <远程路径> --ssh <连接参数>
 *   node skill.js sftp stat <远程路径> --ssh <连接参数>
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { withConnection, sftp } = require("../ssh");
const { resolveSshConfig, validateSshConfig } = require("../env");
const { handleError } = require("../errors");

const DEFAULT_CONCURRENCY = 4;
const MAX_CONCURRENCY = 64;

/**
 * 解析 --concurrency：缺省为 4，必须是 1-64 的整数
 * @param {*} raw
 * @returns {{value?: number, error?: string}}
 */
function parseConcurrency(raw) {
  if (raw === undefined) return { value: DEFAULT_CONCURRENCY };
  const s = String(raw);
  if (!/^[0-9]+$/.test(s)) {
    return { error: `--concurrency 无效: ${raw}（应为 1-64 的整数）` };
  }
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > MAX_CONCURRENCY) {
    return { error: `--concurrency 无效: ${raw}（应为 1-64 的整数）` };
  }
  return { value: n };
}

/**
 * 上传时远端文件权限：Windows 固定 0644，其余取本地 stat.mode 低 9 位
 */
function localFileMode(st) {
  if (process.platform === "win32") return 0o644;
  return st.mode & 0o777;
}

/**
 * SFTP 子系统启动失败时改写错误消息，便于命中统一提示
 */
function normalizeSftpError(err) {
  const message = err && err.message !== undefined ? String(err.message) : String(err);
  if (/subsystem/i.test(message)) {
    return new Error(`远端 SFTP 子系统不可用: ${message}`);
  }
  return err;
}

/**
 * Git Bash/MSYS 会在 node 启动前把 / 开头的参数改写成 Windows 路径。
 * 按 MSYS 默认挂载映射还原，避免远端 /tmp 被当成 C:/Users/.../Temp。
 */
function normalizeRemotePath(p) {
  if (!p || process.platform !== "win32" || !process.env.MSYSTEM) return p;

  const win = p.replace(/\//g, "\\");
  const lower = win.toLowerCase();

  const tmpRoot = path.win32.normalize(os.tmpdir());
  const tmpLower = tmpRoot.toLowerCase();
  if (lower === tmpLower) return "/tmp";
  if (lower.startsWith(`${tmpLower}\\`)) {
    return `/tmp/${win.slice(tmpRoot.length + 1).replace(/\\/g, "/")}`;
  }

  if (process.env.EXEPATH) {
    const raw = path.win32.normalize(process.env.EXEPATH).replace(/\\+$/, "");
    const root =
      path.win32.basename(raw).toLowerCase() === "bin"
        ? path.win32.dirname(raw)
        : raw;
    if (root && path.win32.isAbsolute(root)) {
      const rootLower = root.toLowerCase();
      if (lower === rootLower) return "/";
      if (lower.startsWith(`${rootLower}\\`)) {
        return `/${win.slice(root.length + 1).replace(/\\/g, "/")}`;
      }
    }
  }

  return p;
}

/**
 * 递归上传目录或上传单文件
 * @param {import('ssh2').SFTPWrapper} sftp
 * @param {string} local
 * @param {string} remote
 * @returns {Promise<{files: string[], bytes: number, skipped: Array<{path: string, reason: string}>}>}
 */
async function putPath(sftp, local, remote, concurrency = DEFAULT_CONCURRENCY) {
  const stat = fs.statSync(local);

  if (stat.isDirectory()) {
    const files = [];
    const skipped = [];
    const visited = new Set();
    let bytes = 0;
    const walk = async (srcDir, dstDir) => {
      // 同一目录实路径第二次出现说明遇到软链环，跳过以避免失控递归
      let real;
      try {
        real = fs.realpathSync(srcDir);
      } catch (err) {
        // 悬空软链目录只跳过该子树，不中断整棵上传
        if (isMissingPathError(err)) {
          skipped.push({ path: srcDir, reason: "dangling-symlink" });
          return;
        }
        throw err;
      }
      if (visited.has(real)) {
        skipped.push({ path: srcDir, reason: "symlink-loop" });
        return;
      }
      visited.add(real);

      await ensureDir(sftp, dstDir);
      for (const entry of fs.readdirSync(srcDir)) {
        const src = path.join(srcDir, entry);
        const dst = path.posix.join(dstDir, entry);
        let s;
        try {
          s = fs.statSync(src); // 继续跟随软链
        } catch (err) {
          // 悬空软链跳过并记录，不中断整棵上传
          if (isMissingPathError(err)) {
            skipped.push({ path: src, reason: "dangling-symlink" });
            continue;
          }
          throw err;
        }
        if (s.isDirectory()) {
          await walk(src, dst);
        } else if (s.isFile()) {
          const mode = localFileMode(s);
          await fastPut(sftp, src, dst, { concurrency, mode });
          // ssh2 的 fastPut 对 0 字节文件不走 fchmod，统一补一次 chmod 保证权限透传
          await chmodRemote(sftp, dst, mode);
          files.push(dst);
          bytes += s.size;
        } else {
          // FIFO、socket、设备等非常规文件跳过
          skipped.push({ path: src, reason: "special-file" });
        }
      }
    };
    await walk(local, remote);
    return { files, bytes, skipped };
  }

  if (!stat.isFile()) {
    throw new Error(`不是常规文件或目录: ${local}`);
  }

  const target = await resolvePutTarget(sftp, local, remote);
  const parent = path.posix.dirname(target);
  if (parent && parent !== ".") await ensureDir(sftp, parent);
  const mode = localFileMode(stat);
  await fastPut(sftp, local, target, { concurrency, mode });
  // ssh2 的 fastPut 对 0 字节文件不走 fchmod，统一补一次 chmod 保证权限透传
  await chmodRemote(sftp, target, mode);
  return { files: [target], bytes: stat.size, skipped: [] };
}

/**
 * 计算单文件上传的最终远端路径：
 * 目标是已存在目录或以 / 结尾时，追加本地文件名。
 */
async function resolvePutTarget(sftp, local, remote) {
  const name = path.basename(local);
  if (remote.endsWith("/")) return path.posix.join(remote, name);

  try {
    const st = await statRemote(sftp, remote);
    if (st.isDirectory()) return path.posix.join(remote, name);
  } catch (e) {
    // SSH_FX_NO_SUCH_FILE：目标文件尚不存在，按原路径上传
    if (e.code !== 2) throw e;
  }

  return remote;
}

/**
 * 单文件上传（Promise 化）
 */
function fastPut(sftp, local, remote, opts) {
  return new Promise((resolve, reject) => {
    sftp.fastPut(local, remote, opts, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * 单文件下载（Promise 化）
 */
function fastGet(sftp, remote, local, opts) {
  return new Promise((resolve, reject) => {
    sftp.fastGet(remote, local, opts, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * 创建远程目录（Promise 化）
 */
function mkdirRemote(sftp, dir) {
  return new Promise((resolve, reject) => {
    sftp.mkdir(dir, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * 修改远程文件权限（Promise 化）
 */
function chmodRemote(sftp, target, mode) {
  return new Promise((resolve, reject) => {
    sftp.chmod(target, mode, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * 是否为「路径不存在/路径分量不是目录」类错误（悬空软链触发）
 */
function isMissingPathError(err) {
  return !!err && (err.code === "ENOENT" || err.code === "ENOTDIR");
}

/**
 * 判断 stat 结果是否为目录（ssh2 的 Stats 提供 isDirectory 方法）
 */
function isDirectoryAttr(st) {
  return !!(st && typeof st.isDirectory === "function" && st.isDirectory());
}

/**
 * 确保远程目录存在：自底向上 stat 找到第一个存在的祖先，只创建缺失的层级。
 * mkdir 报错后统一 stat 二次确认，确认是目录才忽略，否则抛原错误。
 */
async function ensureDir(sftp, dir) {
  const parts = dir.split("/").filter(Boolean);
  if (parts.length === 0) return;

  const levels = [];
  let cur = dir.startsWith("/") ? "" : ".";
  for (const p of parts) {
    cur = `${cur}/${p}`;
    levels.push(cur);
  }

  // 自底向上探测已存在的层级（找不到时视根目录或当前目录为存在的祖先）
  let existingIndex = -1;
  for (let i = levels.length - 1; i >= 0; i--) {
    let st;
    try {
      st = await statRemote(sftp, levels[i]);
    } catch (e) {
      // 2 = SSH_FX_NO_SUCH_FILE，4 = SSH_FX_FAILURE（部分非标准服务端用来表示路径不存在）
      // 均视为该层缺失，继续向上探测；其它错误照旧抛出
      if (e && (e.code === 2 || e.code === 4)) continue;
      throw e;
    }
    if (!isDirectoryAttr(st)) {
      throw new Error(`远程路径已存在但不是目录: ${levels[i]}`);
    }
    existingIndex = i;
    break;
  }

  // 只对缺失的层级自上而下逐层创建
  for (let i = existingIndex + 1; i < levels.length; i++) {
    const target = levels[i];
    try {
      await mkdirRemote(sftp, target);
    } catch (mkdirErr) {
      // mkdir 报错后再 stat：确认已经是目录才忽略，否则抛原错误
      let st;
      try {
        st = await statRemote(sftp, target);
      } catch (statErr) {
        throw mkdirErr;
      }
      if (!isDirectoryAttr(st)) throw mkdirErr;
    }
  }
}

/**
 * 列出目录
 */
function readdir(sftp, dir) {
  return new Promise((resolve, reject) => {
    sftp.readdir(dir, (err, list) => (err ? reject(err) : resolve(list)));
  });
}

/**
 * 获取文件属性
 */
function statRemote(sftp, target) {
  return new Promise((resolve, reject) => {
    sftp.stat(target, (err, st) => (err ? reject(err) : resolve(st)));
  });
}

/**
 * 删除文件或空目录
 */
function unlinkRemote(sftp, target) {
  return new Promise((resolve, reject) => {
    sftp.unlink(target, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * 远端返回的文件名是否为单一安全路径分量。
 * 为空字符串、含 /、\、NUL 时视为不安全，防止路径穿越到目标目录之外。
 * 注：. 与 .. 由调用方静默跳过（OpenSSH 的 readdir 固定返回这两项，不是攻击信号）。
 */
function isUnsafeFilename(name) {
  return (
    typeof name !== "string" ||
    name.length === 0 ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0")
  );
}

/**
 * 递归下载目录或下载单文件
 * @param {import('ssh2').SFTPWrapper} sftp
 * @param {string} remote
 * @param {string} local
 * @returns {Promise<{files: string[], bytes: number}>}
 */
async function getPath(sftp, remote, local, concurrency = DEFAULT_CONCURRENCY) {
  const st = await statRemote(sftp, remote);

  // SFTP 属性：isDirectory() 由 ssh2 提供
  if (typeof st.isDirectory === "function" && st.isDirectory()) {
    const files = [];
    let bytes = 0;
    const walk = async (srcDir, dstDir) => {
      const list = await readdir(sftp, srcDir);
      // 先校验这一层的全部条目，有不安全文件名即整体中止，不下载任何文件
      for (const item of list) {
        if (item.filename === "." || item.filename === "..") continue; // 服务端固定返回，跳过即可
        if (isUnsafeFilename(item.filename)) {
          throw new Error(`远端返回不安全的文件名，已中止下载: ${JSON.stringify(item.filename)}`);
        }
      }
      fs.mkdirSync(dstDir, { recursive: true });
      for (const item of list) {
        if (item.filename === "." || item.filename === "..") continue;
        const src = path.posix.join(srcDir, item.filename);
        const dst = path.join(dstDir, item.filename);
        if (item.attrs && typeof item.attrs.isDirectory === "function" && item.attrs.isDirectory()) {
          await walk(src, dst);
        } else {
          await fastGet(sftp, src, dst, { concurrency });
          files.push(dst);
          bytes += item.attrs ? item.attrs.size : 0;
        }
      }
    };
    await walk(remote, local);
    return { files, bytes };
  }

  const target = resolveGetTarget(remote, local);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await fastGet(sftp, remote, target, { concurrency });
  return { files: [target], bytes: st.size || 0 };
}

/**
 * 计算单文件下载的最终本地路径：
 * 本地目标是已存在目录或以 /、\ 结尾时，追加远端文件名。
 */
function resolveGetTarget(remote, local) {
  const name = path.posix.basename(remote);
  if (local.endsWith("/") || local.endsWith("\\")) return path.join(local, name);

  try {
    if (fs.statSync(local).isDirectory()) return path.join(local, name);
  } catch (e) {
    // 本地路径不存在，按原路径处理
  }

  return local;
}

/**
 * @param {string[]} args - [subcommand, ...params]
 * @param {Object} options
 */
async function cmdSftp(args, options) {
  const rawSub = args[0];
  if (!rawSub) {
    handleError(new Error("缺少 sftp 子命令"), "用法: sftp <put|get|ls|mkdir|rm|stat>", 2);
    return;
  }
  // 子命令名大小写不敏感
  const sub = String(rawSub).toLowerCase();

  // --concurrency 只对 put/get 生效并校验
  let concurrency = DEFAULT_CONCURRENCY;
  if (sub === "put" || sub === "get") {
    const parsed = parseConcurrency(options ? options.concurrency : undefined);
    if (parsed.error) {
      handleError(new Error(parsed.error), "sftp 参数错误", 2);
      return;
    }
    concurrency = parsed.value;
  }

  const config = resolveSshConfig(options);
  const invalid = validateSshConfig(config);
  if (invalid) {
    handleError(new Error(invalid), "SSH 配置不完整", 2);
    return;
  }

  const params = args.slice(1);

  try {
    const output = await withConnection(config, async (conn) => {
      let session;
      try {
        session = await sftp(conn);
      } catch (e) {
        throw normalizeSftpError(e);
      }

      switch (sub) {
        case "put": {
          const [local, remote] = params;
          if (!local || !remote) throw new Error("用法: sftp put <本地路径> <远程路径>");
          if (!fs.existsSync(local)) throw new Error(`本地路径不存在: ${local}`);
          const remoteTarget = normalizeRemotePath(remote);
          const r = await putPath(session, local, remoteTarget, concurrency);
          return { action: "put", local, remote: remoteTarget, uploaded: r.files.length, bytes: r.bytes, skipped: r.skipped, files: r.files };
        }

        case "get": {
          const [remote, local] = params;
          if (!remote || !local) throw new Error("用法: sftp get <远程路径> <本地路径>");
          const remoteSource = normalizeRemotePath(remote);
          const r = await getPath(session, remoteSource, local, concurrency);
          return { action: "get", remote: remoteSource, local, downloaded: r.files.length, bytes: r.bytes, files: r.files };
        }

        case "ls": {
          const dir = normalizeRemotePath(params[0] || ".");
          const list = await readdir(session, dir);
          const entries = list
            .filter((i) => i.filename !== "." && i.filename !== "..")
            .map((i) => ({
              name: i.filename,
              type: i.attrs && i.attrs.isDirectory && i.attrs.isDirectory() ? "dir" : "file",
              size: i.attrs ? i.attrs.size : 0,
              mtime: i.attrs ? i.attrs.mtime : null,
            }));
          return { action: "ls", dir, count: entries.length, entries };
        }

        case "mkdir": {
          const rawDir = params[0];
          if (!rawDir) throw new Error("用法: sftp mkdir <远程目录>");
          const dir = normalizeRemotePath(rawDir);
          await ensureDir(session, dir);
          return { action: "mkdir", dir, ok: true };
        }

        case "rm": {
          const rawTarget = params[0];
          if (!rawTarget) throw new Error("用法: sftp rm <远程路径>");
          const target = normalizeRemotePath(rawTarget);
          await unlinkRemote(session, target);
          return { action: "rm", target, ok: true };
        }

        case "stat": {
          const rawTarget = params[0];
          if (!rawTarget) throw new Error("用法: sftp stat <远程路径>");
          const target = normalizeRemotePath(rawTarget);
          const st = await statRemote(session, target);
          return {
            action: "stat",
            target,
            size: st.size,
            mode: st.mode,
            mtime: st.mtime,
            isDirectory: typeof st.isDirectory === "function" ? st.isDirectory() : false,
          };
        }

        default:
          throw new Error(`未知 sftp 子命令: ${sub}`);
      }
    });

    // 全部子命令的成功输出都带上主机密钥信息（字段不存在时省略）
    if (config.hostKey) output.hostKey = config.hostKey;

    console.log(JSON.stringify(output, null, 2));
  } catch (e) {
    handleError(e, `sftp ${sub} 失败`);
    return;
  }
}

module.exports = {
  cmdSftp,
  ensureDir,
  fastPut,
  fastGet,
  putPath,
  getPath,
  parseConcurrency,
  normalizeRemotePath,
};
