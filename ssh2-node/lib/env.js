/**
 * 配置解析
 *
 * SSH 连接参数统一由 --ssh 选项提供，格式为逗号分隔的 key:value。
 * 例: --ssh host:example.com,user:root,port:22,password:secret
 *
 * 也支持从环境变量读取默认值：
 *   SSH_HOST、SSH_USER、SSH_USERNAME、SSH_PORT、SSH_PASSWORD、SSH_KEY、
 *   SSH_PASSPHRASE、SSH_TIMEOUT、SSH_KEEPALIVE、SSH_FINGERPRINT、
 *   SSH_INSECURE、SSH_TRY_KEYBOARD、SSH_KNOWN_HOSTS、SSH_HOSTKEY_QUIET
 *
 * 优先级：CLI（--ssh / 通用选项）> 已有环境变量 > .env > 默认值。
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

// --ssh 串中认可的键名（大小写不敏感）
const KNOWN_KEYS = new Set([
  "host",
  "user",
  "username",
  "port",
  "password",
  "key",
  "privatekey",
  "passphrase",
  "timeout",
  "keepalive",
  "fingerprint",
  "trykeyboardinteractive",
  "insecure",
  "quiet",
]);

// 可无值出现的布尔键（裸写即视为 true）
const BARE_BOOL_KEYS = new Set(["insecure", "trykeyboardinteractive", "quiet"]);

// 主机密钥指纹格式：SHA256:<base64>（前缀大小写不敏感，允许 base64 末尾 = 填充）
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/]+={0,2}$/i;

/**
 * 逗号是否为分隔符：其后剩余文本以裸布尔键开头且该键后为逗号/结尾，
 * 或紧跟「已知键名 + 可选空白 + :」
 * @param {string} rest 逗号之后的剩余文本
 * @returns {boolean}
 */
function isSeparator(rest) {
  const afterLead = rest.trimStart().toLowerCase();
  for (const key of BARE_BOOL_KEYS) {
    if (!afterLead.startsWith(key)) continue;
    const afterKey = afterLead.slice(key.length).trimStart();
    if (afterKey === "" || afterKey.startsWith(",")) return true;
  }
  const m = /^[ \t]*([A-Za-z0-9_-]+)[ \t]*:/.exec(rest);
  return Boolean(m) && KNOWN_KEYS.has(m[1].toLowerCase());
}

/**
 * 按布尔键规则解析值：缺省、1、true（大小写不敏感）或其他非空值为真；0、false、空串为假
 * @param {string|undefined} raw
 * @returns {boolean}
 */
function parseKvBool(raw) {
  if (raw === undefined) return true;
  const s = String(raw).trim().toLowerCase();
  return !(s === "" || s === "0" || s === "false");
}

/**
 * 解析逗号分隔的 key:value 参数串
 *
 * 值中允许出现逗号：仅当逗号后（跳过前导空白）以 insecure/trykeyboardinteractive
 * 开头且该键后为逗号或字符串结尾，或跳过前导空白后紧跟一个已知键名加冒号时，
 * 才把逗号当作分隔符，否则属于前一个值。
 *
 * @param {string} str
 * @returns {Object}
 */
function parseKv(str) {
  const out = {};
  if (typeof str !== "string" || !str) return out;

  const segments = [];
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] !== ",") continue;
    const rest = str.slice(i + 1);
    if (isSeparator(rest)) {
      segments.push(str.slice(start, i));
      start = i + 1;
    }
  }
  if (start < str.length) segments.push(str.slice(start));

  for (const seg of segments) {
    if (!seg) continue;
    const idx = seg.indexOf(":");
    if (idx === -1) {
      const key = seg.trim().toLowerCase();
      if (BARE_BOOL_KEYS.has(key)) out[key] = true;
      continue;
    }
    const key = seg.slice(0, idx).trim().toLowerCase();
    if (!KNOWN_KEYS.has(key)) continue;
    const value = seg.slice(idx + 1); // 值不做 trim
    if (BARE_BOOL_KEYS.has(key)) {
      out[key] = parseKvBool(value);
    } else {
      out[key] = value;
    }
  }

  return out;
}

/**
 * 解析整数字段：合法整数返回 number，非法值原样保留（供校验层报错时展示原值）
 * @param {string|number|undefined} raw
 * @returns {number|string|undefined}
 */
function parseIntegerField(raw) {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  return s;
}

/**
 * 按优先级解析布尔选项：依次取第一个已显式指定（!== undefined）的候选值，都没有则返回 false
 * @param {...(boolean|undefined)} candidates 按优先级排列的候选值
 * @returns {boolean}
 */
function resolveBoolOption(...candidates) {
  for (const v of candidates) {
    if (v !== undefined) return v === true;
  }
  return false;
}

/**
 * 从命令行选项和环境变量构建 SSH 连接配置
 * @param {Object} options - parseArgs 产出的 options
 * @returns {Object} ssh2 connect 配置对象
 */
