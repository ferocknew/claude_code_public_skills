/**
 * 主机密钥校验
 *
 * 只比对显式指定的指纹或本机 known_hosts 的已有记录，不打印、不写任何文件。
 */

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

/**
 * 取 wire 格式公钥的算法名（第一个 string 字段）
 * @param {Buffer} keyBuf
 * @returns {string}
 */
function algorithmOf(keyBuf) {
  if (!keyBuf || keyBuf.length < 4) return "";
  const len = keyBuf.readUInt32BE(0);
  if (len <= 0 || 4 + len > keyBuf.length) return "";
  return keyBuf.toString("utf8", 4, 4 + len);
}

/**
 * 计算 wire 格式公钥的 SHA256 指纹，与 ssh-keygen -lf 输出一致
 * @param {Buffer} keyBuf
 * @returns {string}
 */
function fingerprintOf(keyBuf) {
  const digest = crypto.createHash("sha256").update(keyBuf).digest("base64").replace(/=+$/, "");
  return "SHA256:" + digest;
}

/**
 * known_hosts 中的主机表示：22 端口用裸主机名，其余用 [host]:port
 * @param {string} host
 * @param {number|string} port
 * @returns {string}
 */
function hostString(host, port) {
  const p = Number(port);
  if (!p || p === 22) return host;
  return `[${host}]:${p}`;
}

/**
 * 解析 known_hosts 内容
 * @param {string} content
 * @returns {Array<{hosts: string[], marker: string|null, keyType: string, keyData: Buffer}>}
 */
function parseKnownHosts(content) {
  const entries = [];
  if (typeof content !== "string") return entries;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const tokens = line.split(/\s+/);
    let marker = null;
    if (tokens[0].startsWith("@")) {
      marker = tokens.shift();
    }
    if (tokens.length < 3) continue;

    const hosts = tokens[0].split(",").filter(Boolean);
    const keyType = tokens[1];
    const keyData = Buffer.from(tokens[2], "base64");
    if (!hosts.length || !keyType || !keyData.length) continue;

    entries.push({ hosts, marker, keyType, keyData });
  }
  return entries;
}

function wildcardToRegExp(pattern) {
  let src = "";
  for (const ch of pattern) {
    if (ch === "*") src += ".*";
    else if (ch === "?") src += ".";
    else src += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + src + "$");
}

function hashedHostMatches(pattern, target) {
  const parts = pattern.split("|");
  if (parts.length < 4 || parts[1] !== "1") return false;
  const salt = Buffer.from(parts[2], "base64");
  const expected = Buffer.from(parts[3], "base64");
  if (!salt.length || expected.length !== 20) return false;
  const actual = crypto.createHmac("sha1", salt).update(target).digest();
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function hostPatternMatches(pattern, target) {
  if (pattern.startsWith("|")) return hashedHostMatches(pattern, target);
  const lowerPattern = pattern.toLowerCase();
  const lowerTarget = target.toLowerCase();
  if (!/[*?]/.test(lowerPattern)) return lowerPattern === lowerTarget;
  return wildcardToRegExp(lowerPattern).test(lowerTarget);
}

function entryMatchesHost(entry, target) {
  let matched = false;
  for (const pattern of entry.hosts) {
    if (pattern.startsWith("!")) {
      if (hostPatternMatches(pattern.slice(1), target)) return false;
    } else if (hostPatternMatches(pattern, target)) {
      matched = true;
    }
  }
  return matched;
}

function normalizeFingerprint(fp) {
  if (typeof fp !== "string") return "";
  let s = fp.trim();
  if (/^sha256:/i.test(s)) s = s.slice(7);
  return s.replace(/=+$/, "");
}

function loadKnownHosts(knownHostsPath) {
  if (!knownHostsPath) return [];
  try {
    return parseKnownHosts(fs.readFileSync(knownHostsPath, "utf8"));
  } catch (err) {
    // 文件不存在或不可读按无记录处理
    return [];
  }
}

/**
 * 创建主机密钥校验器
 * @param {{fingerprint?: string|null, insecure?: boolean, knownHostsPath?: string, host: string, port?: number}} opts
 * @returns {{hostVerifier: (keyBuf: Buffer) => boolean, result: () => {algorithm: string|null, fingerprint: string|null, trust: string|null, reason: string|null}}}
 */
function createHostVerifier({ fingerprint, insecure, knownHostsPath, host, port } = {}) {
  const pinned = typeof fingerprint === "string" && fingerprint.trim().length > 0 ? fingerprint.trim() : null;
  const expectedNorm = pinned ? normalizeFingerprint(pinned) : null;
  const target = hostString(host, port);
  const khPath = knownHostsPath || path.join(os.homedir(), ".ssh", "known_hosts");
  let entries = null;
  const state = { algorithm: null, fingerprint: null, trust: null, reason: null };

  function hostVerifier(keyBuf) {
    const algorithm = algorithmOf(keyBuf);
    const actual = fingerprintOf(keyBuf);
    state.algorithm = algorithm;
    state.fingerprint = actual;
    state.trust = "unknown";
    state.reason = null;

    if (expectedNorm !== null) {
      if (normalizeFingerprint(actual) === expectedNorm) {
        state.trust = "pinned";
        return true;
      }
      state.reason = `与 --ssh fingerprint 不匹配（期望 ${pinned}）`;
      return false;
    }

    if (insecure) {
      state.trust = "insecure";
      return true;
    }

    if (entries === null) entries = loadKnownHosts(khPath);
    // 匹配归一为小写：与 OpenSSH 客户端一致，哈希条目也大小写不敏感
    const matchTarget = target.toLowerCase();

    // @revoked 命中即拒绝，优先于同类型正常记录（OpenSSH 语义）
    const revoked = entries.some(
      (e) =>
        e.marker === "@revoked" &&
        e.keyType === algorithm &&
        entryMatchesHost(e, matchTarget) &&
        e.keyData.equals(keyBuf)
    );
    if (revoked) {
      state.reason = `主机密钥已被吊销（known_hosts 中 ${target} 标记了 @revoked）`;
      return false;
    }

    const records = entries.filter((e) => e.marker === null && entryMatchesHost(e, matchTarget));

    const sameType = records.filter((e) => e.keyType === algorithm);
    if (sameType.length > 0) {
      if (sameType.some((e) => e.keyData.equals(keyBuf))) {
        state.trust = "known";
        return true;
      }
      state.reason = `与 known_hosts 中 ${target} 的 ${algorithm} 记录不一致`;
      return false;
    }

    state.trust = records.length > 0 ? "other-type" : "unknown";
    return true;
  }

  function result() {
    return {
      algorithm: state.algorithm,
      fingerprint: state.fingerprint,
      trust: state.trust,
      reason: state.reason,
    };
  }

  return { hostVerifier, result };
}

module.exports = { fingerprintOf, algorithmOf, hostString, parseKnownHosts, createHostVerifier };
