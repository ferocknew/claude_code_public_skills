/**
 * 思源笔记 REST API 客户端
 *
 * 思源笔记所有接口均为 POST，返回统一格式:
 * { code: 0, msg: "", data: ... }
 * code 非 0 为异常
 */

// Node.js 18+ 内置 fetch，无需 node-fetch
const fetch = globalThis.fetch;

// 默认请求超时（毫秒）
const DEFAULT_TIMEOUT_MS = 30000;
// AbortSignal.timeout 接受的毫秒数上界 2^31 - 1
const MAX_TIMEOUT_MS = 2147483647;

/**
 * 判断候选超时值是否有效（正整数且不超过 2^31 - 1）
 * 只接受数字与字符串候选，布尔、null、对象、数组一律无效
 * @param {any} value - 候选值（环境变量为字符串）
 * @returns {number|null} 有效时返回数字，否则 null
 */
function normalizeTimeoutMs(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(num) || num <= 0 || num > MAX_TIMEOUT_MS) return null;
  return num;
}

/**
 * 解析超时毫秒数，优先级：options.timeoutMs > SIYUAN_TIMEOUT_MS > 默认值
 * @param {number} overrideMs - options.timeoutMs
 * @returns {number}
 */
function getTimeoutMs(overrideMs) {
  return (
    normalizeTimeoutMs(overrideMs) ??
    normalizeTimeoutMs(process.env.SIYUAN_TIMEOUT_MS) ??
    DEFAULT_TIMEOUT_MS
  );
}

/**
 * 发送 POST 请求到思源笔记 API
 *
 * 抛出的错误均附带请求信息：endpoint、baseUrl、timeoutMs；
 * HTTP 非 2xx 时另带 error.status（数字状态码）
 * @param {string} url - 思源笔记基础 URL（如 http://127.0.0.1:6806）
 * @param {string} token - API Token
 * @param {string} apiPath - API 路径（如 /api/notebook/lsNotebooks）
 * @param {Object} params - 请求参数
 * @param {Object} options - 可选配置
 * @param {number} options.timeoutMs - 超时毫秒数，优先于环境变量 SIYUAN_TIMEOUT_MS
 * @returns {Promise<any>} data 字段内容
 * @throws {Error} HTTP 非 2xx（带 status）、响应体超时或流中断（保持原始错误类型）、
 *   响应体非 JSON（SyntaxError）、响应非 JSON 对象、思源 API 错误（isSiyuanError 为 true）
 */
async function siyuanPost(url, token, apiPath, params = {}, options = {}) {
  const endpoint = url.replace(/\/$/, "") + apiPath;
  const timeoutMs = getTimeoutMs(options.timeoutMs);

  // 所有抛出的错误都附带请求地址与超时信息，便于上层给出提示
  const attachRequestInfo = (error) => {
    error.endpoint = endpoint;
    error.baseUrl = url;
    error.timeoutMs = timeoutMs;
    return error;
  };

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Token ${token}`
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    // 超时与网络错误保持原始错误类型原样抛出（如 TimeoutError、cause.code）
    throw attachRequestInfo(error);
  }

  // 响应体阶段：读取/解析中的错误（超时、流中断、非 JSON）保持原始类型并附带请求信息
  try {
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}: ${await response.text()}`);
      error.status = response.status;
      throw error;
    }

    const result = await response.json();
    if (result === null || typeof result !== "object") {
      throw new Error("思源 API 响应不是 JSON 对象");
    }

    if (result.code !== 0) {
      const err = new Error(`思源 API 错误 (code: ${result.code}): ${result.msg}`);
      err.isSiyuanError = true;
      err.code = result.code;
      throw err;
    }

    return result.data;
  } catch (error) {
    throw attachRequestInfo(error);
  }
}

module.exports = {
  siyuanPost
};
