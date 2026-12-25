---
specs: []
---

# 需求规格说明：flight-query 并入 FlightStats 第二数据源

## 基础元数据

| 属性 | 内容 |
| :--- | :--- |
| 需求编号 | REQ-20261224-02 |
| 创建日期 | 2026-12-24 |
| 当前状态 | [x] 已验证 |
| 责任人 | main |
| 关联分支 / PR | main |
| 涉及模块 | Skill / Bundled（Node.js） |

---

## 1. 背景与价值

携程接口只给计划起降时间与出发 `estimatedTime`，没有实际起降时间、延误分钟、登机口、行李转盘、机型。FlightStats 网页 SSR 数据（`__NEXT_DATA__`）有这些字段，但可查窗口只有约 3 天、未来日期的取消状态不可信、单次耗时 7–10 秒。两者互补：携程做主源，FlightStats 做增强源。

用户裁决（2026-12-24）：

- `flight` 命令始终并行双查。
- 按字段分工，冲突并列并标注来源。
- 英文机场名与状态文案中文化，未知值保留英文原文。
- 不收录 traveloka-flight-status（实测其「实际时间」恒等于计划时间，无独占价值）。

## 2. 功能范围

### 2.1 交付范围 (In-Scope)

- [x] 新增 `lib/flightstats.js`：页面抓取、`__NEXT_DATA__` 提取、字段归一
- [x] 新增 `lib/merge.js`：按字段分工合并、冲突并列、中文化
- [x] `flight` 命令并行双查；`--ctrip-only` 跳过 FlightStats
- [x] FlightStats 失败、超时或无数据时不影响携程结果
- [x] 单元测试：两个新模块 + `cmdFlight` 双查路径
- [x] 更新 `flight-query/SKILL.md`、根 `CLAUDE.md`、`README.md`

### 2.2 坚决不做的非目标 (Explicit Non-Goals)

- 不做航线查询的 FlightStats 增强（FlightStats 无航线列表接口）。
- 不做北京时间换算，输出机场当地时间与 UTC 原文。
- 不新建机场中英文映射表，用携程同航班的中文名。
- 不伪装浏览器 UA（实测诚实 UA 返回 200 且数据完整）。
- 不收录 traveloka-flight-status。

## 3. 验收标准

### 场景 1：已飞完航班

- **Given** 航班已到达。
- **When** 执行 `node skill.js flight MU5101 --date <当天>`。
- **Then** 计划时间、航站楼、状态、取消标记、共享航班来自携程；实际起降时间、延误分钟、登机口、行李转盘、机型来自 FlightStats；`conflicts` 列出两源不一致的字段。

### 场景 2：FlightStats 不可用

- **Given** FlightStats 超时、返回 403、无 `__NEXT_DATA__` 或该航班无数据。
- **When** 执行 `flight` 查询。
- **Then** 仍返回携程结果，退出码 0，`flightstats` 为 `null`，`sources.flightstats` 写明原因。

### 场景 3：携程失败

- **Given** 携程返回 `rt=1001`、`rt=1002`、`rt=2` 或传输失败。
- **When** 执行 `flight` 查询。
- **Then** 按现有契约返回错误与退出码 1，不合并 FlightStats 数据。

### 场景 4：跳过增强源

- **When** 执行 `node skill.js flight MU5101 --ctrip-only`。
- **Then** 不发起 FlightStats 请求。

### 场景 5：参数非法

- **When** 日期或航班号非法。
- **Then** 两个源都不发请求，返回 `参数错误`，退出码 1。

## 4. 契约（冻结）

### 4.1 `lib/flightstats.js`

导出：`{ SKILL_VERSION, BASE, DEFAULT_TIMEOUT_MS, buildUrl, splitFlightNo, extractNextData, pickFlight, normalizeFlightStats, queryFlightStats }`。

- `BASE = "https://www.flightstats.com"`，`DEFAULT_TIMEOUT_MS = 20000`。
- `buildUrl(airline, number, date)`，`date` 为 `YYYY-MM-DD`，返回 `${BASE}/v2/flight-tracker/${airline}/${number}?year=Y&month=M&date=D`。
- `splitFlightNo(flightNo)`：输入已归一化的航班号（大写、无分隔符）。航司码必须恰好 2 个字符；数字部分 1–4 位，左补零到 4 位；带后缀字母或三字航司码返回 `{ ok:false, reason }`。成功返回 `{ ok:true, airline, number }`。
- `extractNextData(html)`：定位 `__NEXT_DATA__ = ` 后用括号配对提取 JSON，必须感知字符串与转义；失败返回 `null`。
- `pickFlight(nextData)`：读 `props.initialState.flightTracker.flight`，返回 `{ state:"data", flight }`、`{ state:"empty" }`（空对象）或 `{ state:"missing" }`（键缺失或非对象）。
- `queryFlightStats(flightNo, date, opts)`：`opts` 支持 `{ fetchImpl, timeoutMs, baseUrl }`；不抛异常；返回 `{ success:true, data }` 或 `{ success:false, error, message }`。`error` 取值：`参数错误`、`请求超时`、`请求失败`、`上游拒绝`、`响应解析失败`、`无数据`。
- 请求头只发 `user-agent: flight-query-skill/${SKILL_VERSION}`、`accept: text/html`、`accept-language: en-US`；不发 cookie、referer、origin。

