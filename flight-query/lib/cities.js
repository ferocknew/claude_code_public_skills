/**
 * 城市解析（纯函数，无网络、无文件读写）
 *
 * 解析顺序：① 3 位大写城市码 → ② 机场三字码映射 → ③ 中文城市名（全名或去括号基名）。
 * 成功结果里的 name 统一取 CITIES[code]（携程 oq 回显原文），与用户输入形式无关，
 * 下游可稳定拿到规范城市名。
 */

const { CITIES, AIRPORT_TO_CITY } = require("./cities_data");

const CITY_CODE_RE = /^[A-Za-z]{3}$/;
const PAREN_SUFFIX_RE = /\([^()]*\)$/;
const HINT = "可用 node skill.js cities --query <关键词> 查看支持的城市";

function toBaseName(name) {
  return name.replace(PAREN_SUFFIX_RE, "");
}

const NAME_TO_CODE = new Map();
const BASE_NAME_TO_CODE = new Map();
for (const [code, name] of Object.entries(CITIES)) {
  NAME_TO_CODE.set(name, code);
  BASE_NAME_TO_CODE.set(toBaseName(name), code);
}

const SORTED_CITIES = Object.keys(CITIES)
  .sort()
  .map((code) => ({ code, name: CITIES[code] }));

function unknownCity(raw) {
  return {
    ok: false,
    error: "未知城市",
    message: `未知城市: ${raw}。${HINT}`,
  };
}

function resolveCity(input) {
  if (input === null || input === undefined) {
    return { ok: false, error: "参数错误", message: "城市不能为空" };
  }
  if (typeof input !== "string") {
    return { ok: false, error: "参数错误", message: "城市必须是字符串" };
  }
  const raw = input.trim();
  if (raw === "") {
    return { ok: false, error: "参数错误", message: "城市不能为空" };
  }

  // 仅接受恰好 3 位字母，数字或更长字母串一律走失败分支，不做前缀猜测
  if (CITY_CODE_RE.test(raw)) {
    const code = raw.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(CITIES, code)) {
      return { ok: true, code, name: CITIES[code], source: "city-code" };
    }
    // 航线查询只接受城市码，机场码会静默返回空列表，故需映射
    if (Object.prototype.hasOwnProperty.call(AIRPORT_TO_CITY, code)) {
      const mapped = AIRPORT_TO_CITY[code];
      return { ok: true, code: mapped, name: CITIES[mapped], source: "airport-code" };
    }
    return unknownCity(raw);
  }

  const fullHit = NAME_TO_CODE.get(raw);
  if (fullHit) {
    return { ok: true, code: fullHit, name: CITIES[fullHit], source: "city-name" };
  }
  const baseHit = BASE_NAME_TO_CODE.get(raw);
  if (baseHit) {
    return { ok: true, code: baseHit, name: CITIES[baseHit], source: "city-name" };
  }
  return unknownCity(raw);
}

function listCities(options) {
  const opts = options || {};
  const query = typeof opts.query === "string" ? opts.query.trim().toLowerCase() : "";
  const list = query === ""
    ? SORTED_CITIES
    : SORTED_CITIES.filter(({ code, name }) =>
      code.toLowerCase().includes(query) ||
      name.toLowerCase().includes(query) ||
      toBaseName(name).toLowerCase().includes(query)
    );
  return list.map(({ code, name }) => ({ code, name }));
}

module.exports = { resolveCity, listCities };
