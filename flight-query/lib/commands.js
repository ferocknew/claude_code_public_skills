/**
 * 命令实现层：参数校验、上游返回码解释、结果归一与表格渲染
 *
 * 测试通过 deps 注入替身：{ api, fs, merge, resolveCity, listCities, now }，缺省使用真实模块。
 *
 * 上游约定（均为真实请求实测）：
 * - queryType=1（航班号）成功 rt=4；queryType=2（航线）成功 rt=0。
 * - rt=2 无结果或参数无效：航线用 oq（形如 "上海|北京"）区分「某侧城市未识别」与「当日无航班」。
 * - rt=1001 参数错误：客户端已保证必填项非空，只剩日期超出可查范围（今天往前 4 天起）。
 * - rt=1002 无效航班号。
 *
 * 两个必须由客户端兜住的陷阱：
 * - 日期格式：2026/12/20 会被服务端静默接受并按该日返回数据，必须在发请求前严格校验并拒绝。
 * - 小写城市码：sha 会让 oq 回显「上海」但 flst 为空，城市必须先经 resolveCity 归一为城市码。
 *
 * 共享航班折叠的安全性：只隐藏 crrFno 能在本次结果集 fno 中找到的条目；
 * 承运航班不在结果集时必须保留，否则会丢数据。
 */

const defaultApi = require("./api");
const defaultFlightStats = require("./flightstats");
const defaultMerge = require("./merge");
const citiesModule = require("./cities");

const DATE_FORMAT_RE = /^\d{4}-\d{2}-\d{2}$/;
const FLIGHT_NO_RE = /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/;
const DATE_HINT = "日期格式应为 YYYY-MM-DD，例如 2026-12-25";
const FLIGHT_NO_HINT = "示例: MU5101";
const CITIES_HINT = "可用 node skill.js cities --query <关键词> 查看支持的城市";

function resolveDeps(deps) {
  const d = deps || {};
  return {
    api: d.api || defaultApi,
    fs: d.fs || defaultFlightStats,
    merge: d.merge || defaultMerge,
    resolveCity: d.resolveCity || citiesModule.resolveCity,
    listCities: d.listCities || citiesModule.listCities,
    now: d.now || (() => new Date()),
  };
}

// ===================== 时间与参数校验 =====================

function toDate(now) {
  if (typeof now === "function") return now();
  if (now instanceof Date) return now;
  if (now === undefined || now === null) return new Date();
  return new Date(now);
}

function todayShanghai(now) {
  const dt = toDate(now);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(dt);
  const pick = (type) => parts.find((p) => p.type === type).value;
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

function validateDate(input) {
  if (typeof input !== "string") {
    return { ok: false, error: "参数错误", message: `日期不能为空。${DATE_HINT}` };
  }
  // 不做 trim：契约要求严格匹配 YYYY-MM-DD，带空白视为格式错误
  const raw = input;
  if (!DATE_FORMAT_RE.test(raw)) {
    return { ok: false, error: "参数错误", message: `日期格式错误: ${input}。${DATE_HINT}` };
  }
  const [year, month, day] = raw.split("-").map(Number);
  // 用 UTC 构造后回读年月日比对，避免 new Date() 对 2026-02-30 这类日期的宽容进位
  const dt = new Date(0);
  dt.setUTCFullYear(year, month - 1, day);
  dt.setUTCHours(0, 0, 0, 0);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return { ok: false, error: "参数错误", message: `日期不存在: ${input}。${DATE_HINT}` };
  }
  // 不在这里预判可查下界（今天往前 4 天），交给上游 rt=1001，避免硬编码易变规则
  return { ok: true, date: raw };
}

function normalizeFlightNo(input) {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (!FLIGHT_NO_RE.test(cleaned)) return null;
  return cleaned;
}

// ===================== 归一化 =====================

