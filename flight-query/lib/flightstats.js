/**
 * FlightStats 网页数据源传输与归一
 *
 * 数据来源：https://www.flightstats.com/v2/flight-tracker/<2字航司码>/<4位航班号>?year=&month=&date=
 * 页面内嵌 `__NEXT_DATA__ = {...}`，航班数据路径为 props.initialState.flightTracker.flight。
 *
 * 实测结论：
 * - 诚实标识 user-agent（flight-query-skill/<版本>）返回 HTTP 200 且数据完整，无需伪装浏览器 UA；
 * - 不发 cookie、referer、origin 等任何凭据；
 * - 查不到的航班 flight 为空对象（state:"empty"）；
 * - 三字航司码在 flightTracker 中没有 flight 键（state:"missing"）。
 *
 * 时间字段不做时区换算：scheduled / actual.time 取机场当地时间字面值，
 * scheduledUTC / actual.timeUTC 原样透传上游 UTC 字符串。
 */

const SKILL_VERSION = typeof __VERSION !== "undefined" ? __VERSION : "1.0.0-dev";

const BASE = "https://www.flightstats.com";

const DEFAULT_TIMEOUT_MS = 20000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const NEXT_DATA_MARKER = "__NEXT_DATA__";

// ===================== 基础工具 =====================

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textOrNull(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}

function isValidDate(date) {
  if (typeof date !== "string") return false;
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  // 用 UTC 构造后回读年月日比对，避免 new Date() 对 2026-02-30 这类日期的宽容进位
  const dt = new Date(0);
  dt.setUTCFullYear(year, month - 1, day);
  dt.setUTCHours(0, 0, 0, 0);
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function isTimeoutError(err) {
  if (!err) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  // Node 18 undici 会把超时包装进 TypeError("fetch failed") 的 cause
  const cause = err.cause;
  return !!(cause && (cause.name === "TimeoutError" || cause.name === "AbortError"));
}

// ===================== URL 与航班号解析 =====================

function buildUrlWithBase(base, airline, number, date) {
  const root = String(base).replace(/\/+$/, "");
  const [year, month, day] = String(date).split("-");
  return `${root}/v2/flight-tracker/${airline}/${number}?year=${year}&month=${month}&date=${day}`;
}

function buildUrl(airline, number, date) {
  return buildUrlWithBase(BASE, airline, number, date);
}

/**
 * 拆分已归一化（大写、无分隔符）的航班号。
 * 航司码必须恰好 2 个字符，数字部分 1–4 位左补零到 4 位；失败返回 { ok:false, reason }。
 */
function splitFlightNo(flightNo) {
  if (typeof flightNo !== "string" || flightNo === "") {
    return { ok: false, reason: "航班号不能为空" };
  }
  const match = /^([A-Z0-9]{2})([0-9]{1,4})$/.exec(flightNo);
  // 航司码允许数字开头（如 9C、3U），但不能两位都是数字，避免把纯数字误拆成航班号
  if (match && /[A-Z]/.test(match[1])) {
    return {
      ok: true,
      airline: match[1],
      number: match[2].padStart(4, "0"),
    };
  }
  if (/^[A-Z]{2}[0-9]{1,4}[A-Z]+$/.test(flightNo)) {
    return {
      ok: false,
      reason: `FlightStats 不支持带字母后缀的航班号: ${flightNo}`,
    };
  }
  if (/^[A-Z]{3,}[0-9]{1,4}$/.test(flightNo)) {
    return {
      ok: false,
      reason: `FlightStats 仅支持 2 位航司码: ${flightNo}`,
    };
  }
  return { ok: false, reason: `航班号格式无效: ${flightNo}` };
}

// ===================== 页面数据提取 =====================

/**
 * 从页面 HTML 中定位 `__NEXT_DATA__ = ` 并用括号配对提取 JSON。
 * 括号配对感知字符串与转义；找不到标记、括号不配对或 JSON 非法时返回 null。
 */
function extractNextData(html) {
  if (typeof html !== "string") return null;

  let from = 0;
  while (true) {
    const markerIdx = html.indexOf(NEXT_DATA_MARKER, from);
    if (markerIdx === -1) return null;
    from = markerIdx + NEXT_DATA_MARKER.length;

    let i = from;
    while (i < html.length && /\s/.test(html[i])) i++;
    if (html[i] !== "=") continue;
    i++;
    while (i < html.length && /\s/.test(html[i])) i++;
    if (html[i] !== "{") continue;

    const start = i;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1));
          } catch (_) {
            return null;
          }
        }
      }
    }
    return null;
  }
}

/**
 * 从 __NEXT_DATA__ 中取航班对象。
 * flight 为空对象 → empty；键缺失或非对象 → missing。
 */
