/**
 * lib/merge.js 单元测试
 * 纯内存夹具，不发网络请求、不读文件。
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const { toChineseStatus, mergeFlight } = require("../lib/merge");

// ===================== 夹具 =====================

function ctripFlight(overrides) {
  const base = {
    flightNo: "MU5101",
    airline: { code: "MU", name: "东方航空" },
    departure: {
      code: "SHA",
      airport: "虹桥机场",
      terminal: "T2",
      time: "2026-12-24 08:00:00",
      estimatedTime: "2026-12-24 08:00:00",
      zone: "8.00",
    },
    arrival: {
      code: "PEK",
      airport: "首都机场",
      terminal: "T2",
      time: "2026-12-24 10:15:00",
      zone: "8.00",
      dayInterval: 0,
      arriveDate: null,
    },
    status: "航班到达",
    cancelled: false,
    codeshare: null,
    delayReason: null,
  };
  const o = overrides || {};
  const out = Object.assign({}, base, o);
  for (const key of ["airline", "departure", "arrival"]) {
    if (o[key]) out[key] = Object.assign({}, base[key], o[key]);
  }
  return out;
}

function fsData(overrides) {
  const base = {
    status: {
      raw: "Arrived",
      description: "On time",
      cancelled: false,
      diverted: false,
      lastUpdated: "2026-12-24 10:17:00",
    },
    departure: {
      iata: "SHA",
      name: "Shanghai Hongqiao International Airport",
      terminal: "T2",
      gate: "59",
      timeZone: "Asia/Shanghai",
      scheduled: "2026-12-24 08:00:00",
      scheduledUTC: "2026-12-24T00:00:00.000Z",
      actual: {
        time: "2026-12-24 08:03:00",
        timeUTC: "2026-12-24T00:03:00.000Z",
        kind: "actual",
        runway: false,
      },
    },
    arrival: {
      iata: "PEK",
      name: "Beijing Capital International Airport",
      terminal: "T2",
      gate: "C12",
      baggage: "13",
      timeZone: "Asia/Shanghai",
      scheduled: "2026-12-24 10:15:00",
      scheduledUTC: "2026-12-24T02:15:00.000Z",
      actual: {
        time: "2026-12-24 10:27:00",
        timeUTC: "2026-12-24T02:27:00.000Z",
        kind: "actual",
        runway: false,
      },
    },
    delay: { departure: 3, arrival: 12 },
    aircraft: "Boeing 777-300ER",
    duration: "2h 15m",
    operatedBy: "China Eastern Airlines",
    codeshares: ["3U5125"],
  };
  return mergeFs(base, overrides);
}

// 浅合并各段，便于在基础夹具上只改个别字段
function mergeFs(base, overrides) {
  const o = overrides || {};
  const out = Object.assign({}, base, o);
  for (const key of ["status", "departure", "arrival", "delay"]) {
    if (o[key] && base[key]) out[key] = Object.assign({}, base[key], o[key]);
  }
  return out;
}

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

// ===================== toChineseStatus =====================

test("toChineseStatus：全部固定映射值", () => {
  const pairs = [
    ["Scheduled", "航班计划"],
    ["On time", "准点"],
    ["Delayed", "航班延误"],
    ["Cancelled", "航班取消"],
    ["Diverted", "航班备降"],
    ["Departed", "航班起飞"],
    ["Arrived", "航班到达"],
    ["Landed", "航班到达"],
    ["In flight", "飞行中"],
    ["Unknown", "未知"],
  ];
  for (const [raw, zh] of pairs) {
    assert.equal(toChineseStatus(raw), zh, `映射: ${raw}`);
  }
});

test("toChineseStatus：未映射的值返回原文", () => {
  for (const raw of ["Boarding", "on time", "DELAYED", "", "未知", "Delayed by 19m", "constructor"]) {
    assert.equal(toChineseStatus(raw), raw);
  }
});

test("toChineseStatus：非字符串输入返回 null", () => {
  for (const value of [null, undefined, 0, 12, true, false, {}, [], ["Delayed"]]) {
    assert.equal(toChineseStatus(value), null, `应返回 null: ${JSON.stringify(value)}`);
  }
});

// ===================== mergeFlight：非成功与未查询 =====================

test("mergeFlight：fs 为 null/undefined 时 flightstats 为 null 且 source=未查询", () => {
  for (const fs of [null, undefined]) {
    const ctrip = ctripFlight();
    const r = mergeFlight(ctrip, fs);
    assert.equal(r.flight.flightstats, null);
    assert.deepEqual(r.source, { ctrip: true, flightstats: "未查询" });
    assert.deepEqual(r.conflicts, []);
    assert.deepEqual(r.flight.conflicts, []);
    // 携程字段原样保留
    for (const key of Object.keys(ctrip)) {
      assert.deepEqual(r.flight[key], ctrip[key], `保留携程字段: ${key}`);
    }
    assert.notEqual(r.flight, ctrip);
  }
});

test("mergeFlight：fs success:false 透传 error，flightstats 为 null，不产生冲突", () => {
  for (const error of ["参数错误", "请求超时", "请求失败", "上游拒绝", "响应解析失败", "无数据"]) {
    const fs = {
      success: false,
      error,
      message: `FlightStats 失败: ${error}`,
      // 即使携带了与携程不一致的 data，失败时也不计算冲突
      data: fsData({
        status: { raw: "Cancelled", cancelled: true },
        departure: { scheduled: "2026-12-24 09:00:00" },
        arrival: { scheduled: "2026-12-24 11:00:00" },
      }),
    };
    const r = mergeFlight(ctripFlight(), fs);
    assert.equal(r.flight.flightstats, null);
    assert.deepEqual(r.source, { ctrip: true, flightstats: error });
    assert.deepEqual(r.conflicts, []);
    assert.deepEqual(r.flight.conflicts, []);
  }
});

test("mergeFlight：fs success:false 缺失 error 时 source 回落为 请求失败", () => {
  const r = mergeFlight(ctripFlight(), { success: false });
  assert.equal(r.flight.flightstats, null);
  assert.deepEqual(r.source, { ctrip: true, flightstats: "请求失败" });
});

// ===================== mergeFlight：成功路径 =====================

test("mergeFlight：携程字段不被修改，返回新 flight 对象且入参不被就地改写", () => {
  const ctrip = ctripFlight({
    codeshare: { flightNo: "CA8322", airline: "中国国际航空" },
    delayReason: "天气原因",
  });
  const ctripBefore = snapshot(ctrip);
  const fsBody = fsData();
  const fsBodyBefore = snapshot(fsBody);
  const fs = { success: true, data: fsBody };

  const r = mergeFlight(ctrip, fs);

  // 携程入参未变
  assert.deepEqual(ctrip, ctripBefore);
  // FlightStats 入参未被中文化改写
  assert.deepEqual(fsBody, fsBodyBefore);

  // 携程已有字段逐项原样保留
  for (const key of Object.keys(ctripBefore)) {
    assert.deepEqual(r.flight[key], ctripBefore[key], `携程字段原样保留: ${key}`);
  }
  assert.notEqual(r.flight, ctrip);
  assert.equal(r.flight.flightstats !== undefined, true);
  assert.deepEqual(r.flight.conflicts, r.conflicts);
});

test("mergeFlight：fs 成功时 flightstats 为归一对象（中文化后）且 source=ok", () => {
  const fs = { success: true, data: fsData() };
  const r = mergeFlight(ctripFlight(), fs);
  assert.deepEqual(r.source, { ctrip: true, flightstats: "ok" });
  assert.deepEqual(
    r.flight.flightstats,
    mergeFs(fsData(), {
      status: { zh: "航班到达" },
      departure: { name: "虹桥机场" },
      arrival: { name: "首都机场" },
    })
  );
});

test("mergeFlight：已到达 MU5101 两源计划时间一致，无冲突，保留字段分工", () => {
  const ctrip = ctripFlight();
  const fs = {
    success: true,
    data: fsData({
      status: {
        raw: "Arrived",
        description: "On time",
        cancelled: false,
        diverted: false,
        lastUpdated: "2026-12-24 10:17:00",
      },
      delay: { departure: null, arrival: 12 },
      departure: { gate: "59", scheduled: "2026-12-24 08:00:00" },
      arrival: { baggage: "13", scheduled: "2026-12-24 10:15:00" },
      aircraft: "Boeing 777-300ER",
      duration: "2h 15m",
    }),
  };
  const r = mergeFlight(ctrip, fs);

  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.flight.conflicts, []);

  // 携程负责：计划起降时间、航站楼、状态、取消标记
  assert.equal(r.flight.status, "航班到达");
  assert.equal(r.flight.cancelled, false);
  assert.equal(r.flight.departure.time, "2026-12-24 08:00:00");
  assert.equal(r.flight.arrival.time, "2026-12-24 10:15:00");
  assert.equal(r.flight.departure.terminal, "T2");
  assert.equal(r.flight.arrival.terminal, "T2");

  // FlightStats 负责：实际起降时间、延误分钟、登机口、行李转盘、机型、时长
  const f = r.flight.flightstats;
  assert.equal(f.status.raw, "Arrived");
  assert.equal(f.status.zh, "航班到达");
  assert.equal(f.status.description, "On time");
  assert.equal(f.delay.departure, null);
  assert.equal(f.delay.arrival, 12);
  assert.equal(f.departure.gate, "59");
  assert.equal(f.arrival.baggage, "13");
  assert.equal(f.aircraft, "Boeing 777-300ER");
  assert.equal(f.duration, "2h 15m");
  assert.equal(f.operatedBy, "China Eastern Airlines");
  assert.deepEqual(f.codeshares, ["3U5125"]);
  assert.deepEqual(f.departure.actual, {
    time: "2026-12-24 08:03:00",
    timeUTC: "2026-12-24T00:03:00.000Z",
    kind: "actual",
    runway: false,
  });
  assert.deepEqual(f.arrival.actual, {
    time: "2026-12-24 10:27:00",
    timeUTC: "2026-12-24T02:27:00.000Z",
    kind: "actual",
    runway: false,
  });
});

test("mergeFlight：未来日期 MU5157 取消与状态冲突并列，不覆盖携程值", () => {
  const ctrip = ctripFlight({
    flightNo: "MU5157",
    departure: { time: "2026-12-26 08:00:00", estimatedTime: "2026-12-26 08:00:00" },
    arrival: { time: "2026-12-26 10:15:00" },
    status: "航班取消",
    cancelled: true,
  });
  const fs = {
    success: true,
    data: mergeFs(fsData(), {
      status: { raw: "Scheduled", description: "Scheduled", cancelled: false, lastUpdated: null },
      departure: { scheduled: "2026-12-26 08:00:00" },
      arrival: { scheduled: "2026-12-26 10:15:00" },
      delay: { departure: null, arrival: null },
    }),
  };
  const r = mergeFlight(ctrip, fs);

  assert.deepEqual(r.conflicts, [
    { field: "cancelled", ctrip: true, flightstats: false },
    { field: "status", ctrip: "航班取消", flightstats: "航班计划" },
  ]);
  assert.deepEqual(r.flight.conflicts, r.conflicts);

  // 携程值保持原样，FlightStats 侧并列保留
  assert.equal(r.flight.cancelled, true);
  assert.equal(r.flight.status, "航班取消");
  assert.equal(r.flight.flightstats.status.raw, "Scheduled");
  assert.equal(r.flight.flightstats.status.zh, "航班计划");
  assert.equal(r.flight.flightstats.status.cancelled, false);
});

test("mergeFlight：计划时间不一致生成 departure.time / arrival.time 冲突", () => {
  const ctrip = ctripFlight({
    flightNo: "CA1831",
    departure: { time: "2026-12-24 08:00:00" },
    arrival: { time: "2026-12-24 10:15:00" },
    status: "准点",
    cancelled: false,
  });
  const fs = {
    success: true,
    data: mergeFs(fsData(), {
      status: { raw: "On time", cancelled: false },
      departure: { scheduled: "2026-12-24 08:10:00" },
      arrival: { scheduled: "2026-12-24 10:20:00" },
    }),
  };
  const r = mergeFlight(ctrip, fs);

  assert.deepEqual(r.conflicts, [
    { field: "departure.time", ctrip: "2026-12-24 08:00:00", flightstats: "2026-12-24 08:10:00" },
    { field: "arrival.time", ctrip: "2026-12-24 10:15:00", flightstats: "2026-12-24 10:20:00" },
  ]);
  assert.equal(r.flight.departure.time, "2026-12-24 08:00:00");
  assert.equal(r.flight.arrival.time, "2026-12-24 10:15:00");
  assert.equal(r.flight.flightstats.departure.scheduled, "2026-12-24 08:10:00");
  assert.equal(r.flight.flightstats.arrival.scheduled, "2026-12-24 10:20:00");
});

test("mergeFlight：任一侧为 null/undefined 时不算冲突", () => {
  // 携程侧缺失
  const ctripMissing = ctripFlight({
    flightNo: "CZ327",
    status: null,
    cancelled: undefined,
    departure: { time: null },
    arrival: { time: null },
  });
  const fsPresent = {
    success: true,
    data: fsData({
      status: { raw: "Delayed", cancelled: false },
      departure: { scheduled: "2026-12-24 08:00:00" },
      arrival: { scheduled: "2026-12-24 10:15:00" },
    }),
  };
  const r1 = mergeFlight(ctripMissing, fsPresent);
  assert.deepEqual(r1.conflicts, []);
  // 状态中文化仍照常生成
  assert.equal(r1.flight.flightstats.status.zh, "航班延误");

  // FlightStats 侧缺失
  const ctripPresent = ctripFlight({
    flightNo: "CZ327",
    status: "航班计划",
    cancelled: false,
    departure: { time: "2026-12-24 08:00:00" },
    arrival: { time: "2026-12-24 10:15:00" },
  });
  const fsMissing = {
    success: true,
    data: mergeFs(fsData(), {
      status: { raw: null, cancelled: null },
      departure: { scheduled: null },
      arrival: { scheduled: null },
    }),
  };
  const r2 = mergeFlight(ctripPresent, fsMissing);
  assert.deepEqual(r2.conflicts, []);
  assert.equal(r2.flight.flightstats.status.zh, null);
});

// ===================== mergeFlight：中文化 =====================

test("mergeFlight：机场中文化按 iata 命中，未命中保留英文名", () => {
  const ctrip = ctripFlight({
    flightNo: "CA1831",
    departure: { code: "SHA", airport: "虹桥机场" },
    arrival: { code: "PEK", airport: "首都机场" },
  });

  // 两侧均命中
  const hit = mergeFlight(ctrip, {
    success: true,
    data: mergeFs(fsData(), {
      departure: { iata: "SHA", name: "Shanghai Hongqiao International Airport" },
      arrival: { iata: "PEK", name: "Beijing Capital International Airport" },
    }),
  });
  assert.equal(hit.flight.flightstats.departure.name, "虹桥机场");
  assert.equal(hit.flight.flightstats.arrival.name, "首都机场");
  // 携程侧机场名不受影响
  assert.equal(hit.flight.departure.airport, "虹桥机场");
  assert.equal(hit.flight.arrival.airport, "首都机场");

  // 两侧均未命中
  const miss = mergeFlight(ctrip, {
    success: true,
    data: mergeFs(fsData(), {
      departure: { iata: "PVG", name: "Shanghai Pudong International Airport" },
      arrival: { iata: "PKX", name: "Beijing Daxing International Airport" },
    }),
  });
  assert.equal(miss.flight.flightstats.departure.name, "Shanghai Pudong International Airport");
  assert.equal(miss.flight.flightstats.arrival.name, "Beijing Daxing International Airport");

  // 单侧命中：出发命中、到达未命中
  const partial = mergeFlight(ctrip, {
    success: true,
    data: mergeFs(fsData(), {
      departure: { iata: "SHA", name: "Shanghai Hongqiao International Airport" },
      arrival: { iata: "PKX", name: "Beijing Daxing International Airport" },
    }),
  });
  assert.equal(partial.flight.flightstats.departure.name, "虹桥机场");
  assert.equal(partial.flight.flightstats.arrival.name, "Beijing Daxing International Airport");
});

test("mergeFlight：status 保留英文原文与 description，新增 zh 中文字段", () => {
  const fs = {
    success: true,
    data: fsData({
      status: {
        raw: "Delayed",
        description: "Delayed by 19m",
        cancelled: false,
        diverted: false,
        lastUpdated: "2026-12-24 10:18:00",
      },
    }),
  };
  const r = mergeFlight(ctripFlight(), fs);
  const status = r.flight.flightstats.status;
  assert.equal(status.raw, "Delayed");
  assert.equal(status.description, "Delayed by 19m");
  assert.equal(status.zh, "航班延误");
  assert.equal(status.cancelled, false);
  assert.equal(status.diverted, false);
  assert.equal(status.lastUpdated, "2026-12-24 10:18:00");
});

// ===================== mergeFlight：健壮性 =====================

test("mergeFlight：空对象/缺字段等异常输入不抛异常", () => {
  const cases = [
    [null, null],
    [undefined, undefined],
    [ctripFlight(), { success: true }],
    [ctripFlight(), { success: true, data: null }],
    [ctripFlight(), { success: true, data: {} }],
    [ctripFlight(), { success: true, data: { status: null, departure: null, arrival: null } }],
    [ctripFlight(), {}],
    [ctripFlight(), "oops"],
  ];
  for (const [ctrip, fs] of cases) {
    assert.doesNotThrow(() => mergeFlight(ctrip, fs));
  }

  const empty = mergeFlight(ctripFlight(), { success: true, data: {} });
  assert.deepEqual(empty.source, { ctrip: true, flightstats: "ok" });
  assert.deepEqual(empty.flight.flightstats, {});
  assert.deepEqual(empty.conflicts, []);
});
