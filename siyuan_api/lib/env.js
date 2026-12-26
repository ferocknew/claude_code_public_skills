/**
 * 环境配置模块
 * 负责加载 .env 文件和解析 URL/Token 参数
 *
 * 思源笔记:
 * - 地址: 无默认值；本机桌面端通常为 http://127.0.0.1:6806
 * - 认证: Authorization: Token xxx
 * - Token 在 设置 > 关于 中查看
 */

const fs = require("fs");
const path = require("path");

/**
 * 解析 .env 中的取值
 * - 两端被同一种引号成对包裹：去掉这一对引号，内容原样保留（不处理转义，行内 # 保留）
 * - 未加引号：去掉第一个「空白 + #」起的行内注释（# 前无空白不算注释）
 * @param {string} raw - = 右侧的原始文本
 * @returns {string} 解析后的值
 */
function parseEnvValue(raw) {
  const val = raw.trim();
  const first = val[0];
  if (val.length >= 2 && (first === '"' || first === "'") && val[val.length - 1] === first) {
    return val.slice(1, -1);
  }
  return val.replace(/\s+#.*$/, "").trim();
}

/**
 * 加载 .env 文件，已设置的环境变量优先，不覆盖
 * @param {string} envPath - .env 文件路径
 */
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const envContent = fs.readFileSync(envPath, "utf-8");
  envContent.split("\n").forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx < 1) return;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = parseEnvValue(trimmed.slice(eqIdx + 1));
    if (!process.env[key]) process.env[key] = val;
  });
}

// 定位 .env 文件
// - 打包后 skill.js: __dirname 就是 skill 根目录，直接 .env
// - 源码 run.js: __dirname 是 lib/，需要 ../.env
const envPath = fs.existsSync(path.join(__dirname, ".env"))
  ? path.join(__dirname, ".env")
  : path.join(__dirname, "..", ".env");
loadEnvFile(envPath);

/**
 * 解析 URL/Token 配置，位置参数原样透传
 *
 * 优先级: options.url / options.token（命令行） > 环境变量 > .env
 *
 * @param {string[]} positional - 解析后的位置参数
 * @param {{ url?: string, token?: string }} options - 命令行选项
 * @returns {{ url: string, token: string, args: string[] }}
 */
function resolve(positional, options = {}) {
  const url = options.url || process.env.SIYUAN_URL || "";
  const token = options.token || process.env.SIYUAN_API_TOKEN || process.env.SIYUAN_TOKEN || "";
  const args = [...positional];

  return { url, token, args };
}

module.exports = { resolve, loadEnvFile };