function pickFlight(nextData) {
  const root = isPlainObject(nextData) ? nextData : null;
  const props = root && isPlainObject(root.props) ? root.props : null;
  const initialState =
    props && isPlainObject(props.initialState) ? props.initialState : null;
  const flightTracker =
    initialState && isPlainObject(initialState.flightTracker)
      ? initialState.flightTracker
      : null;
  if (
    !flightTracker ||
    !Object.prototype.hasOwnProperty.call(flightTracker, "flight")
  ) {
    return { state: "missing" };
  }
  const flight = flightTracker.flight;
  if (!isPlainObject(flight)) return { state: "missing" };
  if (Object.keys(flight).length === 0) return { state: "empty" };
  return { state: "data", flight };
}

// ===================== 字段归一 =====================

/** 机场当地时间字面值："2026-12-24T08:00:00.000" → "2026-12-24 08:00:00"，不做时区换算。 */
function formatLocalDateTime(value) {
  const s = textOrNull(value);
  if (s === null) return null;
  return s.replace("T", " ").replace(/\.\d+$/, "");
}

function airportDatePrefix(airport) {
  const raw = textOrNull(airport && airport.date);
  if (raw === null) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return m ? m[1] : null;
}

function airportTimesPart(airport, key) {
  const times = isPlainObject(airport.times) ? airport.times : null;
  if (!times) return null;
  return isPlainObject(times[key]) ? times[key] : null;
}

function joinAirportDateAndTime(airport, time24) {
  const day = airportDatePrefix(airport);
  return day ? `${day} ${time24}` : time24;
}

function buildScheduled(airport, schedule, suffix) {
  const raw = textOrNull(schedule[`scheduled${suffix}`]);
  const utc = textOrNull(schedule[`scheduled${suffix}UTC`]);
  let scheduled = formatLocalDateTime(raw);
  if (scheduled === null) {
    const node = airportTimesPart(airport, "scheduled");
    const time24 = node ? textOrNull(node.time24) : null;
    if (time24) scheduled = joinAirportDateAndTime(airport, time24);
  }
  return { scheduled, scheduledUTC: utc };
}

function buildActual(airport, schedule, suffix) {
  const raw = textOrNull(schedule[`estimatedActual${suffix}`]);
  const utc = textOrNull(schedule[`estimatedActual${suffix}UTC`]);
  const title = textOrNull(schedule[`estimatedActual${suffix}Title`]);
  const runwayRaw = schedule[`estimatedActual${suffix}Runway`];

  let time = formatLocalDateTime(raw);
  let effectiveTitle = title;
  if (time === null) {
    const node = airportTimesPart(airport, "estimatedActual");
    if (node) {
      const time24 = textOrNull(node.time24);
      if (time24) time = joinAirportDateAndTime(airport, time24);
      if (effectiveTitle === null) effectiveTitle = textOrNull(node.title);
    }
  }

  if (time === null && utc === null && effectiveTitle === null) return null;
  return {
    time,
    timeUTC: utc,
    // 只有上游明确标注 Actual 才算实际时间，预估值一律标 estimated
    kind: effectiveTitle === "Actual" ? "actual" : "estimated",
    runway: runwayRaw === true,
  };
}

function buildAirportSide(airport, schedule, suffix, withBaggage) {
  const scheduled = buildScheduled(airport, schedule, suffix);
  const actual = buildActual(airport, schedule, suffix);
  const side = {
    iata: textOrNull(airport.iata) || textOrNull(airport.fs),
    name: textOrNull(airport.name),
    terminal: textOrNull(airport.terminal),
    gate: textOrNull(airport.gate),
  };
  if (withBaggage) side.baggage = textOrNull(airport.baggage);
  side.timeZone = textOrNull(airport.timeZoneRegionName);
  side.scheduled = scheduled.scheduled;
  side.scheduledUTC = scheduled.scheduledUTC;
  side.actual = actual;
  return side;
}

function delayMinutes(statusObj, side) {
  const delay = isPlainObject(statusObj.delay) ? statusObj.delay : null;
  const part = delay && isPlainObject(delay[side]) ? delay[side] : null;
  if (!part) return null;
  const raw = part.minutes;
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") {
    return null;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function pickAircraft(additional) {
  const equipment = isPlainObject(additional.equipment)
    ? additional.equipment
    : null;
  if (!equipment) return null;
  return textOrNull(equipment.name) || textOrNull(equipment.iata);
}

function carrierLabel(value) {
  if (typeof value === "string") return textOrNull(value);
  if (!isPlainObject(value)) return null;
  return textOrNull(value.name) || textOrNull(value.fs) || textOrNull(value.iata);
}

function pickOperatedBy(flight) {
  for (const candidate of [
    flight.operatedBy,
    flight.operatingCarrier,
    flight.operator,
  ]) {
    const label = carrierLabel(candidate);
    if (label) return label;
  }
  return carrierLabel(flight.carrier);
}

function normalizeCodeshares(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!isPlainObject(item)) continue;
    const fs = textOrNull(item.fs);
    const number = textOrNull(item.flightNumber);
    if (fs && number) out.push(`${fs}${number}`);
  }
  return out;
}

