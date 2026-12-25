---
name: flight-query
version: 1.1.0
display_name: 航班动态查询
display_name_en: Flight Status Query
description: 当用户要求"查询航班动态"、"查航班信息"、"航班几点起飞"、"航班是否延误/取消"、"查航班实际起降时间"、"查航班状态"、"查某条航线的航班"、"上海到北京有哪些航班"时使用此 skill。并行查询携程与 FlightStats 双数据源：按航班号查单个航班动态（含实际/预计起降时间、延误分钟、登机口、行李转盘与机型）、按航线查当日航班列表、查内置城市码表；只提供查询能力，不提供订票、改签等任何写入操作。
description_zh: 零依赖双数据源航班动态查询工具：并行查询携程与 FlightStats，按航班号查计划与实际起降时间、航站楼、登机口、行李转盘、延误与取消状态，按航线查当日航班列表并折叠共享航班，内置 288 个城市码与机场码映射。
description_en: Zero-dependency flight status query tool with dual sources (Ctrip primary + FlightStats enrichment). Look up a flight by flight number for scheduled and actual departure/arrival times, delays, gates, baggage and aircraft, or list flights on a route for a given date. Read-only: no booking or changes.
skill_version: 261224.225814
---

# 航班动态查询 (flight-query)

查询携程与 FlightStats 双数据源航班动态，零依赖单文件 `skill.js` 即开即用；仅有查询能力，不涉及订票、改签或任何账号操作。

## 快速开始

```bash
# 查询指定日期单个航班动态
node skill.js flight MU5101 --date 2026-12-25

# 查询今日航班动态（省略 --date 默认上海时区今天）
node skill.js flight CA1831

# 仅查携程数据源，跳过 FlightStats（约 0.1 秒返回）
node skill.js flight MU5101 --date 2026-12-25 --ctrip-only

# 查询已到达航班（表格下方附 FlightStats 明细：实际起降时间、延误分钟、登机口与行李转盘）
node skill.js flight CA1502 --date 2026-12-23 --table

# 查询上海到北京的当日航班（共享航班默认折叠）
node skill.js route 上海 北京 --date 2026-12-25

# 机场码自动映射为城市码，表格输出并展开共享航班
node skill.js route SHA PEK --date 2026-12-25 --all --table

# 查询城市码表
node skill.js cities --query 上海
```

## 命令总表

| 命令 | 参数 | 说明 | 类型 |
|---|---|---|---|
| `flight <flightNo>` | `--date`、`--ctrip-only`、`--table`、`--json` | 并行查询携程与 FlightStats 两个数据源，返回单个航班动态（计划/实际起降时间、航站楼、状态、共享航班等） | 查询 |
| `route <from> <to>` | `--date`、`--all`、`--table`、`--json` | 查询航线当日航班列表（仅携程），默认折叠共享航班 | 查询 |
| `cities` | `--query`、`--table`、`--json` | 列出内置城市码表，可按城市码或城市名过滤 | 查询 |

## 选项

| 选项 | 适用命令 | 说明 |
|---|---|---|
| `--date <YYYY-MM-DD>` | `flight` / `route` | 查询日期，默认上海时区今天；须为真实日历日 |
| `--query <关键词>` | `cities` | 按城市码或城市名过滤，忽略大小写，同时匹配全名与去括号基名 |
| `--all` | `route` | 展开共享航班，默认折叠 |
| `--ctrip-only` | `flight` | 跳过 FlightStats，仅查携程，退回毫秒级响应（约 0.1 秒） |
| `--table` | 全部 | 输出对齐表格；默认输出 JSON |
| `--json` | 全部 | 输出 JSON（默认行为的显式别名），优先级高于 `--table` |
| `-h, --help` | — | 显示帮助 |
| `-v, --version` | — | 显示版本 |

带值选项支持 `--opt value` 与 `--opt=value` 两种写法；`--table` / `--json` / `--all` / `--ctrip-only` 为布尔开关，不会吞掉后面的位置参数。

