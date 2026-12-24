/**
 * 携程航班动态接口传输层
 *
 * 只负责发请求与归一传输层失败，不解释业务返回码（rt / rtmsg 等交由上层处理）。
 * 上游接口无需认证：无 cookie、无签名头，省略 head 字段也可正常返回。
 */

const SKILL_VERSION = typeof __VERSION !== "undefined" ? __VERSION : "1.0.0-dev";

const ENDPOINT = "https://m.ctrip.com/restapi/soa2/14566/FlightVarListQuery";

const DEFAULT_TIMEOUT_MS = 30000;

function buildBody(payload) {
  const p = payload || {};
  return {
    token: null,
    dCode: p.dCode == null ? "" : p.dCode,
    aCode: p.aCode == null ? "" : p.aCode,
    queryType: p.queryType == null ? 1 : p.queryType,
    flightNo: p.flightNo == null ? "" : p.flightNo,
    srchDate: p.srchDate == null ? "" : p.srchDate,
    extparam: p.extparam == null ? "" : p.extparam,
  };
}

function isTimeoutError(err) {
  if (!err) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  // Node 18 undici 会把超时包装进 TypeError("fetch failed") 的 cause
  const cause = err.cause;
  return !!(cause && (cause.name === "TimeoutError" || cause.name === "AbortError"));
}

function upstreamErrorDetail(data) {
  const errors = data && data.ResponseStatus && data.ResponseStatus.Errors;
  if (Array.isArray(errors) && errors[0] && errors[0].Message) {
    return String(errors[0].Message);
  }
  return "";
}

async function query(payload, opts) {
  const options = opts || {};
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs == null ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  const endpoint = options.endpoint || ENDPOINT;

  const body = buildBody(payload);

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": `flight-query-skill/${SKILL_VERSION}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      return {
        success: false,
        error: "请求超时",
        message: `请求上游超时（${timeoutMs}ms）`,
      };
    }
    const reason = err && err.message ? err.message : String(err);
    return {
      success: false,
      error: "请求失败",
      message: `请求上游失败：${reason}`,
    };
  }

  let text;
  try {
    text = await res.text();
  } catch (err) {
    if (isTimeoutError(err)) {
      return {
        success: false,
        error: "请求超时",
        message: `读取上游响应超时（${timeoutMs}ms）`,
      };
    }
    const reason = err && err.message ? err.message : String(err);
    return {
      success: false,
      error: "请求失败",
      message: `读取上游响应失败：${reason}`,
    };
  }

  const ok = res.ok != null ? !!res.ok : res.status >= 200 && res.status < 300;

  let data;
  let parsed = false;
  try {
    data = JSON.parse(text);
    parsed = true;
  } catch (_) {
    // 非 JSON 响应在下面按 HTTP 状态分流
  }

  if (!ok) {
    const detail = parsed ? upstreamErrorDetail(data) : "";
    return {
      success: false,
      error: "上游拒绝",
      message: detail
        ? `上游返回 HTTP ${res.status}：${detail}`
        : `上游返回 HTTP ${res.status}`,
    };
  }

  // 上游对空 body 或坏 JSON 也返回 HTTP 200，必须检查 Ack 而非仅依赖 HTTP 状态
  if (!parsed) {
    return {
      success: false,
      error: "响应解析失败",
      message: "上游响应不是合法 JSON",
    };
  }

  if (data && data.ResponseStatus && data.ResponseStatus.Ack === "Failure") {
    const detail = upstreamErrorDetail(data);
    return {
      success: false,
      error: "上游拒绝",
      message: detail ? `上游拒绝请求：${detail}` : "上游拒绝请求",
    };
  }

  return { success: true, data };
}

function queryFlight(flightNo, date, opts) {
  return query(
    {
      queryType: 1,
      flightNo,
      dCode: "",
      aCode: "",
      srchDate: date,
    },
    opts
  );
}

function queryRoute(dCode, aCode, date, opts) {
  return query(
    {
      queryType: 2,
      flightNo: "",
      dCode,
      aCode,
      srchDate: date,
    },
    opts
  );
}

module.exports = {
  SKILL_VERSION,
  ENDPOINT,
  query,
  queryFlight,
  queryRoute,
};