`normalizeFlightStats(flight)` 输出：

```js
{
  status: { raw, description, cancelled, diverted, lastUpdated },
  departure: { iata, name, terminal, gate, timeZone, scheduled, scheduledUTC, actual },
  arrival: { iata, name, terminal, gate, baggage, timeZone, scheduled, scheduledUTC, actual },
  delay: { departure, arrival },
  aircraft, duration, operatedBy,
  codeshares: ["3U5125"]
}
```

- `actual` 为 `null` 或 `{ time, timeUTC, kind, runway }`。
- `scheduled` 与 `actual.time` 取**机场当地时间字面值**：`schedule.scheduledDeparture`（形如 `2026-12-25T08:00:00.000`）把 `T` 换成空格并去掉毫秒；该字段缺失时退回 `airport.times.scheduled.time24` 拼查询日期。**不做任何时区换算。**
- `scheduledUTC` 与 `actual.timeUTC` 原样透传 `schedule.*UTC`。
- `actual.kind`：`estimatedActual*Title === "Actual"` 为 `"actual"`，否则为 `"estimated"`（含 `null`）。**不得把预估值标成实际值。**
- `actual.runway` 取 `estimatedActual*Runway`，缺失为 `false`。
- `status.cancelled`：`status.status === "Cancelled" || flightNote.canceled === true`。
- `delay.departure` / `delay.arrival` 取 `status.delay.*.minutes`，非有限数为 `null`。
- `codeshares` 由 `fs + flightNumber` 拼接，无则空数组。
- 字符串统一 trim，空串转 `null`。

### 4.2 `lib/merge.js`

导出 `{ toChineseStatus, mergeFlight }`。纯函数，不发网络、不读文件、不抛异常。

`mergeFlight(ctripFlight, fs)` 返回 `{ flight, source, conflicts }`：

- `flight` 是 `ctripFlight` 的浅拷贝，新增 `flightstats` 与 `conflicts` 两个键；不改动携程已有字段。
- `fs` 成功时 `flight.flightstats` 为归一对象，否则为 `null`。
- `source` 为 `{ ctrip: true, flightstats }`，`flightstats` 取 `"ok"`、`fs.error` 或 `"未查询"`。
- `conflicts` 为 `[{ field, ctrip, flightstats }]`，`field` 取值 `cancelled`、`status`、`departure.time`、`arrival.time`；两源一致则不列。

字段分工：

| 字段 | 来源 |
| :--- | :--- |
| 计划起降时间、航站楼、状态、取消标记、共享航班 | 携程 |
| 实际/预计起降时间、延误分钟、登机口、行李转盘、机型、时长、备降、最后更新 | FlightStats |

中文化规则：

- 机场名：`fs.departure.iata === ctripFlight.departure.code` 时用 `ctripFlight.departure.airport`，否则保留 FlightStats 英文名；到达同理。
- 状态映射：`Scheduled`→航班计划、`On time`→准点、`Delayed`→航班延误、`Cancelled`→航班取消、`Diverted`→航班备降、`Departed`→航班起飞、`Arrived`/`Landed`→航班到达、`In flight`→飞行中、`Unknown`→未知；未映射的值返回原文。
- `status.description`（如 `Delayed by 19m`）保留英文原文。

### 4.3 `lib/commands.js` 与 `run.js`

- `resolveDeps` 新增 `fs`，缺省用真实模块；测试必须注入替身。
- `cmdFlight` 在参数校验通过后用 `Promise.all` 并行发起两个源；FlightStats 抛出的异常转成 `{ success:false, error:"请求失败", message }`。
- 携程失败时按现有契约返回错误，不合并。
- `data` 新增 `sources: { ctrip, flightstats }`；每条 flight 带 `flightstats` 与 `conflicts`。
- `--table` 表格列不变，在表格下方追加 FlightStats 明细块；无数据时追加一行说明原因。
- `run.js` 的 `BOOLEAN_OPTIONS` 增加 `ctrip-only`。
- `route` 与 `cities` 不变。

## 5. 影响面与风险

- **耗时**：`flight` 查询从 0.1 秒变为 7–10 秒（FlightStats 主导，并行不省墙钟）；`--ctrip-only` 可退回。
- **页面结构**：`__NEXT_DATA__` 路径变化时 FlightStats 增强失效，携程结果仍可用。
- **未来日期**：FlightStats 的取消状态不可信，冲突以 `conflicts` 并列呈现，不覆盖携程值。
- **回滚**：删除两个新模块并还原 `commands.js`、`run.js` 即可。

## 6. 验证

```bash
cd flight-query
node --test tests/*.test.js
node build.js
node skill.js flight MU5101 --date <当天>
node skill.js flight MU5101 --date <当天> --ctrip-only
```

- [x] 单测全绿
- [x] `node build.js` 生成 `skill.js`，空目录可独立运行
- [x] 真实接口：已到达航班返回实际起降时间；FlightStats 无数据时仍返回携程结果
- [x] 脱敏扫描无命中
