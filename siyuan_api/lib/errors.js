/**
 * 错误处理
 */

const NETWORK_CODES = ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH"];

/**
 * 取 cause 的原因详情：优先 cause.message；AggregateError 拼接各子错误消息
 * （localhost 端口拒绝时 AggregateError.message 为空，只输出 "AggregateError" 会丢失子错误详情）
 * @param {*} cause - error.cause
 * @returns {string}
 */
function describeCause(cause) {
  if (cause.message) {
    return String(cause.message);
  }
  if (Array.isArray(cause.errors) && cause.errors.length > 0) {
    const details = cause.errors.map((e) => (e && e.message) || String(e));
    return [...new Set(details)].join("；");
  }
  return String(cause);
}

/**
 * 取 HTTP 状态码：优先 error.status（整数），否则取消息开头 "HTTP <三位数字>"；都没有返回 null
 * （不按消息子串匹配，避免块 ID 等文本里的 401/403/404 误判）
 * @param {Error} error - 错误对象
 * @param {string} msg - error.message
 * @returns {number|null}
 */
function getHttpStatus(error, msg) {
  if (Number.isInteger(error.status)) {
    return error.status;
  }
  const match = /^HTTP (\d{3})\b/.exec(msg);
  return match ? Number(match[1]) : null;
}

/**
 * 判断 cause 是否属于网络连接错误（含 AggregateError 中各子错误的 code）
 * @param {*} cause - error.cause
 * @returns {boolean}
 */
function isNetworkError(cause) {
  if (!cause) {
    return false;
  }
  if (NETWORK_CODES.includes(cause.code) || NETWORK_CODES.some((c) => String(cause.message || "").includes(c))) {
    return true;
  }
  const subErrors = Array.isArray(cause.errors) ? cause.errors : [];
  return subErrors.some((e) => e && NETWORK_CODES.includes(e.code));
}

/**
 * 处理错误并显示友好提示
 * @param {Error} error - 错误对象
 * @param {string} context - 错误上下文
 */
function handleError(error, context = "") {
  console.error(`❌ 错误: ${context}`);
  if (error) {
    console.error(error.message);
    // fetch 失败时真正的原因在 error.cause 中（如 connect ECONNREFUSED）
    if (error.cause) {
      console.error(`原因: ${describeCause(error.cause)}`);
    }
    // 请求地址只打印一次，供超时 / 404 / 思源 API 错误 / 非 JSON 响应等场景定位
    if (error.endpoint) {
      console.error(`   请求地址: ${error.endpoint}`);
    }
  }

  // 检查常见错误代码（只命中第一条）
  const msg = error ? error.message : "";
  const cause = error ? error.cause : null;
  const httpStatus = error && !error.isSiyuanError ? getHttpStatus(error, msg) : null;
  if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    const timeoutHint = typeof error.timeoutMs === "number" ? `（${error.timeoutMs} 毫秒）` : "";
    console.error(`\n💡 提示: 请求思源笔记超时${timeoutHint}`);
    console.error("   可设置环境变量 SIYUAN_TIMEOUT_MS（毫秒，正整数）调大超时后重试");
  } else if (httpStatus === 401 || httpStatus === 403) {
    console.error("\n💡 提示: 请检查 API Token 是否正确");
    console.error("   思源笔记 Token 获取: 设置 > 关于 > API Token");
  } else if (httpStatus === 404) {
    console.error("\n💡 提示: 请检查思源笔记服务地址与 API 路径是否正确");
  } else if (isNetworkError(cause)) {
    const baseUrl = (error && error.baseUrl) || process.env.SIYUAN_URL || "未配置";
    console.error("\n💡 提示: 无法连接到思源笔记服务器，请确认服务已启动");
    console.error(`   当前地址: ${baseUrl}`);
    console.error("   请检查 SIYUAN_URL 环境变量或同目录 .env 配置，也可用 --url 临时指定");
    console.error("   本机桌面端通常为 http://127.0.0.1:6806");
  } else if (error && error.name === "SyntaxError" && error.endpoint) {
    // 响应体解析失败（如网关返回 HTML 页面）；用户传入的 --attrs 等 JSON 参数不带 endpoint，不会命中
    console.error("\n💡 提示: 思源笔记返回的不是 JSON，请确认地址指向思源笔记服务本身（--url / SIYUAN_URL），而不是网关或网页");
  } else if (msg.includes("code: -1") || (error && error.isSiyuanError)) {
    console.error("\n💡 提示: 思源笔记 API 返回错误，请检查请求参数");
  }

  process.exit(1);
}

module.exports = {
  handleError
};