function textOrNull(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeFlight(raw) {
  const r = raw || {};
  const crrFno = textOrNull(r.crrFno);
  const srak = textOrNull(r.srak);
  const color = numberOrNull(r.color);
  return {
    flightNo: textOrNull(r.fno),
    airline: {
      code: textOrNull(r.airlineCode),
      name: textOrNull(r.airlineName),
    },
    departure: {
      code: textOrNull(r.dcode),
      airport: textOrNull(r.dpName),
      terminal: textOrNull(r.dtname),
      time: textOrNull(r.dTime),
      estimatedTime: textOrNull(r.edTime),
      zone: textOrNull(r.depZone),
    },
    arrival: {
      code: textOrNull(r.acode),
      airport: textOrNull(r.apName),
      terminal: textOrNull(r.atname),
      time: textOrNull(r.aTime),
      zone: textOrNull(r.arrZone),
      dayInterval: numberOrNull(r.dayInterval),
      arriveDate: textOrNull(r.arriveDate),
    },
    status: srak,
    cancelled: color === 3 || srak === "航班取消",
    codeshare: crrFno
      ? { flightNo: crrFno, airline: textOrNull(r.crrAname) }
      : null,
    delayReason: textOrNull(r.delayRsn),
  };
}

// ===================== 结果封装与错误映射 =====================

function fail(error, message) {
  const data = { error, message };
  return { ok: false, data, output: JSON.stringify(data, null, 2) };
}

function showRaw(value) {
  return value === null || value === undefined || value === "" ? "缺失" : String(value);
}

function rangeMessage(date) {
  return `日期超出可查范围: ${date}。上游仅支持查询今天往前 4 天起的日期，请改用更近的日期`;
}

function mapFlightError(rt, rtmsg, date) {
  if (rt === 1001) return fail("参数错误", rangeMessage(date));
  if (rt === 1002) {
    return fail(
      "无效航班号",
      "航班号无效，请检查后重试（注意 MU510 这类短号可能是另一个真实航班）"
    );
  }
  if (rt === 2) return fail("无结果", `该航班在 ${date} 没有动态数据`);
  return fail("上游返回异常", `上游返回异常: rt=${showRaw(rt)}, rtmsg=${showRaw(rtmsg)}`);
}

function mapRouteError(rt, rtmsg, oq, date, from, to, fromInput, toInput) {
  if (rt === 1001) return fail("参数错误", rangeMessage(date));
  if (rt === 1002) return fail("无效航班号", "航班号无效，请检查后重试");
  if (rt === 2) {
    if (typeof oq === "string" && oq.includes("|")) {
      const parts = oq.split("|");
      const left = (parts[0] || "").trim();
      const right = (parts[1] || "").trim();
      if (left === "" || right === "") {
        const sides = [];
        if (left === "") sides.push(`出发城市「${fromInput}」`);
        if (right === "") sides.push(`到达城市「${toInput}」`);
        return fail("未知城市", `上游未识别${sides.join("、")}，${CITIES_HINT}`);
      }
    }
    return fail("无航班", `${from.name} → ${to.name} 在 ${date} 没有航班数据`);
  }
  return fail("上游返回异常", `上游返回异常: rt=${showRaw(rt)}, rtmsg=${showRaw(rtmsg)}`);
}

// ===================== 表格渲染（纯文本、无 ANSI 颜色，供 LLM 解析） =====================

const FLIGHT_HEADERS = ["航班号", "航司", "出发", "到达", "起飞", "降落", "状态"];

function charWidth(ch) {
  const code = ch.codePointAt(0);
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  ) {
    return 2;
  }
  return 1;
}

function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) width += charWidth(ch);
  return width;
}

function padRight(text, width) {
  const s = String(text);
  const gap = width - displayWidth(s);
  return gap > 0 ? s + " ".repeat(gap) : s;
}

function renderAlignedTable(headers, rows) {
  const widths = headers.map((header, idx) => {
    let w = displayWidth(header);
    for (const row of rows) {
      const cw = displayWidth(row[idx] == null ? "" : row[idx]);
      if (cw > w) w = cw;
    }
    return w;
  });
  const formatRow = (cells) =>
    cells
      .map((cell, idx) => padRight(cell == null ? "" : String(cell), widths[idx]))
      .join("  ")
      .replace(/ +$/, "");
  return [formatRow(headers), ...rows.map(formatRow)].join("\n");
}

