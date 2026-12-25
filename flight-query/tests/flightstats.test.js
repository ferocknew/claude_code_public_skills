/**
 * lib/flightstats.js 单元测试
 * 全部使用 fetchImpl 注入替身，不发真实网络请求。
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SKILL_VERSION,
  BASE,
  DEFAULT_TIMEOUT_MS,
  buildUrl,
  splitFlightNo,
  extractNextData,
  pickFlight,
  normalizeFlightStats,
  queryFlightStats,
} = require("../lib/flightstats");

// ===================== 夹具 =====================

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

// 2026-12-24 MU5101 已到达的真实字段结构
function arrivedFlight() {
  return {
    carrier: { fs: "MU", iata: "MU", name: "China Eastern Airlines" },
    flightNumber: "5101",
    schedule: {
      scheduledDeparture: "2026-12-24T08:00:00.000",
      scheduledDepartureUTC: "2026-12-24T00:00:00.000Z",
      estimatedActualDeparture: "2026-12-24T07:55:00.000",
      estimatedActualDepartureUTC: "2026-12-23T23:55:00.000Z",
      estimatedActualDepartureTitle: "Actual",
      estimatedActualDepartureRunway: false,
      scheduledArrival: "2026-12-24T10:15:00.000",
      scheduledArrivalUTC: "2026-12-24T02:15:00.000Z",
      estimatedActualArrival: "2026-12-24T10:27:00.000",
      estimatedActualArrivalUTC: "2026-12-24T02:27:00.000Z",
      estimatedActualArrivalTitle: "Actual",
      estimatedActualArrivalRunway: true,
    },
    status: {
      statusCode: "S",
      status: "Arrived",
      statusDescription: "On time",
      delay: { departure: { minutes: 0 }, arrival: { minutes: 12 } },
      delayStatus: { wording: "On time", minutes: 0 },
      lastUpdatedText: "2026-12-24 10:30:05",
      diverted: false,
    },
    departureAirport: {
      fs: "SHA",
      iata: "SHA",
      name: "Shanghai Hongqiao International Airport",
      city: "Shanghai",
      country: "CN",
      timeZoneRegionName: "Asia/Shanghai",
      gate: "59",
      terminal: "2",
      times: {
        scheduled: { time: "8:00", ampm: "AM", time24: "08:00", timezone: "CST" },
        estimatedActual: { title: "Actual", time: "7:55", time24: "07:55", runway: false },
      },
      date: "2026-12-24T08:00:00.000",
    },
    arrivalAirport: {
      fs: "PEK",
      iata: "PEK",
      name: "Beijing Capital International Airport",
      city: "Beijing",
      country: "CN",
      timeZoneRegionName: "Asia/Shanghai",
      gate: "C12",
      terminal: "2",
      baggage: "13",
      times: {
        scheduled: { time: "10:15", ampm: "AM", time24: "10:15", timezone: "CST" },
        estimatedActual: { title: "Actual", time: "10:27", ampm: "AM", time24: "10:27", runway: true },
      },
      date: "2026-12-24T10:15:00.000",
    },
    additionalFlightInfo: {
      equipment: { iata: "77W", name: "Boeing 777-300ER", title: "Scheduled" },
      flightDuration: "2h 15m",
    },
    codeshares: [{ fs: "3U", name: "Sichuan Airlines", flightNumber: "5125" }],
    flightNote: { canceled: false, landed: true, message: "The flight has landed", phase: null },
    operatedBy: { fs: "MU", name: "China Eastern Airlines" },
  };
}

function htmlPage(flightTracker) {
  const nextData = { props: { initialState: { flightTracker } } };
  return `<!DOCTYPE html><html><body><script>window.__NEXT_DATA__ = ${JSON.stringify(
    nextData
  )};</script></body></html>`;
}

function captureFetch(responder) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return responder(url, init);
  };
  return { fetchImpl, calls };
}

function okResponse(body) {
  return {
    ok: true,
    status: 200,
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
  };
}

function failResponse(status, body) {
  return {
    ok: false,
    status,
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
  };
}

// ===================== 常量 =====================

test("导出常量：BASE 与 DEFAULT_TIMEOUT_MS 符合契约", () => {
  assert.equal(BASE, "https://www.flightstats.com");
  assert.equal(DEFAULT_TIMEOUT_MS, 20000);
  assert.equal(typeof SKILL_VERSION, "string");
  assert.ok(SKILL_VERSION.length > 0);
});

// ===================== buildUrl =====================

test("buildUrl 拼接 year/month/date 查询参数", () => {
  assert.equal(
    buildUrl("MU", "5101", "2026-12-24"),
    "https://www.flightstats.com/v2/flight-tracker/MU/5101?year=2026&month=12&date=24"
  );
  assert.equal(
    buildUrl("CZ", "0327", "2026-01-05"),
    "https://www.flightstats.com/v2/flight-tracker/CZ/0327?year=2026&month=01&date=05"
  );
});

// ===================== splitFlightNo =====================

test("splitFlightNo：2 字航司码与 4 位数字原样返回", () => {
  assert.deepEqual(splitFlightNo("MU5101"), {
    ok: true,
    airline: "MU",
    number: "5101",
  });
  assert.deepEqual(splitFlightNo("CA1831"), {
    ok: true,
    airline: "CA",
    number: "1831",
  });
});

test("splitFlightNo：不足 4 位的数字左补零", () => {
  assert.deepEqual(splitFlightNo("CZ327"), {
    ok: true,
    airline: "CZ",
    number: "0327",
  });
  assert.deepEqual(splitFlightNo("MU510"), {
    ok: true,
    airline: "MU",
    number: "0510",
  });
});

test("splitFlightNo：三字航司码返回 ok:false 与 reason", () => {
  const r = splitFlightNo("CCA1501");
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.ok(r.reason.length > 0);
});

test("splitFlightNo：带字母后缀返回 ok:false 与 reason", () => {
  for (const flightNo of ["MU5101A", "CA1831D", "CZ327B"]) {
    const r = splitFlightNo(flightNo);
    assert.equal(r.ok, false, `应拒绝: ${flightNo}`);
    assert.equal(typeof r.reason, "string");
    assert.ok(r.reason.length > 0);
  }
});

test("splitFlightNo：空值与非法输入返回 ok:false", () => {
  for (const bad of ["", " ", null, undefined, 0, {}, [], "MU", "5101", "M U5101"]) {
    const r = splitFlightNo(bad);
    assert.equal(r.ok, false, `应拒绝: ${JSON.stringify(bad)}`);
    assert.equal(typeof r.reason, "string");
    assert.ok(r.reason.length > 0);
  }
});

test("splitFlightNo：数字超长（5 位）返回 ok:false", () => {
  const r = splitFlightNo("MU51011");
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
});

// ===================== extractNextData =====================

test("extractNextData：从页面脚本中提取 JSON", () => {
  const html =
    '<html><body><script>window.__NEXT_DATA__ = {"props":{"a":1,"nested":{"b":[1,2,3]}}};</script></body></html>';
  assert.deepEqual(extractNextData(html), {
    props: { a: 1, nested: { b: [1, 2, 3] } },
  });
});

test("extractNextData：标记缺失或输入非字符串返回 null", () => {
  assert.equal(extractNextData("<html><body>no marker</body></html>"), null);
  assert.equal(extractNextData(null), null);
  assert.equal(extractNextData(undefined), null);
  assert.equal(extractNextData(123), null);
  assert.equal(extractNextData(""), null);
});

test("extractNextData：JSON 被截断（括号不配对）返回 null", () => {
  assert.equal(extractNextData('<script>window.__NEXT_DATA__ = {"a":1'), null);
  assert.equal(
    extractNextData('<script>window.__NEXT_DATA__ = {"a":{"b":1}'),
    null
  );
  assert.equal(extractNextData('<script>window.__NEXT_DATA__ = {"a":"未闭合}'), null);
});

test("extractNextData：括号配对完整但 JSON 非法返回 null", () => {
  assert.equal(extractNextData('<script>window.__NEXT_DATA__ = {"a": };</script>'), null);
});

test("extractNextData：字符串内含花括号、转义引号与反斜杠时仍能正确配对", () => {
  const nextData = {
    props: {
      initialState: {
        flightTracker: {
          flight: {
            note: 'braces } { and quote " and backslash \\ end',
            nested: { arr: [1, 2, { deep: "}" }], text: '{"fake":true}' },
          },
        },
      },
    },
  };
  const html = `<!DOCTYPE html><html><body><script>window.__NEXT_DATA__ = ${JSON.stringify(
    nextData
  )}; window.__OTHER__ = {"x":1};</script></body></html>`;
  assert.deepEqual(extractNextData(html), nextData);
});

test("extractNextData：等号两侧无空格也能提取", () => {
  const html = '<script>window.__NEXT_DATA__={"ok":true};</script>';
  assert.deepEqual(extractNextData(html), { ok: true });
});

// ===================== pickFlight =====================

test("pickFlight：flight 为非空对象返回 state:data", () => {
  const flight = { status: { status: "Arrived" } };
  const nextData = { props: { initialState: { flightTracker: { flight } } } };
  const r = pickFlight(nextData);
  assert.equal(r.state, "data");
  assert.deepEqual(r.flight, flight);
});

test("pickFlight：flight 为空对象返回 state:empty", () => {
  const nextData = { props: { initialState: { flightTracker: { flight: {} } } } };
  assert.deepEqual(pickFlight(nextData), { state: "empty" });
});

test("pickFlight：flight 键缺失或非对象返回 state:missing", () => {
  const cases = [
    undefined,
    null,
    {},
    { props: {} },
    { props: { initialState: {} } },
    { props: { initialState: { flightTracker: null } } },
    { props: { initialState: { flightTracker: {} } } },
    { props: { initialState: { flightTracker: { flight: null } } } },
    { props: { initialState: { flightTracker: { flight: [] } } } },
    { props: { initialState: { flightTracker: { flight: "x" } } } },
  ];
  for (const nextData of cases) {
    assert.deepEqual(pickFlight(nextData), { state: "missing" }, JSON.stringify(nextData));
  }
});

// ===================== normalizeFlightStats =====================

test("normalizeFlightStats：已到达航班的完整归一（实际时间、延误、登机口、行李转盘、机型）", () => {
  const result = normalizeFlightStats(arrivedFlight());
  assert.deepEqual(result, {
    status: {
      raw: "Arrived",
      description: "On time",
      cancelled: false,
      diverted: false,
      lastUpdated: "2026-12-24 10:30:05",
    },
    departure: {
      iata: "SHA",
      name: "Shanghai Hongqiao International Airport",
      terminal: "2",
      gate: "59",
      timeZone: "Asia/Shanghai",
      scheduled: "2026-12-24 08:00:00",
      scheduledUTC: "2026-12-24T00:00:00.000Z",
      actual: {
        time: "2026-12-24 07:55:00",
        timeUTC: "2026-12-23T23:55:00.000Z",
        kind: "actual",
        runway: false,
      },
    },
    arrival: {
      iata: "PEK",
      name: "Beijing Capital International Airport",
      terminal: "2",
      gate: "C12",
      baggage: "13",
      timeZone: "Asia/Shanghai",
      scheduled: "2026-12-24 10:15:00",
      scheduledUTC: "2026-12-24T02:15:00.000Z",
      actual: {
        time: "2026-12-24 10:27:00",
        timeUTC: "2026-12-24T02:27:00.000Z",
        kind: "actual",
        runway: true,
      },
    },
    delay: { departure: 0, arrival: 12 },
    aircraft: "Boeing 777-300ER",
    duration: "2h 15m",
    operatedBy: "China Eastern Airlines",
    codeshares: ["3U5125"],
  });
});

test("normalizeFlightStats：未起飞航班的预估时间标为 kind:estimated", () => {
  const flight = arrivedFlight();
  flight.status.status = "Scheduled";
  flight.status.statusDescription = "";
  flight.status.delay = { departure: { minutes: 5 }, arrival: { minutes: 5 } };
  flight.schedule.estimatedActualDeparture = "2026-12-24T08:05:00.000";
  flight.schedule.estimatedActualDepartureTitle = "Estimated";
  flight.schedule.estimatedActualArrival = "2026-12-24T10:20:00.000";
  flight.schedule.estimatedActualArrivalTitle = "Estimated";

  const result = normalizeFlightStats(flight);

  assert.equal(result.status.description, null);
  assert.equal(result.departure.actual.time, "2026-12-24 08:05:00");
  assert.equal(result.departure.actual.kind, "estimated");
  assert.equal(result.arrival.actual.time, "2026-12-24 10:20:00");
  assert.equal(result.arrival.actual.kind, "estimated");
  assert.equal(result.delay.departure, 5);
  assert.equal(result.delay.arrival, 5);
});

test("normalizeFlightStats：标题缺失或未知值一律标为 kind:estimated", () => {
  for (const title of [null, undefined, "", "Scheduled", "actual"]) {
    const flight = arrivedFlight();
    flight.schedule.estimatedActualDepartureTitle = title;
    flight.schedule.estimatedActualArrivalTitle = title;
    const result = normalizeFlightStats(flight);
    assert.equal(result.departure.actual.kind, "estimated", `title=${title}`);
    assert.equal(result.arrival.actual.kind, "estimated", `title=${title}`);
  }
});

test("normalizeFlightStats：已取消航班置 cancelled:true 且空描述转 null", () => {
  const flight = arrivedFlight();
  flight.status.status = "Cancelled";
  flight.status.statusDescription = "";
  const result = normalizeFlightStats(flight);
  assert.equal(result.status.raw, "Cancelled");
  assert.equal(result.status.description, null);
  assert.equal(result.status.cancelled, true);
});

test("normalizeFlightStats：flightNote.canceled 为 true 时也置 cancelled:true", () => {
  const flight = arrivedFlight();
  flight.status.status = "Scheduled";
  flight.flightNote.canceled = true;
  const result = normalizeFlightStats(flight);
  assert.equal(result.status.cancelled, true);
  assert.equal(result.status.raw, "Scheduled");
});

test("normalizeFlightStats：canceled 与 Cancelled 均为否时 cancelled:false，diverted 原样转布尔", () => {
  const flight = arrivedFlight();
  flight.status.status = "Scheduled";
  flight.status.diverted = true;
  const result = normalizeFlightStats(flight);
  assert.equal(result.status.cancelled, false);
  assert.equal(result.status.diverted, true);
});

test("normalizeFlightStats：字段全缺失时返回结构完整的空值对象", () => {
  assert.deepEqual(normalizeFlightStats({}), {
    status: {
      raw: null,
      description: null,
      cancelled: false,
      diverted: false,
      lastUpdated: null,
    },
    departure: {
      iata: null,
      name: null,
      terminal: null,
      gate: null,
      timeZone: null,
      scheduled: null,
      scheduledUTC: null,
      actual: null,
    },
    arrival: {
      iata: null,
      name: null,
      terminal: null,
      gate: null,
      baggage: null,
      timeZone: null,
      scheduled: null,
      scheduledUTC: null,
      actual: null,
    },
    delay: { departure: null, arrival: null },
    aircraft: null,
    duration: null,
    operatedBy: null,
    codeshares: [],
  });
  assert.deepEqual(normalizeFlightStats(null), normalizeFlightStats({}));
});

test("normalizeFlightStats：schedule 缺失时退回 airport.times.scheduled.time24 拼机场日期", () => {
  const flight = {
    schedule: {},
    departureAirport: {
      iata: "SHA",
      date: "2026-12-24T08:00:00.000",
      times: { scheduled: { time24: "08:00" } },
    },
    arrivalAirport: {
      iata: "PEK",
      date: "2026-12-24T10:15:00.000",
      times: { scheduled: { time24: "10:15" } },
    },
  };
  const result = normalizeFlightStats(flight);
  assert.equal(result.departure.scheduled, "2026-12-24 08:00");
  assert.equal(result.departure.scheduledUTC, null);
  assert.equal(result.arrival.scheduled, "2026-12-24 10:15");
  assert.equal(result.arrival.scheduledUTC, null);
  assert.equal(result.departure.actual, null);
  assert.equal(result.arrival.actual, null);
});

test("normalizeFlightStats：字符串统一 trim，空串转 null", () => {
  const flight = arrivedFlight();
  flight.status.statusDescription = "  On time  ";
  flight.status.lastUpdatedText = "   ";
  flight.departureAirport.gate = "  59  ";
  flight.departureAirport.terminal = "   ";
  flight.arrivalAirport.baggage = "";
  flight.additionalFlightInfo.flightDuration = " 2h 15m ";
  flight.codeshares = [{ fs: " 3U ", flightNumber: " 5125 " }];

  const result = normalizeFlightStats(flight);

  assert.equal(result.status.description, "On time");
  assert.equal(result.status.lastUpdated, null);
  assert.equal(result.departure.gate, "59");
  assert.equal(result.departure.terminal, null);
  assert.equal(result.arrival.baggage, null);
  assert.equal(result.duration, "2h 15m");
  assert.deepEqual(result.codeshares, ["3U5125"]);
});

test("normalizeFlightStats：delay 分钟非有限数为 null，缺失为 null", () => {
  const flight = arrivedFlight();
  flight.status.delay = { departure: { minutes: "abc" }, arrival: { minutes: null } };
  let result = normalizeFlightStats(flight);
  assert.deepEqual(result.delay, { departure: null, arrival: null });

  flight.status.delay = { departure: { minutes: Infinity }, arrival: {} };
  result = normalizeFlightStats(flight);
  assert.deepEqual(result.delay, { departure: null, arrival: null });

  delete flight.status.delay;
  result = normalizeFlightStats(flight);
  assert.deepEqual(result.delay, { departure: null, arrival: null });
});

test("normalizeFlightStats：codeshares 缺失或含畸形项时只保留有效项", () => {
  const flight = arrivedFlight();
  flight.codeshares = [
    null,
    { fs: "3U", flightNumber: "5125" },
    { fs: "", flightNumber: "5126" },
    { fs: "MF" },
  ];
  const result = normalizeFlightStats(flight);
  assert.deepEqual(result.codeshares, ["3U5125"]);

  delete flight.codeshares;
  assert.deepEqual(normalizeFlightStats(flight).codeshares, []);
});

// ===================== queryFlightStats =====================

test("queryFlightStats：请求方法、URL 与请求头符合契约，成功返回归一数据", async () => {
  const flight = arrivedFlight();
  const { fetchImpl, calls } = captureFetch(() => okResponse(htmlPage({ flight })));

  const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });

  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(
    url,
    "https://www.flightstats.com/v2/flight-tracker/MU/5101?year=2026&month=12&date=24"
  );
  assert.equal(url, buildUrl("MU", "5101", "2026-12-24"));
  assert.equal(init.method, "GET");

  assert.deepEqual(Object.keys(init.headers).sort(), [
    "accept",
    "accept-language",
    "user-agent",
  ]);
  assert.equal(init.headers["user-agent"], `flight-query-skill/${SKILL_VERSION}`);
  assert.equal(init.headers.accept, "text/html");
  assert.equal(init.headers["accept-language"], "en-US");
  assert.equal("cookie" in init.headers, false);
  assert.equal("referer" in init.headers, false);
  assert.equal("origin" in init.headers, false);
  assert.ok(init.signal, "应携带 AbortSignal");

  assert.equal(result.success, true);
  assert.deepEqual(result.data, normalizeFlightStats(flight));
});

test("queryFlightStats：短航班号按补零后的 4 位数字发起请求", async () => {
  const cases = [
    ["CZ327", "https://www.flightstats.com/v2/flight-tracker/CZ/0327?year=2026&month=12&date=24"],
    ["MU510", "https://www.flightstats.com/v2/flight-tracker/MU/0510?year=2026&month=12&date=24"],
  ];
  for (const [flightNo, expectedUrl] of cases) {
    const { fetchImpl, calls } = captureFetch(() => okResponse(htmlPage({ flight: {} })));
    await queryFlightStats(flightNo, "2026-12-24", { fetchImpl });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, expectedUrl);
  }
});

test("queryFlightStats：航班号非法时返回参数错误且不发请求", async () => {
  for (const bad of ["CCA1501", "MU5101A", "", null, undefined]) {
    const { fetchImpl, calls } = captureFetch(() => okResponse(htmlPage({ flight: {} })));
    const result = await queryFlightStats(bad, "2026-12-24", { fetchImpl });
    assert.equal(calls.length, 0, `不应发请求: ${JSON.stringify(bad)}`);
    assert.equal(result.success, false);
    assert.equal(result.error, "参数错误");
    assert.equal(typeof result.message, "string");
    assert.ok(result.message.length > 0);
  }
});

test("queryFlightStats：日期非法时返回参数错误且不发请求", async () => {
  for (const bad of ["2026-12-32", "2026-02-30", "2026/12/24", "2026-2-3", "", null]) {
    const { fetchImpl, calls } = captureFetch(() => okResponse(htmlPage({ flight: {} })));
    const result = await queryFlightStats("MU5101", bad, { fetchImpl });
    assert.equal(calls.length, 0, `不应发请求: ${JSON.stringify(bad)}`);
    assert.equal(result.success, false);
    assert.equal(result.error, "参数错误");
  }
});

test("queryFlightStats：HTTP 非 2xx → error 为 上游拒绝", async () => {
  for (const status of [403, 429, 500, 502]) {
    const { fetchImpl } = captureFetch(() => failResponse(status, "<html>error</html>"));
    const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
    assert.equal(result.success, false);
    assert.equal(result.error, "上游拒绝");
    assert.ok(result.message.includes(String(status)));
  }
});

test("queryFlightStats：请求超时 → error 为 请求超时", async () => {
  const timeoutErrors = [
    () => {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      return err;
    },
    () => {
      const err = new Error("This operation was aborted");
      err.name = "AbortError";
      return err;
    },
    () => {
      const err = new TypeError("fetch failed");
      err.cause = new Error("timeout");
      err.cause.name = "TimeoutError";
      return err;
    },
  ];
  for (const makeError of timeoutErrors) {
    const { fetchImpl } = captureFetch(() => {
      throw makeError();
    });
    const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
    assert.equal(result.success, false);
    assert.equal(result.error, "请求超时");
    assert.equal(typeof result.message, "string");
  }
});

test("queryFlightStats：读取响应体超时 → error 为 请求超时", async () => {
  const { fetchImpl } = captureFetch(() => ({
    ok: true,
    status: 200,
    async text() {
      const err = new Error("aborted");
      err.name = "TimeoutError";
      throw err;
    },
  }));
  const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
  assert.equal(result.success, false);
  assert.equal(result.error, "请求超时");
});

test("queryFlightStats：fetch 抛错 → error 为 请求失败", async () => {
  const { fetchImpl } = captureFetch(() => {
    throw new TypeError("fetch failed");
  });
  const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
  assert.equal(result.success, false);
  assert.equal(result.error, "请求失败");
  assert.ok(result.message.includes("fetch failed"));
});

test("queryFlightStats：读取响应体失败 → error 为 请求失败", async () => {
  const { fetchImpl } = captureFetch(() => ({
    ok: true,
    status: 200,
    async text() {
      throw new Error("socket hang up");
    },
  }));
  const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
  assert.equal(result.success, false);
  assert.equal(result.error, "请求失败");
  assert.ok(result.message.includes("socket hang up"));
});

test("queryFlightStats：非 HTML 响应 → error 为 响应解析失败", async () => {
  for (const body of ['{"error":"unexpected"}', "plain text", ""]) {
    const { fetchImpl } = captureFetch(() => okResponse(body));
    const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
    assert.equal(result.success, false);
    assert.equal(result.error, "响应解析失败");
    assert.equal(typeof result.message, "string");
    assert.ok(result.message.length > 0);
  }
});

test("queryFlightStats：HTML 缺少 __NEXT_DATA__ → error 为 响应解析失败", async () => {
  const { fetchImpl } = captureFetch(() =>
    okResponse("<!DOCTYPE html><html><body>blocked</body></html>")
  );
  const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
  assert.equal(result.success, false);
  assert.equal(result.error, "响应解析失败");
});

test("queryFlightStats：flight 为空对象或键缺失 → error 为 无数据", async () => {
  const trackers = [{ flight: {} }, {}, { flight: null }];
  for (const tracker of trackers) {
    const { fetchImpl } = captureFetch(() => okResponse(htmlPage(tracker)));
    const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
    assert.equal(result.success, false);
    assert.equal(result.error, "无数据");
    assert.equal(typeof result.message, "string");
    assert.ok(result.message.length > 0);
  }
});

test("queryFlightStats：opts.baseUrl 覆盖默认域名", async () => {
  const { fetchImpl, calls } = captureFetch(() => okResponse(htmlPage({ flight: {} })));
  await queryFlightStats("MU5101", "2026-12-24", {
    fetchImpl,
    baseUrl: "https://example.com/",
  });
  assert.equal(
    calls[0].url,
    "https://example.com/v2/flight-tracker/MU/5101?year=2026&month=12&date=24"
  );
});

test("queryFlightStats：所有失败分支均返回 { success:false, error, message } 且不抛异常", async () => {
  const allowed = new Set([
    "参数错误",
    "请求超时",
    "请求失败",
    "上游拒绝",
    "响应解析失败",
    "无数据",
  ]);
  const scenarios = [
    () => failResponse(403, "forbidden"),
    () => okResponse("not html"),
    () => okResponse(htmlPage({ flight: {} })),
    () => okResponse(htmlPage({})),
    () => {
      throw new TypeError("fetch failed");
    },
    () => {
      const err = new Error("timeout");
      err.name = "TimeoutError";
      throw err;
    },
  ];
  for (const responder of scenarios) {
    const { fetchImpl } = captureFetch(responder);
    const result = await queryFlightStats("MU5101", "2026-12-24", { fetchImpl });
    assert.equal(result.success, false);
    assert.ok(allowed.has(result.error), `未预期的 error: ${result.error}`);
    assert.equal(typeof result.message, "string");
    assert.ok(result.message.length > 0);
  }
});