function normalizeFlightStats(flight) {
  const f = isPlainObject(flight) ? flight : {};
  const schedule = isPlainObject(f.schedule) ? f.schedule : {};
  const statusObj = isPlainObject(f.status) ? f.status : {};
  const depAirport = isPlainObject(f.departureAirport)
    ? f.departureAirport
    : {};
  const arrAirport = isPlainObject(f.arrivalAirport)
    ? f.arrivalAirport
    : {};
  const note = isPlainObject(f.flightNote) ? f.flightNote : {};
  const additional = isPlainObject(f.additionalFlightInfo)
    ? f.additionalFlightInfo
    : {};

  return {
    status: {
      raw: textOrNull(statusObj.status),
      description: textOrNull(statusObj.statusDescription),
      cancelled:
        textOrNull(statusObj.status) === "Cancelled" || note.canceled === true,
      diverted: statusObj.diverted === true,
      lastUpdated: textOrNull(statusObj.lastUpdatedText),
    },
    departure: buildAirportSide(depAirport, schedule, "Departure", false),
    arrival: buildAirportSide(arrAirport, schedule, "Arrival", true),
    delay: {
      departure: delayMinutes(statusObj, "departure"),
      arrival: delayMinutes(statusObj, "arrival"),
    },
    aircraft: pickAircraft(additional),
    duration: textOrNull(additional.flightDuration),
    operatedBy: pickOperatedBy(f),
    codeshares: normalizeCodeshares(f.codeshares),
  };
}

// ===================== 查询入口 =====================

async function queryFlightStats(flightNo, date, opts) {
  const options = opts || {};
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs =
    options.timeoutMs == null ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  const baseUrl = options.baseUrl || BASE;

  const split = splitFlightNo(flightNo);
  if (!split.ok) {
    return { success: false, error: "参数错误", message: split.reason };
  }
  if (!isValidDate(date)) {
    return {
      success: false,
      error: "参数错误",
      message: `日期格式应为 YYYY-MM-DD 且为有效日期: ${
        date === null || date === undefined ? "" : date
      }`,
    };
  }

  const url = buildUrlWithBase(baseUrl, split.airline, split.number, date);

  let res;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: {
        "user-agent": `flight-query-skill/${SKILL_VERSION}`,
        accept: "text/html",
        "accept-language": "en-US",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      return {
        success: false,
        error: "请求超时",
        message: `请求 FlightStats 超时（${timeoutMs}ms）`,
      };
    }
    const reason = err && err.message ? err.message : String(err);
    return {
      success: false,
      error: "请求失败",
      message: `请求 FlightStats 失败：${reason}`,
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
        message: `读取 FlightStats 响应超时（${timeoutMs}ms）`,
      };
    }
    const reason = err && err.message ? err.message : String(err);
    return {
      success: false,
      error: "请求失败",
      message: `读取 FlightStats 响应失败：${reason}`,
    };
  }

  const ok = res.ok != null ? !!res.ok : res.status >= 200 && res.status < 300;
  if (!ok) {
    return {
      success: false,
      error: "上游拒绝",
      message: `FlightStats 返回 HTTP ${res.status}`,
    };
  }

  const nextData = extractNextData(text);
  if (!nextData) {
    return {
      success: false,
      error: "响应解析失败",
      message: "未能从 FlightStats 页面提取 __NEXT_DATA__",
    };
  }

  const picked = pickFlight(nextData);
  if (picked.state === "empty") {
    return {
      success: false,
      error: "无数据",
      message: "FlightStats 未查到该航班数据",
    };
  }
  if (picked.state === "missing") {
    return {
      success: false,
      error: "无数据",
      message: "FlightStats 响应中缺少航班数据",
    };
  }

  try {
    return { success: true, data: normalizeFlightStats(picked.flight) };
  } catch (err) {
    const reason = err && err.message ? err.message : String(err);
    return {
      success: false,
      error: "响应解析失败",
      message: `解析 FlightStats 航班数据失败：${reason}`,
    };
  }
}

module.exports = {
  SKILL_VERSION,
  BASE,
  DEFAULT_TIMEOUT_MS,
  buildUrl,
  splitFlightNo,
  extractNextData,
  pickFlight,
  normalizeFlightStats,
  queryFlightStats,
};