function resolveSshConfig(options = {}) {
  const fromArg = parseKv(options.ssh);

  const host = fromArg.host || process.env.SSH_HOST;
  const username =
    fromArg.user || fromArg.username || process.env.SSH_USER || process.env.SSH_USERNAME;
  const port = parseIntegerField(fromArg.port || process.env.SSH_PORT || "22");
  const password = fromArg.password || process.env.SSH_PASSWORD;
  const privateKeyPath = fromArg.privatekey || fromArg.key || process.env.SSH_KEY;
  const passphrase = fromArg.passphrase || process.env.SSH_PASSPHRASE;
  const readyTimeout = parseIntegerField(fromArg.timeout || process.env.SSH_TIMEOUT || "20000");
  const keepaliveInterval = parseIntegerField(
    fromArg.keepalive || process.env.SSH_KEEPALIVE || "10000"
  );
  const fingerprint = fromArg.fingerprint || process.env.SSH_FINGERPRINT || null;
  const insecure = resolveBoolOption(
    options.insecure,
    fromArg.insecure,
    String(process.env.SSH_INSECURE || "").trim() === "1"
  );
  const knownHostsPath =
    process.env.SSH_KNOWN_HOSTS || path.join(os.homedir(), ".ssh", "known_hosts");
  // 主机密钥提示类告警的静默开关：--quiet > --ssh quiet > SSH_HOSTKEY_QUIET，默认关闭
  const quiet = resolveBoolOption(
    options.quiet,
    fromArg.quiet,
    String(process.env.SSH_HOSTKEY_QUIET || "").trim() === "1"
  );

  const tryKeyboard = resolveBoolOption(
    options["try-keyboard-interactive"],
    options.trykeyboardinteractive,
    fromArg.trykeyboardinteractive,
    String(process.env.SSH_TRY_KEYBOARD || "").trim() === "1"
  );

  const config = {
    host,
    port,
    username,
    readyTimeout,
  };

  if (password) config.password = password;
  if (privateKeyPath) config._privateKeyPath = privateKeyPath;
  if (passphrase) config.passphrase = passphrase;
  if (tryKeyboard) config.tryKeyboard = true;

  config.keepaliveInterval = keepaliveInterval;
  config.keepaliveCountMax = 3;
  config._hostKey = { fingerprint, insecure, knownHostsPath, quiet };

  return config;
}

/**
 * 是否在 [min, max] 区间内的整数
 * @param {*} value
 * @param {number} min
 * @param {number} max
 * @returns {boolean}
 */
function isIntInRange(value, min, max) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * 校验配置完整性
 * @param {Object} config
 * @returns {string|null} 错误消息，null 表示通过
 */
function validateSshConfig(config) {
  if (!config.host) return "缺少 SSH 主机地址，请提供 --ssh host:<地址>";
  if (!config.username) return "缺少 SSH 用户名，请提供 --ssh user:<用户>";
  if (!isIntInRange(config.port, 1, 65535)) {
    return `SSH 端口无效: ${config.port}（应为 1-65535 的整数）`;
  }
  if (!isIntInRange(config.readyTimeout, 1, Number.MAX_SAFE_INTEGER)) {
    return `连接超时无效: ${config.readyTimeout}（应为大于 0 的毫秒数）`;
  }
  if (!isIntInRange(config.keepaliveInterval, 0, Number.MAX_SAFE_INTEGER)) {
    return `keepalive 无效: ${config.keepaliveInterval}（应为大于等于 0 的毫秒数）`;
  }
  const hostKey = config._hostKey || {};
  const fingerprint = hostKey.fingerprint;
  if (
    fingerprint !== null &&
    fingerprint !== undefined &&
    !FINGERPRINT_RE.test(String(fingerprint))
  ) {
    return `主机密钥指纹格式无效: ${fingerprint}（应为 SHA256:<base64>）`;
  }
  if (!config.password && !config._privateKeyPath) {
    return "缺少认证信息，请提供 --ssh password:<密码> 或 --ssh key:<私钥路径>";
  }
  return null;
}

/**
 * 解析 .env 文本为键值对象（纯函数）：忽略空行与 # 注释行，去掉成对引号
 * @param {string} content
 * @returns {Record<string,string>}
 */
function parseEnvText(content) {
  const values = {};
  if (typeof content !== "string" || !content) return values;
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!key) continue;
    let value = trimmed.slice(eqIdx + 1).trim();
    if (value.length >= 2) {
      const first = value[0];
      const last = value[value.length - 1];
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
        value = value.slice(1, -1);
      }
    }
    values[key] = value;
  }
  return values;
}

/**
 * 加载 .env 文件写入 process.env（不覆盖已有键）
 *
 * file 给定时只读该文件，否则读取 <baseDir>/.env；文件不存在时静默返回。
 *
 * @param {{baseDir?:string, file?:string}} [opts]
 */
function loadDotEnv({ baseDir, file } = {}) {
  let envPath = null;
  if (typeof file === "string" && file.trim()) {
    envPath = path.resolve(file.trim());
  } else if (baseDir) {
    envPath = path.join(baseDir, ".env");
  }
  if (!envPath) return;

  let content;
  try {
    if (!fs.existsSync(envPath)) return;
    content = fs.readFileSync(envPath, "utf8");
  } catch (e) {
    return;
  }

  const values = parseEnvText(content);
  for (const [key, value] of Object.entries(values)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

module.exports = { parseKv, resolveSshConfig, validateSshConfig, loadDotEnv };
