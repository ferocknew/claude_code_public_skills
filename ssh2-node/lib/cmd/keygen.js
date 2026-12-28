/**
 * keygen 子命令：生成本地 SSH 密钥对（纯本地操作，不需连接）
 *
 * 用法:
 *   node skill.js keygen --type ed25519 [--out ~/.ssh/id_ed25519] [--comment "me@host"] [--passphrase xxx]
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { utils } = require("ssh2");
const { handleError } = require("../errors");
const { expandHomePath } = require("../ssh");

/**
 * @param {string[]} args
 * @param {Object} options
 */
async function cmdKeygen(args, options) {
  const type = (options.type || "ed25519").toLowerCase();
  const supported = ["ed25519", "ecdsa", "rsa"];

  if (!supported.includes(type)) {
    handleError(
      new Error(`不支持的密钥类型: ${type}`),
      `支持的类型: ${supported.join(", ")}`,
      2
    );
    return;
  }

  const defaultOut = path.join(os.homedir(), ".ssh", `id_${type}`);
  // 只认非空字符串的 --out；`--out` 未带值或空串按未指定处理
  const explicitOut = typeof options.out === "string" && options.out.length > 0 ? options.out : null;
  let outPath;
  try {
    outPath = expandHomePath(explicitOut || defaultOut);
  } catch (e) {
    handleError(e, "keygen 参数错误", 2);
    return;
  }

  // 覆盖必须显式指定 --out，避免误覆写默认私钥
  if (options.force && !explicitOut) {
    handleError(
      new Error("--force 必须同时显式指定 --out，避免覆盖默认私钥"),
      "keygen 参数错误",
      2
    );
    return;
  }

  // 防止覆盖已有私钥或公钥
  if (!options.force) {
    if (fs.existsSync(outPath)) {
      handleError(
        new Error(`私钥文件已存在: ${outPath}`),
        "为避免覆盖，请指定其他 --out 或加 --force",
        2
      );
      return;
    }
    const pubPath = `${outPath}.pub`;
    if (fs.existsSync(pubPath)) {
      handleError(
        new Error(`公钥文件已存在: ${pubPath}`),
        "为避免覆盖，请指定其他 --out 或加 --force",
        2
      );
      return;
    }
  }

  const keyOpts = { comment: options.comment || `ssh2-node@${os.hostname()}` };
  if (type === "rsa") {
    const rawBits = options.bits === undefined ? "4096" : options.bits;
    const bitsText = String(rawBits);
    const bitsValid =
      typeof rawBits === "number"
        ? Number.isInteger(rawBits) && rawBits >= 2048
        : typeof rawBits === "string" && /^\d+$/.test(rawBits) && parseInt(rawBits, 10) >= 2048;
    if (!bitsValid) {
      handleError(
        new Error(`RSA 密钥位数无效: ${bitsText}（应不小于 2048）`),
        "keygen 参数错误",
        2
      );
      return;
    }
    keyOpts.bits = parseInt(bitsText, 10);
  }
  if (type === "ecdsa") {
    const rawBits = options.bits === undefined ? "256" : options.bits;
    const bitsText = String(rawBits);
    const validEcdsaBits = [256, 384, 521];
    const bitsValid =
      typeof rawBits === "number"
        ? validEcdsaBits.includes(rawBits)
        : typeof rawBits === "string" &&
          /^\d+$/.test(rawBits) &&
          validEcdsaBits.includes(parseInt(rawBits, 10));
    if (!bitsValid) {
      handleError(
        new Error(`ECDSA 位数无效: ${bitsText}（应为 256、384 或 521）`),
        "keygen 参数错误",
        2
      );
      return;
    }
    keyOpts.bits = parseInt(bitsText, 10);
  }
  if (options.passphrase) {
    keyOpts.passphrase = options.passphrase;
    keyOpts.cipher = options.cipher || "aes256-cbc";
  }

  try {
    const keys = await new Promise((resolve, reject) => {
      utils.generateKeyPair(type, keyOpts, (err, k) => (err ? reject(err) : resolve(k)));
    });

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, keys.private, { mode: 0o600 });
    // writeFileSync 的 mode 只在新建文件时生效，覆盖旧文件后需显式收紧权限
    if (process.platform !== "win32") fs.chmodSync(outPath, 0o600);
    fs.writeFileSync(`${outPath}.pub`, keys.public, { mode: 0o644 });

    console.log(
      JSON.stringify(
        {
          type,
          privateKey: outPath,
          publicKey: `${outPath}.pub`,
          comment: keyOpts.comment,
          encrypted: !!options.passphrase,
        },
        null,
        2
      )
    );
  } catch (e) {
    handleError(e, "生成密钥对失败");
  }
}

module.exports = { cmdKeygen };
