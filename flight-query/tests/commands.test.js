/**
 * lib/commands.js 单元测试
 * 全部通过 deps 注入替身，不发真实网络请求。
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  todayShanghai,
  validateDate,
  normalizeFlightNo,
  normalizeFlight,
  cmdFlight,
  cmdRoute,
  cmdCities,
} = require("../lib/commands");

function rawFlight(overrides) {
  const base = {
    fno: "MU5101",
    airlineCode: "MU",
    airlineName: "东方航空",
    dcode: "SHA",
    dpName: "虹桥机场",
    dtname: "T2",
    dTime: "2026-12-25 08:00:00",
    edTime: "2026-12-25 08:08:00",
    depZone: "8.00",
    acode: "PEK",
    apName: "首都机场",
    atname: "T2",
    aTime: "2026-12-25 10:15:00",
    arrZone: "8.00",
    dayInterval: 0,
    arriveDate: null,
    srak: "航班计划",
    color: 1,
    crrFno: "",
    crrAname: null,
    delayRsn: null,
  };
  return Object.assign(base, overrides || {});
}

function fsSuccessData() {
  return {
    status: {
      raw: "Arrived",
      description: "On time",
      cancelled: false,
      diverted: false,
      lastUpdated: "2026-12-25 10:30:00",
    },
    departure: {
      iata: "SHA",
      name: "Shanghai Hongqiao",
      terminal: "T2",
      gate: "59",
      timeZone: "Asia/Shanghai",
      scheduled: "2026-12-25 08:00:00",
      scheduledUTC: "2026-12-25T00:00:00.000Z",
      actual: {
        time: "2026-12-25 08:05:00",
        timeUTC: "2026-12-25T00:05:00.000Z",
        kind: "actual",
        runway: false,
      },
    },
    arrival: {
      iata: "PEK",
      name: "Beijing Capital",
      terminal: "T2",
      gate: "12",
      baggage: "13",
      timeZone: "Asia/Shanghai",
      scheduled: "2026-12-25 10:15:00",
      scheduledUTC: "2026-12-25T02:15:00.000Z",
      actual: {
        time: "2026-12-25 10:10:00",
        timeUTC: "2026-12-25T02:10:00.000Z",
        kind: "actual",
        runway: false,
      },
    },
    delay: { departure: 5, arrival: 0 },
    aircraft: "Boeing 737-800",
    duration: "2h 15m",
    operatedBy: "China Eastern Airlines",
    codeshares: ["CA8322"],
  };
}

function fakeDeps(overrides) {
  const o = overrides || {};
  const calls = { flight: [], route: [], fs: [] };
  const api = o.api || {
    queryFlight: async (flightNo, date) => {
      calls.flight.push({ flightNo, date });
      return {
        success: true,
        data: { rt: 4, rtmsg: "服务请求成功", oq: flightNo, flst: [rawFlight()] },
      };
    },
    queryRoute: async (dCode, aCode, date) => {
      calls.route.push({ dCode, aCode, date });
      return {
        success: true,
        data: { rt: 0, rtmsg: "服务请求成功", oq: "上海|北京", flst: [rawFlight()] },
      };
    },
  };
  const fs = o.fs || {
    queryFlightStats: async (flightNo, date) => {
      calls.fs.push({ flightNo, date });
      return { success: false, error: "无数据", message: "FlightStats 未查到该航班数据" };
    },
  };
  const merge = o.merge || require("../lib/merge");
  return {
    deps: {
      api,
      fs,
      merge,
      now: o.now || (() => new Date("2026-12-24T04:00:00Z")),
      resolveCity: o.resolveCity,
      listCities: o.listCities,
    },
    calls,
  };
}

// ===================== todayShanghai =====================

test("todayShanghai：按 Asia/Shanghai 时区返回 YYYY-MM-DD（UTC 16:30 已跨日）", () => {
  assert.equal(todayShanghai(new Date("2026-12-24T16:30:00Z")), "2026-12-25");
  assert.equal(todayShanghai(() => new Date("2026-12-24T15:59:59Z")), "2026-12-24");
});

test("todayShanghai：缺省参数返回当前上海日期格式", () => {
  assert.match(todayShanghai(), /^\d{4}-\d{2}-\d{2}$/);
});

// ===================== validateDate =====================

test("validateDate：合法日期通过", () => {
  for (const d of ["2026-12-25", "2026-02-28", "2028-02-29", "2026-12-31"]) {
    const r = validateDate(d);
    assert.equal(r.ok, true);
    assert.equal(r.date, d);
  }
});

test("validateDate：格式非法与不存在的日历日全部拒绝", () => {
  const bad = [
    "2026/12/20",
    "2026-2-5",
    "20261220",
    "abc",
    "",
    "   ",
    "2026-12-32",
    "2026-13-45",
    "2026-02-30",
    "2025-02-29",
    "2026-12-25 ",
  ];
  for (const d of bad) {
    const r = validateDate(d);
    assert.equal(r.ok, false, `应拒绝: ${JSON.stringify(d)}`);
    assert.equal(r.error, "参数错误");
    assert.match(r.message, /YYYY-MM-DD/);
  }
  for (const v of [null, undefined, 20261225, {}]) {
    const r = validateDate(v);
    assert.equal(r.ok, false);
    assert.equal(r.error, "参数错误");
  }
});

test("validateDate：不做客户端范围预判，早于今天 4 天的合法日期放行", () => {
  assert.equal(validateDate("2020-01-01").ok, true);
});

// ===================== normalizeFlightNo =====================

test("normalizeFlightNo：大小写、连字符、空格、首尾空格均归一", () => {
  for (const input of ["mu5101", "MU-5101", "MU 5101", " mu5101 ", "Mu-5101"]) {
    assert.equal(normalizeFlightNo(input), "MU5101");
  }
  assert.equal(normalizeFlightNo("CA1831"), "CA1831");
  assert.equal(normalizeFlightNo("CZ327"), "CZ327");
  assert.equal(normalizeFlightNo("MU510"), "MU510");
  assert.equal(normalizeFlightNo("CA1831A"), "CA1831A");
});

test("normalizeFlightNo：不符合规则返回 null，不做前缀补全", () => {
  for (const input of ["", "   ", "MU51012345", "9C", "1", "MU", "MU-", "MU5101!", null, undefined, 123]) {
    assert.equal(normalizeFlightNo(input), null, `应返回 null: ${JSON.stringify(input)}`);
  }
});

// ===================== normalizeFlight =====================

test("normalizeFlight：字段映射与默认值", () => {
  const f = normalizeFlight(rawFlight());
  assert.deepEqual(f, {
    flightNo: "MU5101",
    airline: { code: "MU", name: "东方航空" },
    departure: {
      code: "SHA",
      airport: "虹桥机场",
      terminal: "T2",
      time: "2026-12-25 08:00:00",
      estimatedTime: "2026-12-25 08:08:00",
      zone: "8.00",
    },
    arrival: {
      code: "PEK",
      airport: "首都机场",
      terminal: "T2",
      time: "2026-12-25 10:15:00",
      zone: "8.00",
      dayInterval: 0,
      arriveDate: null,
    },
    status: "航班计划",
    cancelled: false,
    codeshare: null,
    delayReason: null,
  });
});

test("normalizeFlight：cancelled 由 color=3 或 srak=航班取消 推导", () => {
  assert.equal(normalizeFlight(rawFlight({ color: 3, srak: "航班取消" })).cancelled, true);
  assert.equal(normalizeFlight(rawFlight({ color: 1, srak: "航班取消" })).cancelled, true);
  assert.equal(normalizeFlight(rawFlight({ color: 3, srak: "航班计划" })).cancelled, true);
  assert.equal(normalizeFlight(rawFlight({ color: 1, srak: "正在登机" })).cancelled, false);
});

test("normalizeFlight：codeshare 有/无、delayReason、缺失字段为 null", () => {
  const cs = normalizeFlight(rawFlight({ crrFno: "CA8322", crrAname: "中国国际航空" }));
  assert.deepEqual(cs.codeshare, { flightNo: "CA8322", airline: "中国国际航空" });

  const d = normalizeFlight(rawFlight({ delayRsn: "天气原因" }));
  assert.equal(d.delayReason, "天气原因");

  const missing = normalizeFlight({
    fno: "MU5101",
    dtname: "",
    atname: null,
    crrFno: null,
    delayRsn: "",
  });
  assert.equal(missing.departure.terminal, null);
  assert.equal(missing.arrival.terminal, null);
  assert.equal(missing.codeshare, null);
  assert.equal(missing.delayReason, null);
  assert.equal(missing.departure.airport, null);
  assert.equal(missing.airline.name, null);
  assert.equal(missing.departure.estimatedTime, null);
});

test("normalizeFlight：跨日航班 dayInterval 与 arriveDate", () => {
  const f = normalizeFlight(
    rawFlight({ dayInterval: 1, arriveDate: "12-26 周六", arrZone: "-8.00" })
  );
  assert.equal(f.arrival.dayInterval, 1);
  assert.equal(f.arrival.arriveDate, "12-26 周六");
  assert.equal(f.arrival.zone, "-8.00");
});

// ===================== cmdFlight =====================

test("cmdFlight：成功路径 data 结构与默认日期", async () => {
  const { deps, calls } = fakeDeps();
  const r = await cmdFlight({}, ["mu5101"], deps);
  assert.equal(r.ok, true);
  assert.equal(calls.flight.length, 1);
  assert.deepEqual(calls.flight[0], { flightNo: "MU5101", date: "2026-12-24" });
  assert.deepEqual(r.data.query, { type: "flight", flightNo: "MU5101", date: "2026-12-24" });
  assert.equal(r.data.count, 1);
  assert.equal(r.data.flights.length, 1);
  assert.equal(r.data.flights[0].flightNo, "MU5101");
  assert.deepEqual(JSON.parse(r.output), r.data);
});

test("cmdFlight：指定日期生效", async () => {
  const { deps, calls } = fakeDeps();
  const r = await cmdFlight({ date: "2026-12-25" }, ["CA1831"], deps);
  assert.equal(r.ok, true);
  assert.equal(calls.flight[0].date, "2026-12-25");
  assert.equal(r.data.query.date, "2026-12-25");
});

test("cmdFlight：日期非法时不调用 api", async () => {
  const { deps, calls } = fakeDeps();
  for (const date of ["2026/12/20", "2026-2-5", "2026-12-32", "abc"]) {
    const r = await cmdFlight({ date }, ["MU5101"], deps);
    assert.equal(r.ok, false);
    assert.equal(r.data.error, "参数错误");
    assert.deepEqual(JSON.parse(r.output), r.data);
  }
  assert.equal(calls.flight.length, 0);
});

test("cmdFlight：航班号非法时不调用 api", async () => {
  const { deps, calls } = fakeDeps();
  for (const no of ["", "MU51012345", "9C"]) {
    const r = await cmdFlight({ date: "2026-12-25" }, [no], deps);
    assert.equal(r.ok, false);
    assert.equal(r.data.error, "参数错误");
  }
  assert.equal(calls.flight.length, 0);
});

test("cmdFlight：rt=1002 → 无效航班号", async () => {
  const { deps } = fakeDeps({
    api: {
      queryFlight: async () => ({
        success: true,
        data: { rt: 1002, rtmsg: "航班号无效", flst: [] },
      }),
    },
  });
  const r = await cmdFlight({ date: "2026-12-25" }, ["CA1831A"], deps);
  assert.equal(r.ok, false);
  assert.equal(r.data.error, "无效航班号");
  assert.match(r.data.message, /MU510/);
  assert.deepEqual(JSON.parse(r.output), r.data);
});

test("cmdFlight：rt=1001 → 参数错误（日期超出可查范围）", async () => {
  const { deps } = fakeDeps({
    api: {
      queryFlight: async () => ({
        success: true,
        data: { rt: 1001, rtmsg: "参数错误", flst: [] },
      }),
    },
  });
  const r = await cmdFlight({ date: "2026-12-19" }, ["MU5101"], deps);
  assert.equal(r.ok, false);
  assert.equal(r.data.error, "参数错误");
  assert.match(r.data.message, /4 天/);
});

test("cmdFlight：rt=2 → 无结果", async () => {
  const { deps } = fakeDeps({
    api: {
      queryFlight: async () => ({ success: true, data: { rt: 2, rtmsg: "无数据", flst: [] } }),
    },
  });
  const r = await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps);
  assert.equal(r.ok, false);
  assert.equal(r.data.error, "无结果");
});

test("cmdFlight：未知 rt 与 rt 缺失 → 上游返回异常，带 rt 与 rtmsg 原文", async () => {
  for (const data of [{ rt: 999, rtmsg: "奇怪错误", flst: [] }, { rtmsg: "没有rt" }, {}]) {
    const { deps } = fakeDeps({
      api: { queryFlight: async () => ({ success: true, data }) },
    });
    const r = await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps);
    assert.equal(r.ok, false);
    assert.equal(r.data.error, "上游返回异常");
    assert.ok(r.data.message.includes(`rt=${data.rt === undefined ? "缺失" : data.rt}`));
    assert.ok(r.data.message.includes(`rtmsg=${data.rtmsg === undefined ? "缺失" : data.rtmsg}`));
  }
});

test("cmdFlight：api 返回 success:false 时透传 error 与 message", async () => {
  const { deps } = fakeDeps({
    api: {
      queryFlight: async () => ({
        success: false,
        error: "请求超时",
        message: "请求上游超时（30000ms）",
      }),
    },
  });
  const r = await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps);
  assert.equal(r.ok, false);
  assert.deepEqual(r.data, { error: "请求超时", message: "请求上游超时（30000ms）" });
});

// ===================== cmdFlight 双数据源 =====================

test("cmdFlight：双查成功，sources 标明两源状态且 flight 带 flightstats 与 conflicts", async () => {
  const { deps, calls } = fakeDeps({
    fs: {
      queryFlightStats: async (flightNo, date) => {
        calls.fs.push({ flightNo, date });
        return { success: true, data: fsSuccessData() };
      },
    },
  });
  const r = await cmdFlight({ date: "2026-12-25" }, ["mu5101"], deps);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.sources, { ctrip: true, flightstats: "ok" });
  assert.equal(calls.fs.length, 1);
  assert.deepEqual(calls.fs[0], { flightNo: "MU5101", date: "2026-12-25" });
  const flight = r.data.flights[0];
  assert.ok(flight.flightstats);
  assert.equal(flight.flightstats.status.zh, "航班到达");
  assert.equal(flight.flightstats.departure.name, "虹桥机场");
  assert.equal(flight.flightstats.departure.gate, "59");
  assert.equal(flight.flightstats.arrival.baggage, "13");
  assert.ok(Array.isArray(flight.conflicts));
  assert.equal(flight.conflicts.length, 1);
  assert.equal(flight.conflicts[0].field, "status");
  // 携程字段不被覆盖
  assert.equal(flight.status, "航班计划");
  assert.deepEqual(JSON.parse(r.output), r.data);
});

test("cmdFlight：FlightStats 失败仍返回携程结果，sources 写明原因", async () => {
  const { deps } = fakeDeps({
    fs: {
      queryFlightStats: async () => ({
        success: false,
        error: "请求超时",
        message: "请求 FlightStats 超时（20000ms）",
      }),
    },
  });
  const r = await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.sources, { ctrip: true, flightstats: "请求超时" });
  assert.equal(r.data.count, 1);
  assert.equal(r.data.flights[0].flightstats, null);
  assert.deepEqual(r.data.flights[0].conflicts, []);
  assert.equal(r.data.flights[0].status, "航班计划");
  assert.deepEqual(JSON.parse(r.output), r.data);
});

test("cmdFlight：FlightStats 抛异常被转成失败结果，不 reject", async () => {
  const seen = [];
  const { deps } = fakeDeps({
    fs: {
      queryFlightStats: async () => {
        throw new Error("boom");
      },
    },
    merge: {
      mergeFlight: (flight, fsRes) => {
        seen.push(fsRes);
        return require("../lib/merge").mergeFlight(flight, fsRes);
      },
    },
  });
  const r = await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.sources, { ctrip: true, flightstats: "请求失败" });
  assert.equal(r.data.flights[0].flightstats, null);
  assert.deepEqual(seen, [
    { success: false, error: "请求失败", message: "boom" },
  ]);
});

test("cmdFlight：--ctrip-only 不发起 FlightStats 请求，sources.flightstats 为未查询", async () => {
  const { deps, calls } = fakeDeps();
  const r = await cmdFlight(
    { date: "2026-12-25", "ctrip-only": true },
    ["MU5101"],
    deps
  );
  assert.equal(r.ok, true);
  assert.equal(calls.flight.length, 1);
  assert.equal(calls.fs.length, 0);
  assert.deepEqual(r.data.sources, { ctrip: true, flightstats: "未查询" });
  assert.equal(r.data.flights[0].flightstats, null);
  assert.deepEqual(r.data.flights[0].conflicts, []);
});

test("cmdFlight：携程失败时不合并，FlightStats 结果被丢弃", async () => {
  for (const rt of [1001, 1002, 2]) {
    let mergeCalls = 0;
    const { deps } = fakeDeps({
      api: {
        queryFlight: async () => ({
          success: true,
          data: { rt, rtmsg: "错误", flst: [] },
        }),
      },
      fs: {
        queryFlightStats: async () => ({ success: true, data: fsSuccessData() }),
      },
      merge: {
        mergeFlight: (flight, fsRes) => {
          mergeCalls++;
          return require("../lib/merge").mergeFlight(flight, fsRes);
        },
      },
    });
    const r = await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps);
    assert.equal(r.ok, false, `rt=${rt} 应失败`);
    assert.equal(mergeCalls, 0, `rt=${rt} 不应调用 mergeFlight`);
    assert.deepEqual(JSON.parse(r.output), r.data);
    assert.equal(Object.prototype.hasOwnProperty.call(r.data, "sources"), false);
  }
});

test("cmdFlight：参数非法时两个源都不发请求", async () => {
  const { deps, calls } = fakeDeps();
  const results = [
    await cmdFlight({ date: "2026/12/20" }, ["MU5101"], deps),
    await cmdFlight({ date: "2026-02-30" }, ["MU5101"], deps),
    await cmdFlight({ date: "2026-12-25" }, ["!!!"], deps),
  ];
  for (const r of results) {
    assert.equal(r.ok, false);
    assert.equal(r.data.error, "参数错误");
  }
  assert.equal(calls.flight.length, 0);
  assert.equal(calls.fs.length, 0);
});

test("cmdFlight：携程与 FlightStats 并行发起，总耗时明显小于串行", async () => {
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const { deps } = fakeDeps({
    api: {
      queryFlight: async () => {
        await delay(50);
        return {
          success: true,
          data: { rt: 4, rtmsg: "服务请求成功", oq: "MU5101", flst: [rawFlight()] },
        };
      },
    },
    fs: {
      queryFlightStats: async () => {
        await delay(50);
        return { success: true, data: fsSuccessData() };
      },
    },
  });
  const started = Date.now();
  const r = await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps);
  const elapsed = Date.now() - started;
  assert.equal(r.ok, true);
  assert.equal(r.data.sources.flightstats, "ok");
  assert.ok(elapsed < 90, `并行查询耗时 ${elapsed}ms，应小于 90ms（串行约 100ms）`);
});

test("--table：flight 主表列不变并追加 FlightStats 明细块，预估值标「预计」", async () => {
  const fsData = fsSuccessData();
  fsData.departure.actual = {
    time: "2026-12-25 08:08:00",
    timeUTC: "2026-12-25T00:08:00.000Z",
    kind: "estimated",
    runway: false,
  };
  const { deps } = fakeDeps({
    fs: { queryFlightStats: async () => ({ success: true, data: fsData }) },
  });
  const r = await cmdFlight({ date: "2026-12-25", table: true }, ["MU5101"], deps);
  assert.equal(r.ok, true);
  const header = r.output.split("\n")[0];
  for (const col of ["航班号", "航司", "出发", "到达", "起飞", "降落", "状态"]) {
    assert.ok(header.includes(col), `表头应含 ${col}`);
  }
  assert.ok(r.output.includes("FlightStats 明细（MU5101）"));
  assert.ok(r.output.includes("预计 2026-12-25 08:08:00"));
  assert.ok(r.output.includes("实际 2026-12-25 10:10:00"));
  assert.ok(r.output.includes("延误"));
  assert.ok(r.output.includes("登机口"));
  assert.ok(r.output.includes("行李转盘"));
  assert.ok(r.output.includes("Boeing 737-800"));
  assert.ok(r.output.includes("2h 15m"));
  assert.ok(r.output.includes("冲突"));
  assert.equal(/\u001b\[/.test(r.output), false);
});

test("--table：FlightStats 无数据时明细块一行说明原因", async () => {
  const { deps } = fakeDeps({
    fs: {
      queryFlightStats: async () => ({
        success: false,
        error: "无数据",
        message: "FlightStats 未查到该航班数据",
      }),
    },
  });
  const r = await cmdFlight({ date: "2026-12-25", table: true }, ["MU5101"], deps);
  assert.equal(r.ok, true);
  assert.ok(r.output.includes("FlightStats 明细（MU5101）：无数据"));
  assert.equal(/\u001b\[/.test(r.output), false);
});

// ===================== cmdRoute =====================

const ROUTE_FLIGHTS = [
  rawFlight({ fno: "MU5101", crrFno: "", crrAname: null, dTime: "2026-12-25 08:00:00" }),
  rawFlight({ fno: "CA8322", crrFno: "", crrAname: null, dTime: "2026-12-25 09:00:00" }),
  rawFlight({ fno: "MU5101", crrFno: "CA8322", crrAname: "中国国际航空", dTime: "2026-12-25 08:00:00" }),
  rawFlight({ fno: "MU5102", crrFno: "ZZ9999", crrAname: "未出现航司", dTime: "2026-12-25 10:00:00" }),
];

test("cmdRoute：默认折叠共享航班，仅折叠承运航班在结果集中的条目", async () => {
  const sent = [];
  const { deps } = fakeDeps({
    api: {
      queryRoute: async (dCode, aCode, date) => {
        sent.push({ dCode, aCode, date });
        return {
          success: true,
          data: { rt: 0, rtmsg: "服务请求成功", oq: "上海|北京", flst: ROUTE_FLIGHTS },
        };
      },
    },
  });
  const r = await cmdRoute({ date: "2026-12-25" }, ["上海", "北京"], deps);
  assert.equal(r.ok, true);
  assert.equal(r.data.total, 4);
  assert.equal(r.data.count, 3);
  assert.equal(r.data.codeshareHidden, 1);
  assert.deepEqual(
    r.data.flights.map((f) => f.flightNo),
    ["MU5101", "CA8322", "MU5102"]
  );
  // 承运航班 ZZ9999 不在结果集，必须保留，避免丢数据
  assert.equal(r.data.flights[2].codeshare.flightNo, "ZZ9999");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].dCode, "SHA");
  assert.equal(sent[0].aCode, "BJS");
});

test("cmdRoute：--all 全部保留且 codeshareHidden 为 0", async () => {
  const { deps } = fakeDeps({
    api: {
      queryRoute: async () => ({
        success: true,
        data: { rt: 0, rtmsg: "服务请求成功", oq: "上海|北京", flst: ROUTE_FLIGHTS },
      }),
    },
  });
  const r = await cmdRoute({ date: "2026-12-25", all: true }, ["上海", "北京"], deps);
  assert.equal(r.ok, true);
  assert.equal(r.data.total, 4);
  assert.equal(r.data.count, 4);
  assert.equal(r.data.codeshareHidden, 0);
  assert.equal(r.data.flights.length, 4);
});

test("cmdRoute：机场码输入走 airport-code，发给 api 的是城市码", async () => {
  const { deps, calls } = fakeDeps();
  const r = await cmdRoute({ date: "2026-12-25" }, ["SHA", "PEK"], deps);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.query.from, {
    input: "SHA",
    code: "SHA",
    name: "上海",
    source: "city-code",
  });
  assert.deepEqual(r.data.query.to, {
    input: "PEK",
    code: "BJS",
    name: "北京",
    source: "airport-code",
  });
  assert.equal(calls.route[0].dCode, "SHA");
  assert.equal(calls.route[0].aCode, "BJS");
});

test("cmdRoute：中文城市名走 city-name", async () => {
  const { deps } = fakeDeps();
  const r = await cmdRoute({ date: "2026-12-25" }, ["上海", "北京"], deps);
  assert.equal(r.data.query.from.source, "city-name");
  assert.equal(r.data.query.to.source, "city-name");
});

test("cmdRoute：oq 某段为空 → 未知城市，指出是哪一侧", async () => {
  const cases = [
    ["|北京", "出发城市"],
    ["上海|", "到达城市"],
  ];
  for (const [oq, side] of cases) {
    const { deps } = fakeDeps({
      api: {
        queryRoute: async () => ({
          success: true,
          data: { rt: 2, rtmsg: "无数据", oq, flst: [] },
        }),
      },
    });
    const r = await cmdRoute({ date: "2026-12-25" }, ["上海", "北京"], deps);
    assert.equal(r.ok, false);
    assert.equal(r.data.error, "未知城市");
    assert.ok(r.data.message.includes(side));
    assert.match(r.data.message, /cities --query/);
  }
});

test("cmdRoute：oq 两段非空 → 无航班", async () => {
  const { deps } = fakeDeps({
    api: {
      queryRoute: async () => ({
        success: true,
        data: { rt: 2, rtmsg: "无数据", oq: "上海|北京", flst: [] },
      }),
    },
  });
  const r = await cmdRoute({ date: "2026-12-25" }, ["上海", "北京"], deps);
  assert.equal(r.ok, false);
  assert.equal(r.data.error, "无航班");
});

test("cmdRoute：未知城市在客户端拦截，不调用 api", async () => {
  const { deps, calls } = fakeDeps();
  const r = await cmdRoute({ date: "2026-12-25" }, ["火星", "北京"], deps);
  assert.equal(r.ok, false);
  assert.equal(r.data.error, "未知城市");
  assert.equal(calls.route.length, 0);
});

test("cmdRoute：日期非法不调用 api；api 失败透传", async () => {
  const { deps, calls } = fakeDeps();
  const bad = await cmdRoute({ date: "2026/12/20" }, ["上海", "北京"], deps);
  assert.equal(bad.ok, false);
  assert.equal(bad.data.error, "参数错误");
  assert.equal(calls.route.length, 0);

  const { deps: deps2 } = fakeDeps({
    api: {
      queryRoute: async () => ({ success: false, error: "请求失败", message: "请求上游失败：fetch failed" }),
    },
  });
  const r2 = await cmdRoute({ date: "2026-12-25" }, ["上海", "北京"], deps2);
  assert.equal(r2.ok, false);
  assert.equal(r2.data.error, "请求失败");
});

// ===================== cmdCities =====================

test("cmdCities：全量 288 条", () => {
  const r = cmdCities({}, [], {});
  assert.equal(r.ok, true);
  assert.equal(r.data.cities.length, 288);
  assert.equal(r.data.count, 288);
  assert.equal(r.data.query.keyword, null);
  assert.deepEqual(JSON.parse(r.output), r.data);
});

test("cmdCities：--query 过滤", () => {
  const r = cmdCities({ query: "上海" }, [], {});
  assert.equal(r.ok, true);
  assert.ok(r.data.cities.some((c) => c.code === "SHA"));
  assert.equal(r.data.query.keyword, "上海");
  assert.ok(r.data.count < 288);

  const none = cmdCities({ query: "zzz" }, [], {});
  assert.equal(none.data.count, 0);
  assert.deepEqual(none.data.cities, []);
});

// ===================== 表格输出 =====================

test("--table：flight 输出包含表头与关键字段，无 ANSI 颜色", async () => {
  const { deps } = fakeDeps();
  const r = await cmdFlight({ date: "2026-12-25", table: true }, ["MU5101"], deps);
  assert.equal(r.ok, true);
  const lines = r.output.split("\n");
  assert.ok(lines[0].includes("航班号"));
  assert.ok(lines[0].includes("状态"));
  assert.ok(r.output.includes("MU5101"));
  assert.ok(r.output.includes("东方航空"));
  assert.ok(r.output.includes("航班计划"));
  assert.equal(/\u001b\[/.test(r.output), false);
});

test("--table：route 共享航班附（共享 XX）并带折叠提示", async () => {
  const { deps } = fakeDeps({
    api: {
      queryRoute: async () => ({
        success: true,
        data: { rt: 0, rtmsg: "服务请求成功", oq: "上海|北京", flst: ROUTE_FLIGHTS },
      }),
    },
  });
  const r = await cmdRoute({ date: "2026-12-25", table: true, all: true }, ["上海", "北京"], deps);
  assert.equal(r.ok, true);
  assert.ok(r.output.includes("（共享 CA8322）"));
  assert.ok(r.output.includes("共 4 班"));
  assert.equal(/\u001b\[/.test(r.output), false);
});

test("--table：cities 两列 城市码 / 城市名", () => {
  const r = cmdCities({ table: true, query: "上海" }, [], {});
  const lines = r.output.split("\n");
  assert.ok(lines[0].includes("城市码"));
  assert.ok(lines[0].includes("城市名"));
  assert.ok(r.output.includes("SHA"));
  assert.ok(r.output.includes("上海"));
});

test("--json 优先于 --table，输出可 JSON.parse 还原为 data", async () => {
  const { deps } = fakeDeps();
  const r = await cmdFlight({ date: "2026-12-25", table: true, json: true }, ["MU5101"], deps);
  assert.deepEqual(JSON.parse(r.output), r.data);
});

test("所有失败分支都不抛异常且输出为 JSON 字符串", async () => {
  const { deps } = fakeDeps({
    api: {
      queryFlight: async () => ({ success: false }),
      queryRoute: async () => null,
    },
  });
  const results = [
    await cmdFlight({ date: "bad" }, ["MU5101"], deps),
    await cmdFlight({}, ["!!!"], deps),
    await cmdFlight({ date: "2026-12-25" }, ["MU5101"], deps),
    await cmdRoute({ date: "2026-12-25" }, ["上海", "北京"], deps),
    await cmdRoute({ date: "bad" }, ["上海", "北京"], deps),
    await cmdRoute({ date: "2026-12-25" }, ["", "北京"], deps),
  ];
  for (const r of results) {
    assert.equal(r.ok, false);
    assert.equal(typeof r.data.error, "string");
    assert.equal(typeof r.data.message, "string");
    assert.ok(r.data.message.length > 0);
    assert.deepEqual(JSON.parse(r.output), r.data);
  }
});
