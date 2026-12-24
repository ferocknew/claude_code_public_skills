/**
 * lib/api.js 单元测试
 * 全部使用 fetchImpl 注入替身，不发真实网络请求。
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SKILL_VERSION,
  ENDPOINT,
  query,
  queryFlight,
  queryRoute,
} = require("../lib/api");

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

const SUCCESS_BODY = { rt: 4, rtmsg: "服务请求成功", oq: "MU5101", flst: [] };

test("queryFlight 发出正确的 POST 请求（方法、URL、请求体、请求头）", async () => {
  const { fetchImpl, calls } = captureFetch(() => okResponse(SUCCESS_BODY));

  await queryFlight("MU5101", "2026-12-25", { fetchImpl });

  assert.equal(calls.length, 1);
  const { url, init } = calls[0];

  assert.equal(url, ENDPOINT);
  assert.equal(init.method, "POST");

  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body).sort(), [
    "aCode",
    "dCode",
    "extparam",
    "flightNo",
    "queryType",
    "srchDate",
    "token",
  ]);
  assert.equal(body.queryType, 1);
  assert.equal(body.flightNo, "MU5101");
  assert.equal(body.srchDate, "2026-12-25");
  assert.equal(body.dCode, "");
  assert.equal(body.aCode, "");
  assert.equal(body.extparam, "");
  assert.equal(body.token, null);
  assert.equal("head" in body, false);

  assert.equal(init.headers["content-type"], "application/json");
  assert.equal(init.headers.accept, "application/json");
  assert.equal(init.headers["user-agent"], `flight-query-skill/${SKILL_VERSION}`);
  assert.deepEqual(Object.keys(init.headers).sort(), [
    "accept",
    "content-type",
    "user-agent",
  ]);
  assert.equal("cookie" in init.headers, false);
  assert.equal("referer" in init.headers, false);
  assert.equal("origin" in init.headers, false);
  assert.ok(init.signal, "应携带 AbortSignal");
});

test("queryRoute 请求体 queryType === 2 且 flightNo 为空串", async () => {
  const { fetchImpl, calls } = captureFetch(() => okResponse(SUCCESS_BODY));

  await queryRoute("SHA", "BJS", "2026-12-25", { fetchImpl });

  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.queryType, 2);
  assert.equal(body.dCode, "SHA");
  assert.equal(body.aCode, "BJS");
  assert.equal(body.flightNo, "");
  assert.equal(body.srchDate, "2026-12-25");
});

test("成功响应原样透传 data", async () => {
  const { fetchImpl } = captureFetch(() => okResponse(SUCCESS_BODY));

  const result = await queryFlight("MU5101", "2026-12-25", { fetchImpl });

  assert.equal(result.success, true);
  assert.deepEqual(result.data, SUCCESS_BODY);
});

test("HTTP 500 → error 为 上游拒绝", async () => {
  const { fetchImpl } = captureFetch(() => failResponse(500, "Internal Server Error"));

  const result = await queryFlight("MU5101", "2026-12-25", { fetchImpl });

  assert.equal(result.success, false);
  assert.equal(result.error, "上游拒绝");
  assert.equal(typeof result.message, "string");
  assert.ok(result.message.length > 0);
});

test("HTTP 200 且 Ack === Failure → error 为 上游拒绝 且 message 含上游 Errors.Message", async () => {
  const upstreamMsg = "参数 srchDate 格式错误";
  const { fetchImpl } = captureFetch(() =>
    okResponse({
      ResponseStatus: {
        Ack: "Failure",
        Errors: [{ Message: upstreamMsg }],
      },
    })
  );

  const result = await queryFlight("MU5101", "2026-12-25", { fetchImpl });

  assert.equal(result.success, false);
  assert.equal(result.error, "上游拒绝");
  assert.ok(result.message.includes(upstreamMsg));
});

test("响应体非 JSON → error 为 响应解析失败", async () => {
  const { fetchImpl } = captureFetch(() => okResponse("<html>oops</html>"));

  const result = await queryFlight("MU5101", "2026-12-25", { fetchImpl });

  assert.equal(result.success, false);
  assert.equal(result.error, "响应解析失败");
  assert.equal(typeof result.message, "string");
  assert.ok(result.message.length > 0);
});

test("fetch 抛 TypeError('fetch failed') → error 为 请求失败", async () => {
  const { fetchImpl } = captureFetch(() => {
    throw new TypeError("fetch failed");
  });

  const result = await queryFlight("MU5101", "2026-12-25", { fetchImpl });

  assert.equal(result.success, false);
  assert.equal(result.error, "请求失败");
  assert.equal(typeof result.message, "string");
  assert.ok(result.message.includes("fetch failed"));
});

test("fetch 抛 TimeoutError → error 为 请求超时", async () => {
  const { fetchImpl } = captureFetch(() => {
    const err = new Error("The operation was aborted due to timeout");
    err.name = "TimeoutError";
    throw err;
  });

  const result = await queryFlight("MU5101", "2026-12-25", { fetchImpl });

  assert.equal(result.success, false);
  assert.equal(result.error, "请求超时");
  assert.equal(typeof result.message, "string");
  assert.ok(result.message.length > 0);
});

test("opts.endpoint 覆盖生效", async () => {
  const custom = "https://example.com/custom-endpoint";
  const { fetchImpl, calls } = captureFetch(() => okResponse(SUCCESS_BODY));

  const result = await queryFlight("MU5101", "2026-12-25", {
    fetchImpl,
    endpoint: custom,
  });

  assert.equal(calls[0].url, custom);
  assert.equal(result.success, true);
});

test("所有失败分支均返回 { success:false, error, message } 且不抛异常", async () => {
  const scenarios = [
    () => failResponse(502, "bad gateway"),
    () => okResponse({ ResponseStatus: { Ack: "Failure", Errors: [] } }),
    () => okResponse("not json"),
    () => {
      throw new TypeError("fetch failed");
    },
    () => {
      const err = new Error("timeout");
      err.name = "AbortError";
      throw err;
    },
  ];

  for (const responder of scenarios) {
    const { fetchImpl } = captureFetch(responder);
    const result = await queryFlight("MU5101", "2026-12-25", { fetchImpl });
    assert.equal(result.success, false);
    assert.equal(typeof result.error, "string");
    assert.equal(typeof result.message, "string");
    assert.ok(result.message.length > 0);
  }

  // query() 直接调用同样不抛异常
  const { fetchImpl } = captureFetch(() => {
    throw new TypeError("fetch failed");
  });
  const direct = await query(
    { queryType: 2, flightNo: "", dCode: "SHA", aCode: "BJS", srchDate: "2026-12-25" },
    { fetchImpl }
  );
  assert.equal(direct.success, false);
  assert.equal(direct.error, "请求失败");
});