function cellText(value) {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

function locationText(side) {
  const parts = [];
  if (side && side.code) parts.push(side.code);
  if (side && side.airport) parts.push(side.airport);
  if (side && side.terminal) parts.push(side.terminal);
  return parts.length ? parts.join(" ") : "-";
}

function flightRow(flight) {
  const flightNo = flight.flightNo || "-";
  const noCell = flight.codeshare && flight.codeshare.flightNo
    ? `${flightNo}（共享 ${flight.codeshare.flightNo}）`
    : flightNo;
  const airline = flight.airline
    ? (flight.airline.name || flight.airline.code || "-")
    : "-";
  return [
    noCell,
    airline,
    locationText(flight.departure),
    locationText(flight.arrival),
    cellText(flight.departure && flight.departure.time),
    cellText(flight.arrival && flight.arrival.time),
    cellText(flight.status),
  ];
}

function renderFlightTable(flights) {
  return renderAlignedTable(FLIGHT_HEADERS, flights.map(flightRow));
}

function renderRouteTable(data) {
  const lines = [renderFlightTable(data.flights)];
  if (data.codeshareHidden > 0) {
    lines.push(
      `共 ${data.total} 班，已折叠 ${data.codeshareHidden} 班共享航班（使用 --all 展开），当前显示 ${data.count} 班`
    );
  } else {
    lines.push(`共 ${data.count} 班`);
  }
  return lines.join("\n");
}

function renderCitiesTable(data) {
  const rows = data.cities.map((c) => [c.code, c.name]);
  return renderAlignedTable(["城市码", "城市名"], rows);
}

// ===================== FlightStats 明细块（纯文本、无 ANSI 颜色） =====================

function statsTimeText(side) {
  if (!side) return "缺失";
  const sched = showRaw(side.scheduled);
  const actual = side.actual;
  if (!actual) return `暂无记录（计划 ${sched}）`;
  // 只有 kind 为 actual 才标「实际」，其余（含 null）一律标「预计」
  const label = actual.kind === "actual" ? "实际" : "预计";
  return `${label} ${showRaw(actual.time)}（计划 ${sched}）`;
}

function statsDelayText(value) {
  return value === null || value === undefined ? "缺失" : `${value} 分钟`;
}

function statsConflictsText(conflicts) {
  if (!Array.isArray(conflicts) || conflicts.length === 0) return "无";
  return conflicts
    .map((c) => `${c.field}（携程: ${showRaw(c.ctrip)} / FlightStats: ${showRaw(c.flightstats)}）`)
    .join("；");
}

function renderFlightStatsBlock(data) {
  const sourceLabel =
    data.sources && data.sources.flightstats ? data.sources.flightstats : "未查询";
  const lines = [];
  for (const flight of data.flights) {
    const title = flight.flightNo || "航班";
    const fs = flight.flightstats;
    if (!fs) {
      lines.push(`FlightStats 明细（${title}）：${sourceLabel}`);
      continue;
    }
    const status = fs.status || {};
    const statusZh = status.zh || status.raw || "缺失";
    const statusRaw = status.raw && status.raw !== statusZh ? `（${status.raw}）` : "";
    const description = status.description ? `，${status.description}` : "";
    const dep = fs.departure || {};
    const arr = fs.arrival || {};
    const delay = fs.delay || {};
    lines.push(`FlightStats 明细（${title}）：`);
    lines.push(`  状态: ${statusZh}${statusRaw}${description}`);
    lines.push(`  起飞: ${statsTimeText(dep)}`);
    lines.push(`  降落: ${statsTimeText(arr)}`);
    lines.push(
      `  延误: 起飞 ${statsDelayText(delay.departure)} / 到达 ${statsDelayText(delay.arrival)}`
    );
    lines.push(`  登机口: 出发 ${showRaw(dep.gate)} / 到达 ${showRaw(arr.gate)}`);
    lines.push(`  行李转盘: ${showRaw(arr.baggage)}`);
    lines.push(`  机型: ${showRaw(fs.aircraft)}`);
    lines.push(`  时长: ${showRaw(fs.duration)}`);
    lines.push(`  最后更新: ${showRaw(status.lastUpdated)}`);
    lines.push(`  冲突: ${statsConflictsText(flight.conflicts)}`);
  }
  if (lines.length === 0) {
    lines.push(`FlightStats 明细：${sourceLabel}`);
  }
  return lines.join("\n");
}

function renderFlightTableWithStats(data) {
  return [renderFlightTable(data.flights), renderFlightStatsBlock(data)].join("\n");
}

function success(data, opts, type) {
  const o = opts || {};
  const useTable = !!o.table && !o.json;
  let output;
  if (!useTable) {
    output = JSON.stringify(data, null, 2);
  } else if (type === "cities") {
    output = renderCitiesTable(data);
  } else if (type === "route") {
    output = renderRouteTable(data);
  } else {
    output = renderFlightTableWithStats(data);
  }
  return { ok: true, data, output };
}

// ===================== 命令实现 =====================

function invalidFlightNoMessage(raw) {
  const shown = raw === null || raw === undefined ? "" : String(raw);
  if (shown.trim() === "") return `航班号不能为空，${FLIGHT_NO_HINT}`;
  return `无效的航班号: ${shown}，${FLIGHT_NO_HINT}`;
}

async function cmdFlight(opts, positional, deps) {
  const d = resolveDeps(deps);
  const o = opts || {};
  const dateInput = o.date === undefined ? todayShanghai(d.now()) : o.date;
  const dateCheck = validateDate(dateInput);
  if (!dateCheck.ok) return fail(dateCheck.error, dateCheck.message);
  const date = dateCheck.date;

  const rawNo = positional && positional[0];
  const flightNo = normalizeFlightNo(rawNo);
  if (!flightNo) return fail("参数错误", invalidFlightNoMessage(rawNo));

  const ctripPromise = d.api.queryFlight(flightNo, date);
  const fsPromise = o["ctrip-only"]
    ? Promise.resolve(null)
    : Promise.resolve()
        .then(() => d.fs.queryFlightStats(flightNo, date))
        .catch((err) => ({
          success: false,
          error: "请求失败",
          message: err && err.message ? err.message : String(err),
        }));
  const [res, fsRes] = await Promise.all([ctripPromise, fsPromise]);
  if (!res || res.success !== true) {
    return fail(
      res && res.error ? res.error : "请求失败",
      res && res.message ? res.message : "上游请求失败"
    );
  }
  const body = res.data || {};
  if (body.rt !== 4) {
    return mapFlightError(body.rt, body.rtmsg, date);
  }
  const rawList = Array.isArray(body.flst) ? body.flst : [];
  let flightstatsSource;
  if (rawList.length === 0) {
    if (fsRes === null) flightstatsSource = "未查询";
    else if (fsRes && fsRes.success === true) flightstatsSource = "ok";
    else flightstatsSource = fsRes && fsRes.error ? fsRes.error : "请求失败";
  }
  const flights = rawList.map((raw, idx) => {
    const flight = normalizeFlight(raw);
    const merged = d.merge.mergeFlight(flight, fsRes);
    if (idx === 0) flightstatsSource = merged.source.flightstats;
    return merged.flight;
  });
  const data = {
    query: { type: "flight", flightNo, date },
    count: flights.length,
    sources: { ctrip: true, flightstats: flightstatsSource },
    flights,
  };
  return success(data, o, "flight");
}

function normFlightKey(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim().toUpperCase().replace(/[\s-]+/g, "");
}

async function cmdRoute(opts, positional, deps) {
  const d = resolveDeps(deps);
  const o = opts || {};
  const dateInput = o.date === undefined ? todayShanghai(d.now()) : o.date;
  const dateCheck = validateDate(dateInput);
  if (!dateCheck.ok) return fail(dateCheck.error, dateCheck.message);
  const date = dateCheck.date;

  const fromInput = positional && positional[0];
  const toInput = positional && positional[1];
  const from = d.resolveCity(fromInput);
  if (!from.ok) return fail(from.error, from.message);
  const to = d.resolveCity(toInput);
  if (!to.ok) return fail(to.error, to.message);

  const res = await d.api.queryRoute(from.code, to.code, date);
  if (!res || res.success !== true) {
    return fail(
      res && res.error ? res.error : "请求失败",
      res && res.message ? res.message : "上游请求失败"
    );
  }
  const body = res.data || {};
  if (body.rt !== 0) {
    return mapRouteError(body.rt, body.rtmsg, body.oq, date, from, to, fromInput, toInput);
  }

  const rawList = Array.isArray(body.flst) ? body.flst : [];
  const total = rawList.length;
  let flights;
  let codeshareHidden;
  if (o.all) {
    flights = rawList.map(normalizeFlight);
    codeshareHidden = 0;
  } else {
    const fnoSet = new Set();
    for (const raw of rawList) {
      const key = normFlightKey(raw && raw.fno);
      if (key) fnoSet.add(key);
    }
    const kept = [];
    let hidden = 0;
    for (const raw of rawList) {
      const carrier = normFlightKey(raw && raw.crrFno);
      if (carrier && fnoSet.has(carrier)) {
        hidden++;
      } else {
        kept.push(raw);
      }
    }
    flights = kept.map(normalizeFlight);
    codeshareHidden = hidden;
  }

  const data = {
    query: {
      type: "route",
      date,
      from: { input: fromInput, code: from.code, name: from.name, source: from.source },
      to: { input: toInput, code: to.code, name: to.name, source: to.source },
    },
    total,
    count: flights.length,
    codeshareHidden,
    flights,
  };
  return success(data, o, "route");
}

function cmdCities(opts, positional, deps) {
  const d = resolveDeps(deps);
  const o = opts || {};
  const keyword = typeof o.query === "string" ? o.query.trim() : "";
  const cities = d.listCities({ query: keyword });
  const data = {
    query: { type: "cities", keyword: keyword === "" ? null : keyword },
    count: cities.length,
    cities,
  };
  return success(data, o, "cities");
}

module.exports = {
  todayShanghai,
  validateDate,
  normalizeFlightNo,
  normalizeFlight,
  cmdFlight,
  cmdRoute,
  cmdCities,
};