## 双数据源

`flight` 命令在参数校验通过后用 `Promise.all` 并行查询携程与 FlightStats，按字段分工并列呈现，不做覆盖。

| 字段 | 来源 |
|---|---|
| 计划起降时间、航站楼、状态、取消标记、共享航班 | 携程 |
| 实际/预计起降时间、延误分钟、登机口、行李转盘、机型、时长、备降、最后更新 | FlightStats |

- 携程字段永不被覆盖；FlightStats 归一结果整体放在 `flight.flightstats`，两源不一致的字段在 `flight.conflicts` 列出。
- `sources: { ctrip, flightstats }`：`ctrip` 为 `true`；`flightstats` 取值为 `ok`（成功）、`未查询`（`--ctrip-only`）或错误名：`请求超时`、`请求失败`、`上游拒绝`、`响应解析失败`、`无数据`、`参数错误`。
- 实际与预计：`flightstats.departure.actual.kind`（到达同理）为 `actual` 表示上游明确标注的实际时间，其余（含预估值）为 `estimated`；`--table` 输出中预估值标「预计」，不会标成实际。
- 可查窗口：FlightStats 约支持今天往前 3 天到往后 2 天，超出窗口返回「无数据」，不影响携程结果。
- 未来日期取消状态可能分歧：携程较早标记取消、FlightStats 仍报 `Scheduled` 时，以 `conflicts` 并列呈现，不覆盖携程值。
- 耗时：双查约 1.4–3.5 秒（FlightStats 主导），`--ctrip-only` 约 0.1 秒。
- `route` 与 `cities` 不查 FlightStats。

## 城市输入说明

`route` 的出发/到达城市支持三种写法，均解析为携程城市码：

- 城市码：`SHA`、`BJS`（忽略大小写）
- 机场三字码：`PEK`、`PVG` 等 27 个常用机场码，自动映射为对应城市码
- 中文名：`上海`、`北京`，也支持带后缀的全名（`洛杉矶(美国)`）与去后缀基名（`洛杉矶`）

**航线查询只认携程城市码，直接传机场码给上游会静默返回空列表**，因此工具内置了机场码到城市码的映射。内置 288 个城市码，可用 `cities --query <关键词>` 查询；表里没有的城市会明确报「未知城市」，不会静默返回空。

## 输出字段说明

默认输出 JSON。`flight` / `route` 结果包含 `query`（回显查询条件）、`count`（本次返回条数）、`flights[]`；`route` 额外含 `total`（原始条数）与 `codeshareHidden`（被折叠的共享航班数）。`cities` 结果包含 `query`、`count`、`cities[]`（`code`、`name`）。

`flights[]` 每项字段：

| 字段 | 说明 |
|---|---|
| `flightNo` | 航班号（已归一化） |
| `airline` | 航司信息 `{ code, name }` |
| `departure` | 出发信息 `{ code, airport, terminal, time, estimatedTime, zone }` |
| `arrival` | 到达信息 `{ code, airport, terminal, time, zone, dayInterval, arriveDate }` |
| `status` | 航班状态文本 |
| `cancelled` | 是否取消（布尔值） |
| `codeshare` | 共享航班 `{ flightNo, airline }`，无共享时为 `null` |
| `delayReason` | 延误原因，通常为 `null` |
| `flightstats` | FlightStats 归一对象，未成功时为 `null`（仅 `flight` 命令提供） |
| `conflicts` | 两源不一致字段列表 `[{ field, ctrip, flightstats }]`，无冲突为 `[]`（仅 `flight` 命令提供） |

`flightstats` 内部字段：

