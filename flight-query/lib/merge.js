/**
 * 双数据源合并层：按字段分工并列呈现、冲突记录与中文化
 *
 * 字段分工（契约冻结）：
 * - 携程：计划起降时间、航站楼、状态、取消标记、共享航班。
 * - FlightStats：实际/预计起降时间、延误分钟、登机口、行李转盘、机型、时长、备降、最后更新。
 *
 * 合并只做并列呈现，不做覆盖：携程已有字段原样保留，FlightStats 归一对象整体放入
 * flight.flightstats。中文化只作用于 flight.flightstats 内部，且不改动传入的 fs.data。
 * 本模块为纯函数：不发网络、不读文件、不依赖时间、不抛异常。
 */

// 状态英文原文 → 中文；未映射的值返回原文
const STATUS_ZH_MAP = {
  Scheduled: "航班计划",
  "On time": "准点",
  Delayed: "航班延误",
  Cancelled: "航班取消",
  Diverted: "航班备降",
  Departed: "航班起飞",
  Arrived: "航班到达",
  Landed: "航班到达",
  "In flight": "飞行中",
  Unknown: "未知",
};

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * 将 FlightStats 的状态英文原文映射为中文；未映射返回原文，非字符串返回 null。
 */
function toChineseStatus(raw) {
  if (typeof raw !== "string") return null;
  return Object.prototype.hasOwnProperty.call(STATUS_ZH_MAP, raw)
    ? STATUS_ZH_MAP[raw]
    : raw;
}

/**
 * 生成单条冲突记录；两源一致或任一侧为 null / undefined 时返回 null（不算冲突）。
 */
function conflictEntry(field, ctripValue, fsValue) {
  if (ctripValue === null || ctripValue === undefined) return null;
  if (fsValue === null || fsValue === undefined) return null;
  if (ctripValue === fsValue) return null;
  return { field, ctrip: ctripValue, flightstats: fsValue };
}

/**
 * 比较两源字段，按 cancelled、status、departure.time、arrival.time 的顺序收集冲突。
 * 调用方保证仅在 fs.success === true 时调用。
 */
function collectConflicts(ctrip, data) {
  const conflicts = [];
  if (!isObject(data)) return conflicts;

  const fsStatus = isObject(data.status) ? data.status : {};
  const fsDep = isObject(data.departure) ? data.departure : {};
  const fsArr = isObject(data.arrival) ? data.arrival : {};
  const ctripDep = isObject(ctrip.departure) ? ctrip.departure : {};
  const ctripArr = isObject(ctrip.arrival) ? ctrip.arrival : {};

  const cancelled = conflictEntry("cancelled", ctrip.cancelled, fsStatus.cancelled);
  if (cancelled) conflicts.push(cancelled);

  const statusConflict = conflictEntry("status", ctrip.status, toChineseStatus(fsStatus.raw));
  if (statusConflict) conflicts.push(statusConflict);

  const depTime = conflictEntry("departure.time", ctripDep.time, fsDep.scheduled);
  if (depTime) conflicts.push(depTime);

  const arrTime = conflictEntry("arrival.time", ctripArr.time, fsArr.scheduled);
  if (arrTime) conflicts.push(arrTime);

  return conflicts;
}

/**
 * 中文化单侧机场名：iata 与携程机场码一致时改用携程中文机场名，否则保留英文名。
 * 返回新对象，不修改传入的 FlightStats 对象。
 */
function localizeAirportSide(fsSide, ctripSide) {
  if (!isObject(fsSide)) return fsSide;
  const copy = Object.assign({}, fsSide);
  if (!isObject(ctripSide)) return copy;
  const { iata } = copy;
  const { code, airport } = ctripSide;
  if (
    typeof iata === "string" &&
    iata !== "" &&
    typeof code === "string" &&
    code !== "" &&
    iata === code &&
    typeof airport === "string" &&
    airport !== ""
  ) {
    copy.name = airport;
  }
  return copy;
}

/**
 * 对 FlightStats 归一对象做中文化，返回副本（不修改入参）。
 */
function localizeFlightStats(data, ctrip) {
  const copy = Object.assign({}, data);
  if (isObject(data.status)) {
    copy.status = Object.assign({}, data.status, {
      zh: toChineseStatus(data.status.raw),
    });
  }
  if (Object.prototype.hasOwnProperty.call(data, "departure")) {
    copy.departure = localizeAirportSide(data.departure, ctrip.departure);
  }
  if (Object.prototype.hasOwnProperty.call(data, "arrival")) {
    copy.arrival = localizeAirportSide(data.arrival, ctrip.arrival);
  }
  return copy;
}

/**
 * 合并携程航班与 FlightStats 查询结果。
 *
 * @param {object} ctripFlight 携程归一航班对象（normalizeFlight 输出）
 * @param {object|null|undefined} fs FlightStats 查询结果 { success, data } / { success:false, error, message }
 * @returns {{ flight: object, source: { ctrip: boolean, flightstats: string }, conflicts: Array }}
 */
function mergeFlight(ctripFlight, fs) {
  const ctrip = isObject(ctripFlight) ? ctripFlight : {};
  const ok = isObject(fs) && fs.success === true && isObject(fs.data);

  let flightstats = null;
  let flightstatsSource;
  if (ok) {
    flightstats = localizeFlightStats(fs.data, ctrip);
    flightstatsSource = "ok";
  } else if (isObject(fs)) {
    flightstatsSource =
      typeof fs.error === "string" && fs.error !== "" ? fs.error : "请求失败";
  } else {
    flightstatsSource = "未查询";
  }

  const conflicts = ok ? collectConflicts(ctrip, flightstats) : [];
  const flight = Object.assign({}, ctrip, { flightstats, conflicts });
  return {
    flight,
    source: { ctrip: true, flightstats: flightstatsSource },
    conflicts,
  };
}

module.exports = {
  toChineseStatus,
  mergeFlight,
};
