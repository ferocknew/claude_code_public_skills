const test = require("node:test");
const assert = require("node:assert/strict");

const { resolveCity, listCities } = require("../lib/cities");
const { CITIES, AIRPORT_TO_CITY } = require("../lib/cities_data");

test("数据表完整性：键无重叠、映射目标存在、基名唯一", () => {
  assert.equal(Object.keys(CITIES).length, 288);
  assert.equal(Object.keys(AIRPORT_TO_CITY).length, 27);

  const overlap = Object.keys(AIRPORT_TO_CITY).filter((k) => k in CITIES);
  assert.deepEqual(overlap, []);

  const missing = Object.entries(AIRPORT_TO_CITY).filter(([, v]) => !(v in CITIES));
  assert.deepEqual(missing, []);

  const bases = Object.values(CITIES).map((n) => n.replace(/\([^()]*\)$/, ""));
  assert.equal(new Set(bases).size, bases.length);
});

test("3 位城市码：大小写与首尾空格均归一化", () => {
  assert.deepEqual(resolveCity("SHA"), { ok: true, code: "SHA", name: "上海", source: "city-code" });
  assert.deepEqual(resolveCity("sha"), { ok: true, code: "SHA", name: "上海", source: "city-code" });
  assert.deepEqual(resolveCity("  Bjs  "), { ok: true, code: "BJS", name: "北京", source: "city-code" });
});

test("机场三字码映射到城市码，name 取自 CITIES", () => {
  const cases = [
    ["PEK", "BJS"],
    ["NRT", "TYO"],
    ["PVG", "SHA"],
  ];
  for (const [airport, city] of cases) {
    const r = resolveCity(airport);
    assert.equal(r.ok, true);
    assert.equal(r.code, city);
    assert.equal(r.name, CITIES[city]);
    assert.equal(r.source, "airport-code");
  }
  assert.equal(resolveCity("pek").code, "BJS");
});

test("中文全名与去括号基名均解析到同一城市码", () => {
  assert.deepEqual(resolveCity("洛杉矶(美国)"), {
    ok: true,
    code: "LAX",
    name: "洛杉矶(美国)",
    source: "city-name",
  });
  assert.deepEqual(resolveCity("洛杉矶"), {
    ok: true,
    code: "LAX",
    name: "洛杉矶(美国)",
    source: "city-name",
  });
  assert.equal(resolveCity(" 洛杉矶 ").code, "LAX");
});

test("常见中文城市名", () => {
  assert.equal(resolveCity("上海").code, "SHA");
  assert.equal(resolveCity("纽约").code, "NYC");
  assert.equal(resolveCity("中国香港").code, "HKG");
  assert.equal(resolveCity("上海").source, "city-name");
});

test("失败分支：空值、未知码、超长字母、数字、未知中文名", () => {
  for (const bad of ["", "   "]) {
    const r = resolveCity(bad);
    assert.equal(r.ok, false);
    assert.equal(r.error, "参数错误");
    assert.equal(r.message, "城市不能为空");
  }

  for (const bad of ["ZZZ", "SHAA", "2", "火星"]) {
    const r = resolveCity(bad);
    assert.equal(r.ok, false);
    assert.equal(r.error, "未知城市");
    assert.equal(typeof r.message, "string");
    assert.match(r.message, /node skill\.js cities --query/);
  }

  for (const bad of [null, undefined, 123, {}]) {
    const r = resolveCity(bad);
    assert.equal(r.ok, false);
    assert.equal(r.error, "参数错误");
    assert.equal(typeof r.message, "string");
  }
});

test("listCities：全量按 code 升序", () => {
  const all = listCities();
  assert.equal(all.length, 288);
  const codes = all.map((c) => c.code);
  assert.deepEqual(codes, [...codes].sort());
  for (const item of all) {
    assert.deepEqual(Object.keys(item).sort(), ["code", "name"]);
    assert.equal(item.name, CITIES[item.code]);
  }
  assert.deepEqual(listCities({}), all);
  assert.deepEqual(listCities({ query: "" }), all);
});

test("listCities：query 对 code 与 name 大小写不敏感子串匹配", () => {
  const byName = listCities({ query: "上海" });
  assert.ok(byName.some((c) => c.code === "SHA"));

  const lower = listCities({ query: "sha" });
  assert.deepEqual(lower, listCities({ query: "SHA" }));
  assert.ok(lower.some((c) => c.code === "SHA"));

  const base = listCities({ query: "洛杉矶" });
  assert.ok(base.some((c) => c.code === "LAX"));

  assert.deepEqual(listCities({ query: "zzz" }), []);
});