| 字段 | 说明 |
|---|---|
| `status.raw` | 状态英文原文（如 `Arrived`） |
| `status.zh` | 状态中文化结果；未映射的值返回原文 |
| `status.description` | 状态补充说明原文（如 `Delayed by 19m`） |
| `status.cancelled` | 是否取消 |
| `status.diverted` | 是否备降 |
| `status.lastUpdated` | 最后更新时间文本 |
| `departure` / `arrival` | `iata`、`name`（已中文化）、`terminal`、`gate`、`baggage`（仅到达）、`timeZone`、`scheduled`、`scheduledUTC`、`actual` |
| `departure.actual` / `arrival.actual` | `null` 或 `{ time, timeUTC, kind, runway }`；`kind` 为 `actual` 或 `estimated` |
| `delay.departure` / `delay.arrival` | 延误分钟数，非有限数为 `null` |
| `aircraft` | 机型名称 |
| `duration` | 计划飞行时长文本 |
| `operatedBy` | 实际承运方标签 |
| `codeshares` | FlightStats 共享航班号数组，无则为 `[]` |

补充说明：

- `scheduled` 与 `actual.time` 为**机场当地时间**字面值，不做时区换算；`scheduledUTC` 与 `actual.timeUTC` 为上游 UTC 原值。
- `conflicts` 中 `field` 取值：`cancelled`、`status`、`departure.time`、`arrival.time`；两源一致或任一侧缺失不列入。
- `departure.estimatedTime`：预计起飞时间，无预计值时为 `null`。
- `arrival.dayInterval`：到达跨天数偏移；`arrival.arriveDate`：到达日期。
- `departure.zone` / `arrival.zone`：出发/到达时区偏移。
- 缺失字段统一为 `null`；`--table` 输出中缺失值显示为 `-`。

## 状态取值

`status` 为以下之一：`航班计划`、`正在登机`、`航班起飞`、`航班到达`、`航班取消`。`cancelled` 在状态为 `航班取消` 或上游标记取消时为 `true`。

## 限制与常见问题

1. **日期格式与可查范围**：日期必须严格为 `YYYY-MM-DD` 且是真实日历日（如 `2026-02-30` 会被拒绝）；上游仅支持今天往前 4 天起的日期，越界返回「参数错误」。
2. **不提供票价，也不支持批量**：接口只返回航班动态，无票价；一次只能查一个航班号或一条航线，不支持日期区间与多航班号批量查询。
3. **航班号不做前缀补全**：`MU510` 会按原样查询并可能命中另一个真实航班，而不是 `MU5101`，请传完整航班号；航班号忽略大小写、空格与连字符，`mu-5101` 归一化为 `MU5101`。
4. **共享航班折叠**：`route` 默认折叠共享航班，且只折叠承运航班也在本次结果集中的条目（承运航班不在结果集中时保留，避免丢数据）；`--all` 展开全部。
5. **城市码表静态、数据非官方**：城市码表为内置静态数据，无法在线检索（上游城市字典接口已 403），表里没有的城市会明确报「未知城市」；数据来自携程公开接口，非官方契约，字段与可用性可能变化，仅供参考。
6. **FlightStats 可查窗口约 3 天**：仅支持今天往前 3 天到往后 2 天，超出窗口返回「无数据」，不影响携程结果（`sources.flightstats` 为 `无数据`）。
7. **FlightStats 不支持的航班号**：三字航司码（如 `CCA1501`）与带字母后缀的航班号（如 `CA1831A`）会返回「参数错误」，此时携程结果仍可用；若携程也拒绝，则整体报错。
8. **FlightStats 页面结构变化**：其数据取自页面内嵌 JSON，结构变化时增强失效（`响应解析失败`），携程结果仍可用。

## 隐私与合规

- 不发送任何 cookie 或登录凭据，无需配置环境变量或 `.env`。
- 携程请求只包含城市码、航班号与日期三类查询参数。
- FlightStats 请求只发 `user-agent`（诚实标识 `flight-query-skill/<版本>`）、`accept`、`accept-language` 三个请求头，不伪装浏览器，不发 cookie / referer / origin。
- 工具只读，不产生任何账号或订单操作。
