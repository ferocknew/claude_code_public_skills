#!/usr/bin/env node
// 携程航班动态查询工具 v261224.225814 - 无需安装依赖

var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};

// lib/api.js
var require_api = __commonJS({
  "lib/api.js"(exports2, module2) {
    var SKILL_VERSION2 = true ? "261224.225814" : "1.0.0-dev";
    var ENDPOINT = "https://m.ctrip.com/restapi/soa2/14566/FlightVarListQuery";
    var DEFAULT_TIMEOUT_MS = 3e4;
    function buildBody(payload) {
      const p = payload || {};
      return {
        token: null,
        dCode: p.dCode == null ? "" : p.dCode,
        aCode: p.aCode == null ? "" : p.aCode,
        queryType: p.queryType == null ? 1 : p.queryType,
        flightNo: p.flightNo == null ? "" : p.flightNo,
        srchDate: p.srchDate == null ? "" : p.srchDate,
        extparam: p.extparam == null ? "" : p.extparam
      };
    }
    function isTimeoutError(err) {
      if (!err) return false;
      if (err.name === "TimeoutError" || err.name === "AbortError") return true;
      const cause = err.cause;
      return !!(cause && (cause.name === "TimeoutError" || cause.name === "AbortError"));
    }
    function upstreamErrorDetail(data) {
      const errors = data && data.ResponseStatus && data.ResponseStatus.Errors;
      if (Array.isArray(errors) && errors[0] && errors[0].Message) {
        return String(errors[0].Message);
      }
      return "";
    }
    async function query(payload, opts) {
      const options = opts || {};
      const fetchImpl = options.fetchImpl || fetch;
      const timeoutMs = options.timeoutMs == null ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
      const endpoint = options.endpoint || ENDPOINT;
      const body = buildBody(payload);
      let res;
      try {
        res = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            "user-agent": `flight-query-skill/${SKILL_VERSION2}`
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (err) {
        if (isTimeoutError(err)) {
          return {
            success: false,
            error: "\u8BF7\u6C42\u8D85\u65F6",
            message: `\u8BF7\u6C42\u4E0A\u6E38\u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`
          };
        }
        const reason = err && err.message ? err.message : String(err);
        return {
          success: false,
          error: "\u8BF7\u6C42\u5931\u8D25",
          message: `\u8BF7\u6C42\u4E0A\u6E38\u5931\u8D25\uFF1A${reason}`
        };
      }
      let text;
      try {
        text = await res.text();
      } catch (err) {
        if (isTimeoutError(err)) {
          return {
            success: false,
            error: "\u8BF7\u6C42\u8D85\u65F6",
            message: `\u8BFB\u53D6\u4E0A\u6E38\u54CD\u5E94\u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`
          };
        }
        const reason = err && err.message ? err.message : String(err);
        return {
          success: false,
          error: "\u8BF7\u6C42\u5931\u8D25",
          message: `\u8BFB\u53D6\u4E0A\u6E38\u54CD\u5E94\u5931\u8D25\uFF1A${reason}`
        };
      }
      const ok = res.ok != null ? !!res.ok : res.status >= 200 && res.status < 300;
      let data;
      let parsed = false;
      try {
        data = JSON.parse(text);
        parsed = true;
      } catch (_) {
      }
      if (!ok) {
        const detail = parsed ? upstreamErrorDetail(data) : "";
        return {
          success: false,
          error: "\u4E0A\u6E38\u62D2\u7EDD",
          message: detail ? `\u4E0A\u6E38\u8FD4\u56DE HTTP ${res.status}\uFF1A${detail}` : `\u4E0A\u6E38\u8FD4\u56DE HTTP ${res.status}`
        };
      }
      if (!parsed) {
        return {
          success: false,
          error: "\u54CD\u5E94\u89E3\u6790\u5931\u8D25",
          message: "\u4E0A\u6E38\u54CD\u5E94\u4E0D\u662F\u5408\u6CD5 JSON"
        };
      }
      if (data && data.ResponseStatus && data.ResponseStatus.Ack === "Failure") {
        const detail = upstreamErrorDetail(data);
        return {
          success: false,
          error: "\u4E0A\u6E38\u62D2\u7EDD",
          message: detail ? `\u4E0A\u6E38\u62D2\u7EDD\u8BF7\u6C42\uFF1A${detail}` : "\u4E0A\u6E38\u62D2\u7EDD\u8BF7\u6C42"
        };
      }
      return { success: true, data };
    }
    function queryFlight(flightNo, date, opts) {
      return query(
        {
          queryType: 1,
          flightNo,
          dCode: "",
          aCode: "",
          srchDate: date
        },
        opts
      );
    }
    function queryRoute(dCode, aCode, date, opts) {
      return query(
        {
          queryType: 2,
          flightNo: "",
          dCode,
          aCode,
          srchDate: date
        },
        opts
      );
    }
    module2.exports = {
      SKILL_VERSION: SKILL_VERSION2,
      ENDPOINT,
      query,
      queryFlight,
      queryRoute
    };
  }
});

// lib/flightstats.js
var require_flightstats = __commonJS({
  "lib/flightstats.js"(exports2, module2) {
    var SKILL_VERSION2 = true ? "261224.225814" : "1.0.0-dev";
    var BASE = "https://www.flightstats.com";
    var DEFAULT_TIMEOUT_MS = 2e4;
    var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
    var NEXT_DATA_MARKER = "__NEXT_DATA__";
    function isPlainObject(value) {
      return value !== null && typeof value === "object" && !Array.isArray(value);
    }
    function textOrNull(value) {
      if (value === null || value === void 0) return null;
      const s = String(value).trim();
      return s === "" ? null : s;
    }
    function isValidDate(date) {
      if (typeof date !== "string") return false;
      const m = DATE_RE.exec(date);
      if (!m) return false;
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      const dt = /* @__PURE__ */ new Date(0);
      dt.setUTCFullYear(year, month - 1, day);
      dt.setUTCHours(0, 0, 0, 0);
      return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
    }
    function isTimeoutError(err) {
      if (!err) return false;
      if (err.name === "TimeoutError" || err.name === "AbortError") return true;
      const cause = err.cause;
      return !!(cause && (cause.name === "TimeoutError" || cause.name === "AbortError"));
    }
    function buildUrlWithBase(base, airline, number, date) {
      const root = String(base).replace(/\/+$/, "");
      const [year, month, day] = String(date).split("-");
      return `${root}/v2/flight-tracker/${airline}/${number}?year=${year}&month=${month}&date=${day}`;
    }
    function buildUrl(airline, number, date) {
      return buildUrlWithBase(BASE, airline, number, date);
    }
    function splitFlightNo(flightNo) {
      if (typeof flightNo !== "string" || flightNo === "") {
        return { ok: false, reason: "\u822A\u73ED\u53F7\u4E0D\u80FD\u4E3A\u7A7A" };
      }
      const match = /^([A-Z0-9]{2})([0-9]{1,4})$/.exec(flightNo);
      if (match && /[A-Z]/.test(match[1])) {
        return {
          ok: true,
          airline: match[1],
          number: match[2].padStart(4, "0")
        };
      }
      if (/^[A-Z]{2}[0-9]{1,4}[A-Z]+$/.test(flightNo)) {
        return {
          ok: false,
          reason: `FlightStats \u4E0D\u652F\u6301\u5E26\u5B57\u6BCD\u540E\u7F00\u7684\u822A\u73ED\u53F7: ${flightNo}`
        };
      }
      if (/^[A-Z]{3,}[0-9]{1,4}$/.test(flightNo)) {
        return {
          ok: false,
          reason: `FlightStats \u4EC5\u652F\u6301 2 \u4F4D\u822A\u53F8\u7801: ${flightNo}`
        };
      }
      return { ok: false, reason: `\u822A\u73ED\u53F7\u683C\u5F0F\u65E0\u6548: ${flightNo}` };
    }
    function extractNextData(html) {
      if (typeof html !== "string") return null;
      let from = 0;
      while (true) {
        const markerIdx = html.indexOf(NEXT_DATA_MARKER, from);
        if (markerIdx === -1) return null;
        from = markerIdx + NEXT_DATA_MARKER.length;
        let i = from;
        while (i < html.length && /\s/.test(html[i])) i++;
        if (html[i] !== "=") continue;
        i++;
        while (i < html.length && /\s/.test(html[i])) i++;
        if (html[i] !== "{") continue;
        const start = i;
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (; i < html.length; i++) {
          const ch = html[i];
          if (inString) {
            if (escaped) {
              escaped = false;
            } else if (ch === "\\") {
              escaped = true;
            } else if (ch === '"') {
              inString = false;
            }
            continue;
          }
          if (ch === '"') {
            inString = true;
          } else if (ch === "{") {
            depth++;
          } else if (ch === "}") {
            depth--;
            if (depth === 0) {
              try {
                return JSON.parse(html.slice(start, i + 1));
              } catch (_) {
                return null;
              }
            }
          }
        }
        return null;
      }
    }
    function pickFlight(nextData) {
      const root = isPlainObject(nextData) ? nextData : null;
      const props = root && isPlainObject(root.props) ? root.props : null;
      const initialState = props && isPlainObject(props.initialState) ? props.initialState : null;
      const flightTracker = initialState && isPlainObject(initialState.flightTracker) ? initialState.flightTracker : null;
      if (!flightTracker || !Object.prototype.hasOwnProperty.call(flightTracker, "flight")) {
        return { state: "missing" };
      }
      const flight = flightTracker.flight;
      if (!isPlainObject(flight)) return { state: "missing" };
      if (Object.keys(flight).length === 0) return { state: "empty" };
      return { state: "data", flight };
    }
    function formatLocalDateTime(value) {
      const s = textOrNull(value);
      if (s === null) return null;
      return s.replace("T", " ").replace(/\.\d+$/, "");
    }
    function airportDatePrefix(airport) {
      const raw = textOrNull(airport && airport.date);
      if (raw === null) return null;
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
      return m ? m[1] : null;
    }
    function airportTimesPart(airport, key) {
      const times = isPlainObject(airport.times) ? airport.times : null;
      if (!times) return null;
      return isPlainObject(times[key]) ? times[key] : null;
    }
    function joinAirportDateAndTime(airport, time24) {
      const day = airportDatePrefix(airport);
      return day ? `${day} ${time24}` : time24;
    }
    function buildScheduled(airport, schedule, suffix) {
      const raw = textOrNull(schedule[`scheduled${suffix}`]);
      const utc = textOrNull(schedule[`scheduled${suffix}UTC`]);
      let scheduled = formatLocalDateTime(raw);
      if (scheduled === null) {
        const node = airportTimesPart(airport, "scheduled");
        const time24 = node ? textOrNull(node.time24) : null;
        if (time24) scheduled = joinAirportDateAndTime(airport, time24);
      }
      return { scheduled, scheduledUTC: utc };
    }
    function buildActual(airport, schedule, suffix) {
      const raw = textOrNull(schedule[`estimatedActual${suffix}`]);
      const utc = textOrNull(schedule[`estimatedActual${suffix}UTC`]);
      const title = textOrNull(schedule[`estimatedActual${suffix}Title`]);
      const runwayRaw = schedule[`estimatedActual${suffix}Runway`];
      let time = formatLocalDateTime(raw);
      let effectiveTitle = title;
      if (time === null) {
        const node = airportTimesPart(airport, "estimatedActual");
        if (node) {
          const time24 = textOrNull(node.time24);
          if (time24) time = joinAirportDateAndTime(airport, time24);
          if (effectiveTitle === null) effectiveTitle = textOrNull(node.title);
        }
      }
      if (time === null && utc === null && effectiveTitle === null) return null;
      return {
        time,
        timeUTC: utc,
        // 只有上游明确标注 Actual 才算实际时间，预估值一律标 estimated
        kind: effectiveTitle === "Actual" ? "actual" : "estimated",
        runway: runwayRaw === true
      };
    }
    function buildAirportSide(airport, schedule, suffix, withBaggage) {
      const scheduled = buildScheduled(airport, schedule, suffix);
      const actual = buildActual(airport, schedule, suffix);
      const side = {
        iata: textOrNull(airport.iata) || textOrNull(airport.fs),
        name: textOrNull(airport.name),
        terminal: textOrNull(airport.terminal),
        gate: textOrNull(airport.gate)
      };
      if (withBaggage) side.baggage = textOrNull(airport.baggage);
      side.timeZone = textOrNull(airport.timeZoneRegionName);
      side.scheduled = scheduled.scheduled;
      side.scheduledUTC = scheduled.scheduledUTC;
      side.actual = actual;
      return side;
    }
    function delayMinutes(statusObj, side) {
      const delay = isPlainObject(statusObj.delay) ? statusObj.delay : null;
      const part = delay && isPlainObject(delay[side]) ? delay[side] : null;
      if (!part) return null;
      const raw = part.minutes;
      if (raw === null || raw === void 0 || raw === "" || typeof raw === "boolean") {
        return null;
      }
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    }
    function pickAircraft(additional) {
      const equipment = isPlainObject(additional.equipment) ? additional.equipment : null;
      if (!equipment) return null;
      return textOrNull(equipment.name) || textOrNull(equipment.iata);
    }
    function carrierLabel(value) {
      if (typeof value === "string") return textOrNull(value);
      if (!isPlainObject(value)) return null;
      return textOrNull(value.name) || textOrNull(value.fs) || textOrNull(value.iata);
    }
    function pickOperatedBy(flight) {
      for (const candidate of [
        flight.operatedBy,
        flight.operatingCarrier,
        flight.operator
      ]) {
        const label = carrierLabel(candidate);
        if (label) return label;
      }
      return carrierLabel(flight.carrier);
    }
    function normalizeCodeshares(list) {
      if (!Array.isArray(list)) return [];
      const out = [];
      for (const item of list) {
        if (!isPlainObject(item)) continue;
        const fs = textOrNull(item.fs);
        const number = textOrNull(item.flightNumber);
        if (fs && number) out.push(`${fs}${number}`);
      }
      return out;
    }
    function normalizeFlightStats(flight) {
      const f = isPlainObject(flight) ? flight : {};
      const schedule = isPlainObject(f.schedule) ? f.schedule : {};
      const statusObj = isPlainObject(f.status) ? f.status : {};
      const depAirport = isPlainObject(f.departureAirport) ? f.departureAirport : {};
      const arrAirport = isPlainObject(f.arrivalAirport) ? f.arrivalAirport : {};
      const note = isPlainObject(f.flightNote) ? f.flightNote : {};
      const additional = isPlainObject(f.additionalFlightInfo) ? f.additionalFlightInfo : {};
      return {
        status: {
          raw: textOrNull(statusObj.status),
          description: textOrNull(statusObj.statusDescription),
          cancelled: textOrNull(statusObj.status) === "Cancelled" || note.canceled === true,
          diverted: statusObj.diverted === true,
          lastUpdated: textOrNull(statusObj.lastUpdatedText)
        },
        departure: buildAirportSide(depAirport, schedule, "Departure", false),
        arrival: buildAirportSide(arrAirport, schedule, "Arrival", true),
        delay: {
          departure: delayMinutes(statusObj, "departure"),
          arrival: delayMinutes(statusObj, "arrival")
        },
        aircraft: pickAircraft(additional),
        duration: textOrNull(additional.flightDuration),
        operatedBy: pickOperatedBy(f),
        codeshares: normalizeCodeshares(f.codeshares)
      };
    }
    async function queryFlightStats(flightNo, date, opts) {
      const options = opts || {};
      const fetchImpl = options.fetchImpl || fetch;
      const timeoutMs = options.timeoutMs == null ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
      const baseUrl = options.baseUrl || BASE;
      const split = splitFlightNo(flightNo);
      if (!split.ok) {
        return { success: false, error: "\u53C2\u6570\u9519\u8BEF", message: split.reason };
      }
      if (!isValidDate(date)) {
        return {
          success: false,
          error: "\u53C2\u6570\u9519\u8BEF",
          message: `\u65E5\u671F\u683C\u5F0F\u5E94\u4E3A YYYY-MM-DD \u4E14\u4E3A\u6709\u6548\u65E5\u671F: ${date === null || date === void 0 ? "" : date}`
        };
      }
      const url = buildUrlWithBase(baseUrl, split.airline, split.number, date);
      let res;
      try {
        res = await fetchImpl(url, {
          method: "GET",
          headers: {
            "user-agent": `flight-query-skill/${SKILL_VERSION2}`,
            accept: "text/html",
            "accept-language": "en-US"
          },
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (err) {
        if (isTimeoutError(err)) {
          return {
            success: false,
            error: "\u8BF7\u6C42\u8D85\u65F6",
            message: `\u8BF7\u6C42 FlightStats \u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`
          };
        }
        const reason = err && err.message ? err.message : String(err);
        return {
          success: false,
          error: "\u8BF7\u6C42\u5931\u8D25",
          message: `\u8BF7\u6C42 FlightStats \u5931\u8D25\uFF1A${reason}`
        };
      }
      let text;
      try {
        text = await res.text();
      } catch (err) {
        if (isTimeoutError(err)) {
          return {
            success: false,
            error: "\u8BF7\u6C42\u8D85\u65F6",
            message: `\u8BFB\u53D6 FlightStats \u54CD\u5E94\u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`
          };
        }
        const reason = err && err.message ? err.message : String(err);
        return {
          success: false,
          error: "\u8BF7\u6C42\u5931\u8D25",
          message: `\u8BFB\u53D6 FlightStats \u54CD\u5E94\u5931\u8D25\uFF1A${reason}`
        };
      }
      const ok = res.ok != null ? !!res.ok : res.status >= 200 && res.status < 300;
      if (!ok) {
        return {
          success: false,
          error: "\u4E0A\u6E38\u62D2\u7EDD",
          message: `FlightStats \u8FD4\u56DE HTTP ${res.status}`
        };
      }
      const nextData = extractNextData(text);
      if (!nextData) {
        return {
          success: false,
          error: "\u54CD\u5E94\u89E3\u6790\u5931\u8D25",
          message: "\u672A\u80FD\u4ECE FlightStats \u9875\u9762\u63D0\u53D6 __NEXT_DATA__"
        };
      }
      const picked = pickFlight(nextData);
      if (picked.state === "empty") {
        return {
          success: false,
          error: "\u65E0\u6570\u636E",
          message: "FlightStats \u672A\u67E5\u5230\u8BE5\u822A\u73ED\u6570\u636E"
        };
      }
      if (picked.state === "missing") {
        return {
          success: false,
          error: "\u65E0\u6570\u636E",
          message: "FlightStats \u54CD\u5E94\u4E2D\u7F3A\u5C11\u822A\u73ED\u6570\u636E"
        };
      }
      try {
        return { success: true, data: normalizeFlightStats(picked.flight) };
      } catch (err) {
        const reason = err && err.message ? err.message : String(err);
        return {
          success: false,
          error: "\u54CD\u5E94\u89E3\u6790\u5931\u8D25",
          message: `\u89E3\u6790 FlightStats \u822A\u73ED\u6570\u636E\u5931\u8D25\uFF1A${reason}`
        };
      }
    }
    module2.exports = {
      SKILL_VERSION: SKILL_VERSION2,
      BASE,
      DEFAULT_TIMEOUT_MS,
      buildUrl,
      splitFlightNo,
      extractNextData,
      pickFlight,
      normalizeFlightStats,
      queryFlightStats
    };
  }
});

// lib/merge.js
var require_merge = __commonJS({
  "lib/merge.js"(exports2, module2) {
    var STATUS_ZH_MAP = {
      Scheduled: "\u822A\u73ED\u8BA1\u5212",
      "On time": "\u51C6\u70B9",
      Delayed: "\u822A\u73ED\u5EF6\u8BEF",
      Cancelled: "\u822A\u73ED\u53D6\u6D88",
      Diverted: "\u822A\u73ED\u5907\u964D",
      Departed: "\u822A\u73ED\u8D77\u98DE",
      Arrived: "\u822A\u73ED\u5230\u8FBE",
      Landed: "\u822A\u73ED\u5230\u8FBE",
      "In flight": "\u98DE\u884C\u4E2D",
      Unknown: "\u672A\u77E5"
    };
    function isObject(value) {
      return value !== null && typeof value === "object" && !Array.isArray(value);
    }
    function toChineseStatus(raw) {
      if (typeof raw !== "string") return null;
      return Object.prototype.hasOwnProperty.call(STATUS_ZH_MAP, raw) ? STATUS_ZH_MAP[raw] : raw;
    }
    function conflictEntry(field, ctripValue, fsValue) {
      if (ctripValue === null || ctripValue === void 0) return null;
      if (fsValue === null || fsValue === void 0) return null;
      if (ctripValue === fsValue) return null;
      return { field, ctrip: ctripValue, flightstats: fsValue };
    }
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
    function localizeAirportSide(fsSide, ctripSide) {
      if (!isObject(fsSide)) return fsSide;
      const copy = Object.assign({}, fsSide);
      if (!isObject(ctripSide)) return copy;
      const { iata } = copy;
      const { code, airport } = ctripSide;
      if (typeof iata === "string" && iata !== "" && typeof code === "string" && code !== "" && iata === code && typeof airport === "string" && airport !== "") {
        copy.name = airport;
      }
      return copy;
    }
    function localizeFlightStats(data, ctrip) {
      const copy = Object.assign({}, data);
      if (isObject(data.status)) {
        copy.status = Object.assign({}, data.status, {
          zh: toChineseStatus(data.status.raw)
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
    function mergeFlight(ctripFlight, fs) {
      const ctrip = isObject(ctripFlight) ? ctripFlight : {};
      const ok = isObject(fs) && fs.success === true && isObject(fs.data);
      let flightstats = null;
      let flightstatsSource;
      if (ok) {
        flightstats = localizeFlightStats(fs.data, ctrip);
        flightstatsSource = "ok";
      } else if (isObject(fs)) {
        flightstatsSource = typeof fs.error === "string" && fs.error !== "" ? fs.error : "\u8BF7\u6C42\u5931\u8D25";
      } else {
        flightstatsSource = "\u672A\u67E5\u8BE2";
      }
      const conflicts = ok ? collectConflicts(ctrip, flightstats) : [];
      const flight = Object.assign({}, ctrip, { flightstats, conflicts });
      return {
        flight,
        source: { ctrip: true, flightstats: flightstatsSource },
        conflicts
      };
    }
    module2.exports = {
      toChineseStatus,
      mergeFlight
    };
  }
});

// lib/cities_data.js
var require_cities_data = __commonJS({
  "lib/cities_data.js"(exports2, module2) {
    var CITIES = {
      ACX: "\u5174\u4E49",
      ADD: "\u4E9A\u7684\u65AF\u4E9A\u8D1D\u5DF4",
      AEB: "\u767E\u8272",
      AKL: "\u5965\u514B\u5170(\u65B0\u897F\u5170)",
      AKU: "\u963F\u514B\u82CF",
      ALA: "\u963F\u62C9\u6728\u56FE",
      AMS: "\u963F\u59C6\u65AF\u7279\u4E39",
      AOG: "\u978D\u5C71",
      AQG: "\u5B89\u5E86",
      ATH: "\u96C5\u5178(\u5E0C\u814A)",
      ATL: "\u4E9A\u7279\u5170\u5927(\u7F8E\u56FD)",
      AVA: "\u5B89\u987A",
      BAR: "\u743C\u6D77",
      BAV: "\u5305\u5934",
      BCN: "\u5DF4\u585E\u7F57\u90A3(\u897F\u73ED\u7259)",
      BER: "\u67CF\u6797(\u5FB7\u56FD)",
      BFE: "\u6BD4\u52D2\u8D39\u5C14\u5FB7",
      BGO: "\u5351\u5C14\u6839",
      BHY: "\u5317\u6D77(\u4E2D\u56FD)",
      BJS: "\u5317\u4EAC",
      BKI: "\u4E9A\u5E87",
      BKK: "\u66FC\u8C37",
      BLR: "\u73ED\u52A0\u7F57\u5C14",
      BNE: "\u5E03\u91CC\u65AF\u73ED",
      BOG: "\u6CE2\u54E5\u5927",
      BOM: "\u5B5F\u4E70",
      BOS: "\u6CE2\u58EB\u987F(\u7F8E\u56FD)",
      BPX: "\u660C\u90FD",
      BRU: "\u5E03\u9C81\u585E\u5C14",
      BSD: "\u4FDD\u5C71",
      BUD: "\u5E03\u8FBE\u4F69\u65AF",
      BUE: "\u5E03\u5B9C\u8BFA\u65AF\u827E\u5229\u65AF",
      CAI: "\u5F00\u7F57(\u57C3\u53CA)",
      CAN: "\u5E7F\u5DDE",
      CCU: "\u52A0\u5C14\u5404\u7B54",
      CGD: "\u5E38\u5FB7",
      CGO: "\u90D1\u5DDE",
      CGQ: "\u957F\u6625",
      CHC: "\u57FA\u7763\u57CE(\u65B0\u897F\u5170)",
      CHG: "\u671D\u9633",
      CHI: "\u829D\u52A0\u54E5",
      CIF: "\u8D64\u5CF0",
      CIH: "\u957F\u6CBB",
      CJU: "\u6D4E\u5DDE\u5C9B",
      CKG: "\u91CD\u5E86",
      CMB: "\u79D1\u4F26\u5761",
      CMN: "\u5361\u8428\u5E03\u5170\u5361",
      CNI: "\u957F\u6D77(\u4E2D\u56FD)",
      CNX: "\u6E05\u8FC8",
      CPH: "\u54E5\u672C\u54C8\u6839",
      CSX: "\u957F\u6C99",
      CTU: "\u6210\u90FD",
      CZX: "\u5E38\u5DDE",
      DAC: "\u8FBE\u5361",
      DAD: "\u5C98\u6E2F",
      DAT: "\u5927\u540C",
      DAX: "\u8FBE\u5DDE(\u4E2D\u56FD)",
      DDG: "\u4E39\u4E1C",
      DEL: "\u5FB7\u91CC",
      DEN: "\u4E39\u4F5B",
      DFW: "\u8FBE\u62C9\u65AF",
      DIG: "\u8FEA\u5E86",
      DLC: "\u5927\u8FDE",
      DLU: "\u5927\u7406",
      DNH: "\u6566\u714C",
      DOH: "\u591A\u54C8",
      DPS: "\u5DF4\u5398\u5C9B",
      DQA: "\u5927\u5E86",
      DSN: "\u9102\u5C14\u591A\u65AF",
      DUB: "\u90FD\u67CF\u6797(\u7231\u5C14\u5170)",
      DUS: "\u675C\u585E\u5C14\u591A\u592B",
      DXB: "\u8FEA\u62DC(\u963F\u8054\u914B)",
      DYG: "\u5F20\u5BB6\u754C",
      EDI: "\u7231\u4E01\u5821",
      ENH: "\u6069\u65BD",
      ENY: "\u5EF6\u5B89",
      FOC: "\u798F\u5DDE",
      FRA: "\u6CD5\u5170\u514B\u798F(\u5FB7\u56FD)",
      FUG: "\u961C\u9633",
      FUK: "\u798F\u5188",
      GOQ: "\u683C\u5C14\u6728",
      GUM: "\u5173\u5C9B",
      GVA: "\u65E5\u5185\u74E6",
      GXH: "\u590F\u6CB3",
      GYS: "\u5E7F\u5143",
      GYU: "\u56FA\u539F",
      HAK: "\u6D77\u53E3",
      HAM: "\u6C49\u5821",
      HAN: "\u6CB3\u5185",
      HEK: "\u9ED1\u6CB3",
      HEL: "\u8D6B\u5C14\u8F9B\u57FA",
      HET: "\u547C\u548C\u6D69\u7279",
      HFE: "\u5408\u80A5",
      HGH: "\u676D\u5DDE",
      HIA: "\u6DEE\u5B89",
      HJJ: "\u6000\u5316",
      HKG: "\u4E2D\u56FD\u9999\u6E2F",
      HKT: "\u666E\u5409\u5C9B",
      HLD: "\u6D77\u62C9\u5C14",
      HLH: "\u4E4C\u5170\u6D69\u7279",
      HMI: "\u54C8\u5BC6",
      HNL: "\u6A80\u9999\u5C71",
      HNY: "\u8861\u9633",
      HRB: "\u54C8\u5C14\u6EE8",
      HSN: "\u821F\u5C71",
      HTN: "\u548C\u7530",
      HUZ: "\u60E0\u5DDE",
      HYD: "\u6D77\u5F97\u62C9\u5DF4(\u5370\u5EA6)",
      HYN: "\u53F0\u5DDE",
      HZG: "\u6C49\u4E2D",
      HZH: "\u9ECE\u5E73",
      IEV: "\u57FA\u8F85",
      INC: "\u94F6\u5DDD",
      IQN: "\u5E86\u9633",
      ISB: "\u4F0A\u65AF\u5170\u5821",
      IST: "\u4F0A\u65AF\u5766\u5E03\u5C14",
      JDZ: "\u666F\u5FB7\u9547",
      JED: "\u5409\u8FBE",
      JGN: "\u5609\u5CEA\u5173",
      JGS: "\u4E95\u5188\u5C71",
      JHB: "\u65B0\u5C71",
      JHG: "\u897F\u53CC\u7248\u7EB3",
      JIU: "\u4E5D\u6C5F",
      JJN: "\u6CC9\u5DDE",
      JKT: "\u96C5\u52A0\u8FBE",
      JMU: "\u4F73\u6728\u65AF",
      JNB: "\u7EA6\u7FF0\u5185\u65AF\u5821",
      JNZ: "\u9526\u5DDE",
      JUH: "\u6C60\u5DDE",
      JUZ: "\u8862\u5DDE",
      JZH: "\u4E5D\u5BE8\u6C9F",
      KHG: "\u5580\u4EC0",
      KHI: "\u5361\u62C9\u5947",
      KHN: "\u5357\u660C",
      KJH: "\u51EF\u91CC",
      KMG: "\u6606\u660E",
      KOW: "\u8D63\u5DDE",
      KRL: "\u5E93\u5C14\u52D2",
      KRY: "\u514B\u62C9\u739B\u4F9D",
      KTM: "\u52A0\u5FB7\u6EE1\u90FD",
      KUL: "\u5409\u9686\u5761",
      KWE: "\u8D35\u9633",
      KWL: "\u6842\u6797",
      LAS: "\u62C9\u65AF\u7EF4\u52A0\u65AF(\u7F8E\u56FD)",
      LAX: "\u6D1B\u6749\u77F6(\u7F8E\u56FD)",
      LBW: "\u9686\u5DF4\u65FA",
      LCX: "\u9F99\u5CA9",
      LED: "\u5723\u5F7C\u5F97\u5821(\u4FC4\u7F57\u65AF)",
      LFQ: "\u4E34\u6C7E",
      LHE: "\u62C9\u5408\u5C14",
      LHW: "\u5170\u5DDE",
      LIM: "\u5229\u9A6C",
      LIS: "\u91CC\u65AF\u672C",
      LJG: "\u4E3D\u6C5F",
      LON: "\u4F26\u6566(\u82F1\u56FD)",
      LOS: "\u62C9\u5404\u65AF(\u5C3C\u65E5\u5229\u4E9A)",
      LUM: "\u8292\u5E02",
      LXA: "\u62C9\u8428",
      LYA: "\u6D1B\u9633",
      LYG: "\u8FDE\u4E91\u6E2F",
      LYI: "\u4E34\u6C82",
      LZH: "\u67F3\u5DDE",
      LZO: "\u6CF8\u5DDE",
      LZY: "\u6797\u829D",
      MAA: "\u91D1\u5948",
      MAD: "\u9A6C\u5FB7\u91CC",
      MAN: "\u66FC\u5F7B\u65AF\u7279(\u82F1\u56FD)",
      MDG: "\u7261\u4E39\u6C5F",
      MEL: "\u58A8\u5C14\u672C(\u6FB3\u5927\u5229\u4E9A)",
      MEX: "\u58A8\u897F\u54E5\u57CE",
      MFM: "\u4E2D\u56FD\u6FB3\u95E8",
      MIA: "\u8FC8\u963F\u5BC6(\u7F8E\u56FD)",
      MIG: "\u7EF5\u9633",
      MIL: "\u7C73\u5170",
      MLE: "\u9A6C\u7D2F",
      MNL: "\u9A6C\u5C3C\u62C9(\u83F2\u5F8B\u5BBE)",
      MOW: "\u83AB\u65AF\u79D1",
      MSQ: "\u660E\u65AF\u514B",
      MUC: "\u6155\u5C3C\u9ED1",
      NAN: "\u6960\u8FEA",
      NAO: "\u5357\u5145",
      NAP: "\u90A3\u4E0D\u52D2\u65AF(\u610F\u5927\u5229)",
      NBO: "\u5185\u7F57\u6BD5",
      NBS: "\u767D\u5C71(\u4E2D\u56FD)",
      NDG: "\u9F50\u9F50\u54C8\u5C14",
      NGB: "\u5B81\u6CE2",
      NGO: "\u540D\u53E4\u5C4B",
      NGQ: "\u963F\u91CC",
      NKG: "\u5357\u4EAC",
      NNG: "\u5357\u5B81",
      NNY: "\u5357\u9633",
      NTG: "\u5357\u901A",
      NYC: "\u7EBD\u7EA6",
      NZH: "\u6EE1\u6D32\u91CC",
      OHE: "\u6F20\u6CB3",
      OKA: "\u51B2\u7EF3",
      OSA: "\u5927\u962A",
      OSL: "\u5965\u65AF\u9646",
      PAR: "\u5DF4\u9ECE",
      PEN: "\u69DF\u57CE",
      PER: "\u73C0\u65AF(\u6FB3\u5927\u5229\u4E9A)",
      PHL: "\u8D39\u57CE",
      PRG: "\u5E03\u62C9\u683C(\u6377\u514B)",
      PUS: "\u91DC\u5C71",
      PZI: "\u6500\u679D\u82B1",
      RGN: "\u4EF0\u5149",
      ROM: "\u7F57\u9A6C(\u610F\u5927\u5229)",
      RUH: "\u5229\u96C5\u5F97",
      SAO: "\u5723\u4FDD\u7F57",
      SCL: "\u5723\u5730\u4E9A\u54E5(\u667A\u5229)",
      SEA: "\u897F\u96C5\u56FE",
      SEL: "\u9996\u5C14",
      SFO: "\u65E7\u91D1\u5C71",
      SGN: "\u80E1\u5FD7\u660E\u5E02",
      SHA: "\u4E0A\u6D77",
      SHE: "\u6C88\u9633",
      SHS: "\u8346\u5DDE",
      SIN: "\u65B0\u52A0\u5761",
      SJW: "\u77F3\u5BB6\u5E84",
      SPK: "\u672D\u5E4C",
      SPN: "\u585E\u73ED",
      SQD: "\u4E0A\u9976",
      STO: "\u65AF\u5FB7\u54E5\u5C14\u6469(\u745E\u5178)",
      SWA: "\u63ED\u9633",
      SYD: "\u6089\u5C3C(\u6FB3\u5927\u5229\u4E9A)",
      SYM: "\u666E\u6D31",
      SYX: "\u4E09\u4E9A",
      SZX: "\u6DF1\u5733",
      TAO: "\u9752\u5C9B",
      TAS: "\u5854\u4EC0\u5E72",
      TBS: "\u7B2C\u6BD4\u5229\u65AF",
      TCZ: "\u817E\u51B2",
      TEN: "\u94DC\u4EC1",
      TGO: "\u901A\u8FBD",
      THQ: "\u5929\u6C34",
      THR: "\u5FB7\u9ED1\u5170",
      TLV: "\u7279\u62C9\u7EF4\u592B",
      TNA: "\u6D4E\u5357",
      TPE: "\u4E2D\u56FD\u53F0\u5317",
      TSN: "\u5929\u6D25",
      TXN: "\u9EC4\u5C71",
      TYN: "\u592A\u539F(\u4E2D\u56FD)",
      TYO: "\u4E1C\u4EAC",
      URC: "\u4E4C\u9C81\u6728\u9F50",
      UYN: "\u6986\u6797",
      VCE: "\u5A01\u5C3C\u65AF(\u610F\u5927\u5229)",
      VIE: "\u7EF4\u4E5F\u7EB3",
      VTE: "\u4E07\u8C61",
      WAS: "\u534E\u76DB\u987F(\u7F8E\u56FD)",
      WAW: "\u534E\u6C99",
      WEF: "\u6F4D\u574A",
      WEH: "\u5A01\u6D77",
      WLG: "\u60E0\u7075\u987F",
      WMT: "\u8305\u53F0",
      WNZ: "\u6E29\u5DDE",
      WUH: "\u6B66\u6C49",
      WUS: "\u6B66\u5937\u5C71",
      WUX: "\u65E0\u9521",
      WXN: "\u4E07\u5DDE",
      XFN: "\u8944\u9633(\u4E2D\u56FD)",
      XIC: "\u897F\u660C",
      XIL: "\u9521\u6797\u6D69\u7279",
      XIY: "\u897F\u5B89",
      XMN: "\u53A6\u95E8",
      XNN: "\u897F\u5B81(\u4E2D\u56FD)",
      XUZ: "\u5F90\u5DDE",
      YBP: "\u5B9C\u5BBE",
      YCU: "\u8FD0\u57CE",
      YIC: "\u5B9C\u6625",
      YIH: "\u5B9C\u660C",
      YIN: "\u4F0A\u5B81",
      YIW: "\u4E49\u4E4C",
      YKH: "\u8425\u53E3",
      YMQ: "\u8499\u7279\u5229\u5C14",
      YNJ: "\u5EF6\u5409",
      YNT: "\u70DF\u53F0",
      YNZ: "\u76D0\u57CE",
      YTO: "\u591A\u4F26\u591A",
      YTY: "\u626C\u5DDE",
      YUS: "\u7389\u6811",
      YVR: "\u6E29\u54E5\u534E",
      YYC: "\u5361\u5C14\u52A0\u91CC",
      YZY: "\u5F20\u6396",
      ZHA: "\u6E5B\u6C5F",
      ZHY: "\u4E2D\u536B",
      ZRH: "\u82CF\u9ECE\u4E16",
      ZUH: "\u73E0\u6D77",
      ZYI: "\u9075\u4E49"
    };
    var AIRPORT_TO_CITY = {
      ARN: "STO",
      CDG: "PAR",
      CGK: "JKT",
      CTS: "SPK",
      DMK: "BKK",
      EWR: "NYC",
      EZE: "BUE",
      FCO: "ROM",
      GMP: "SEL",
      GRU: "SAO",
      HND: "TYO",
      IAD: "WAS",
      ICN: "SEL",
      JFK: "NYC",
      KIX: "OSA",
      LGW: "LON",
      LHR: "LON",
      MXP: "MIL",
      NRT: "TYO",
      ORD: "CHI",
      PEK: "BJS",
      PKX: "BJS",
      PVG: "SHA",
      SVO: "MOW",
      TFU: "CTU",
      TSA: "TPE",
      YYZ: "YTO"
    };
    module2.exports = { CITIES, AIRPORT_TO_CITY };
  }
});

// lib/cities.js
var require_cities = __commonJS({
  "lib/cities.js"(exports2, module2) {
    var { CITIES, AIRPORT_TO_CITY } = require_cities_data();
    var CITY_CODE_RE = /^[A-Za-z]{3}$/;
    var PAREN_SUFFIX_RE = /\([^()]*\)$/;
    var HINT = "\u53EF\u7528 node skill.js cities --query <\u5173\u952E\u8BCD> \u67E5\u770B\u652F\u6301\u7684\u57CE\u5E02";
    function toBaseName(name) {
      return name.replace(PAREN_SUFFIX_RE, "");
    }
    var NAME_TO_CODE = /* @__PURE__ */ new Map();
    var BASE_NAME_TO_CODE = /* @__PURE__ */ new Map();
    for (const [code, name] of Object.entries(CITIES)) {
      NAME_TO_CODE.set(name, code);
      BASE_NAME_TO_CODE.set(toBaseName(name), code);
    }
    var SORTED_CITIES = Object.keys(CITIES).sort().map((code) => ({ code, name: CITIES[code] }));
    function unknownCity(raw) {
      return {
        ok: false,
        error: "\u672A\u77E5\u57CE\u5E02",
        message: `\u672A\u77E5\u57CE\u5E02: ${raw}\u3002${HINT}`
      };
    }
    function resolveCity(input) {
      if (input === null || input === void 0) {
        return { ok: false, error: "\u53C2\u6570\u9519\u8BEF", message: "\u57CE\u5E02\u4E0D\u80FD\u4E3A\u7A7A" };
      }
      if (typeof input !== "string") {
        return { ok: false, error: "\u53C2\u6570\u9519\u8BEF", message: "\u57CE\u5E02\u5FC5\u987B\u662F\u5B57\u7B26\u4E32" };
      }
      const raw = input.trim();
      if (raw === "") {
        return { ok: false, error: "\u53C2\u6570\u9519\u8BEF", message: "\u57CE\u5E02\u4E0D\u80FD\u4E3A\u7A7A" };
      }
      if (CITY_CODE_RE.test(raw)) {
        const code = raw.toUpperCase();
        if (Object.prototype.hasOwnProperty.call(CITIES, code)) {
          return { ok: true, code, name: CITIES[code], source: "city-code" };
        }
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
      const list = query === "" ? SORTED_CITIES : SORTED_CITIES.filter(
        ({ code, name }) => code.toLowerCase().includes(query) || name.toLowerCase().includes(query) || toBaseName(name).toLowerCase().includes(query)
      );
      return list.map(({ code, name }) => ({ code, name }));
    }
    module2.exports = { resolveCity, listCities };
  }
});

// lib/commands.js
var require_commands = __commonJS({
  "lib/commands.js"(exports2, module2) {
    var defaultApi = require_api();
    var defaultFlightStats = require_flightstats();
    var defaultMerge = require_merge();
    var citiesModule = require_cities();
    var DATE_FORMAT_RE = /^\d{4}-\d{2}-\d{2}$/;
    var FLIGHT_NO_RE = /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/;
    var DATE_HINT = "\u65E5\u671F\u683C\u5F0F\u5E94\u4E3A YYYY-MM-DD\uFF0C\u4F8B\u5982 2026-12-25";
    var FLIGHT_NO_HINT = "\u793A\u4F8B: MU5101";
    var CITIES_HINT = "\u53EF\u7528 node skill.js cities --query <\u5173\u952E\u8BCD> \u67E5\u770B\u652F\u6301\u7684\u57CE\u5E02";
    function resolveDeps(deps) {
      const d = deps || {};
      return {
        api: d.api || defaultApi,
        fs: d.fs || defaultFlightStats,
        merge: d.merge || defaultMerge,
        resolveCity: d.resolveCity || citiesModule.resolveCity,
        listCities: d.listCities || citiesModule.listCities,
        now: d.now || (() => /* @__PURE__ */ new Date())
      };
    }
    function toDate(now) {
      if (typeof now === "function") return now();
      if (now instanceof Date) return now;
      if (now === void 0 || now === null) return /* @__PURE__ */ new Date();
      return new Date(now);
    }
    function todayShanghai(now) {
      const dt = toDate(now);
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(dt);
      const pick = (type) => parts.find((p) => p.type === type).value;
      return `${pick("year")}-${pick("month")}-${pick("day")}`;
    }
    function validateDate(input) {
      if (typeof input !== "string") {
        return { ok: false, error: "\u53C2\u6570\u9519\u8BEF", message: `\u65E5\u671F\u4E0D\u80FD\u4E3A\u7A7A\u3002${DATE_HINT}` };
      }
      const raw = input;
      if (!DATE_FORMAT_RE.test(raw)) {
        return { ok: false, error: "\u53C2\u6570\u9519\u8BEF", message: `\u65E5\u671F\u683C\u5F0F\u9519\u8BEF: ${input}\u3002${DATE_HINT}` };
      }
      const [year, month, day] = raw.split("-").map(Number);
      const dt = /* @__PURE__ */ new Date(0);
      dt.setUTCFullYear(year, month - 1, day);
      dt.setUTCHours(0, 0, 0, 0);
      if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
        return { ok: false, error: "\u53C2\u6570\u9519\u8BEF", message: `\u65E5\u671F\u4E0D\u5B58\u5728: ${input}\u3002${DATE_HINT}` };
      }
      return { ok: true, date: raw };
    }
    function normalizeFlightNo(input) {
      if (typeof input !== "string") return null;
      const cleaned = input.trim().toUpperCase().replace(/[\s-]+/g, "");
      if (!FLIGHT_NO_RE.test(cleaned)) return null;
      return cleaned;
    }
    function textOrNull(value) {
      if (value === null || value === void 0) return null;
      const s = String(value).trim();
      return s === "" ? null : s;
    }
    function numberOrNull(value) {
      if (value === null || value === void 0 || value === "") return null;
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
          name: textOrNull(r.airlineName)
        },
        departure: {
          code: textOrNull(r.dcode),
          airport: textOrNull(r.dpName),
          terminal: textOrNull(r.dtname),
          time: textOrNull(r.dTime),
          estimatedTime: textOrNull(r.edTime),
          zone: textOrNull(r.depZone)
        },
        arrival: {
          code: textOrNull(r.acode),
          airport: textOrNull(r.apName),
          terminal: textOrNull(r.atname),
          time: textOrNull(r.aTime),
          zone: textOrNull(r.arrZone),
          dayInterval: numberOrNull(r.dayInterval),
          arriveDate: textOrNull(r.arriveDate)
        },
        status: srak,
        cancelled: color === 3 || srak === "\u822A\u73ED\u53D6\u6D88",
        codeshare: crrFno ? { flightNo: crrFno, airline: textOrNull(r.crrAname) } : null,
        delayReason: textOrNull(r.delayRsn)
      };
    }
    function fail(error, message) {
      const data = { error, message };
      return { ok: false, data, output: JSON.stringify(data, null, 2) };
    }
    function showRaw(value) {
      return value === null || value === void 0 || value === "" ? "\u7F3A\u5931" : String(value);
    }
    function rangeMessage(date) {
      return `\u65E5\u671F\u8D85\u51FA\u53EF\u67E5\u8303\u56F4: ${date}\u3002\u4E0A\u6E38\u4EC5\u652F\u6301\u67E5\u8BE2\u4ECA\u5929\u5F80\u524D 4 \u5929\u8D77\u7684\u65E5\u671F\uFF0C\u8BF7\u6539\u7528\u66F4\u8FD1\u7684\u65E5\u671F`;
    }
    function mapFlightError(rt, rtmsg, date) {
      if (rt === 1001) return fail("\u53C2\u6570\u9519\u8BEF", rangeMessage(date));
      if (rt === 1002) {
        return fail(
          "\u65E0\u6548\u822A\u73ED\u53F7",
          "\u822A\u73ED\u53F7\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u540E\u91CD\u8BD5\uFF08\u6CE8\u610F MU510 \u8FD9\u7C7B\u77ED\u53F7\u53EF\u80FD\u662F\u53E6\u4E00\u4E2A\u771F\u5B9E\u822A\u73ED\uFF09"
        );
      }
      if (rt === 2) return fail("\u65E0\u7ED3\u679C", `\u8BE5\u822A\u73ED\u5728 ${date} \u6CA1\u6709\u52A8\u6001\u6570\u636E`);
      return fail("\u4E0A\u6E38\u8FD4\u56DE\u5F02\u5E38", `\u4E0A\u6E38\u8FD4\u56DE\u5F02\u5E38: rt=${showRaw(rt)}, rtmsg=${showRaw(rtmsg)}`);
    }
    function mapRouteError(rt, rtmsg, oq, date, from, to, fromInput, toInput) {
      if (rt === 1001) return fail("\u53C2\u6570\u9519\u8BEF", rangeMessage(date));
      if (rt === 1002) return fail("\u65E0\u6548\u822A\u73ED\u53F7", "\u822A\u73ED\u53F7\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u540E\u91CD\u8BD5");
      if (rt === 2) {
        if (typeof oq === "string" && oq.includes("|")) {
          const parts = oq.split("|");
          const left = (parts[0] || "").trim();
          const right = (parts[1] || "").trim();
          if (left === "" || right === "") {
            const sides = [];
            if (left === "") sides.push(`\u51FA\u53D1\u57CE\u5E02\u300C${fromInput}\u300D`);
            if (right === "") sides.push(`\u5230\u8FBE\u57CE\u5E02\u300C${toInput}\u300D`);
            return fail("\u672A\u77E5\u57CE\u5E02", `\u4E0A\u6E38\u672A\u8BC6\u522B${sides.join("\u3001")}\uFF0C${CITIES_HINT}`);
          }
        }
        return fail("\u65E0\u822A\u73ED", `${from.name} \u2192 ${to.name} \u5728 ${date} \u6CA1\u6709\u822A\u73ED\u6570\u636E`);
      }
      return fail("\u4E0A\u6E38\u8FD4\u56DE\u5F02\u5E38", `\u4E0A\u6E38\u8FD4\u56DE\u5F02\u5E38: rt=${showRaw(rt)}, rtmsg=${showRaw(rtmsg)}`);
    }
    var FLIGHT_HEADERS = ["\u822A\u73ED\u53F7", "\u822A\u53F8", "\u51FA\u53D1", "\u5230\u8FBE", "\u8D77\u98DE", "\u964D\u843D", "\u72B6\u6001"];
    function charWidth(ch) {
      const code = ch.codePointAt(0);
      if (code >= 4352 && code <= 4447 || code >= 11904 && code <= 42191 || code >= 44032 && code <= 55203 || code >= 63744 && code <= 64255 || code >= 65072 && code <= 65135 || code >= 65280 && code <= 65376 || code >= 65504 && code <= 65510) {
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
      const formatRow = (cells) => cells.map((cell, idx) => padRight(cell == null ? "" : String(cell), widths[idx])).join("  ").replace(/ +$/, "");
      return [formatRow(headers), ...rows.map(formatRow)].join("\n");
    }
    function cellText(value) {
      if (value === null || value === void 0 || value === "") return "-";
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
      const noCell = flight.codeshare && flight.codeshare.flightNo ? `${flightNo}\uFF08\u5171\u4EAB ${flight.codeshare.flightNo}\uFF09` : flightNo;
      const airline = flight.airline ? flight.airline.name || flight.airline.code || "-" : "-";
      return [
        noCell,
        airline,
        locationText(flight.departure),
        locationText(flight.arrival),
        cellText(flight.departure && flight.departure.time),
        cellText(flight.arrival && flight.arrival.time),
        cellText(flight.status)
      ];
    }
    function renderFlightTable(flights) {
      return renderAlignedTable(FLIGHT_HEADERS, flights.map(flightRow));
    }
    function renderRouteTable(data) {
      const lines = [renderFlightTable(data.flights)];
      if (data.codeshareHidden > 0) {
        lines.push(
          `\u5171 ${data.total} \u73ED\uFF0C\u5DF2\u6298\u53E0 ${data.codeshareHidden} \u73ED\u5171\u4EAB\u822A\u73ED\uFF08\u4F7F\u7528 --all \u5C55\u5F00\uFF09\uFF0C\u5F53\u524D\u663E\u793A ${data.count} \u73ED`
        );
      } else {
        lines.push(`\u5171 ${data.count} \u73ED`);
      }
      return lines.join("\n");
    }
    function renderCitiesTable(data) {
      const rows = data.cities.map((c) => [c.code, c.name]);
      return renderAlignedTable(["\u57CE\u5E02\u7801", "\u57CE\u5E02\u540D"], rows);
    }
    function statsTimeText(side) {
      if (!side) return "\u7F3A\u5931";
      const sched = showRaw(side.scheduled);
      const actual = side.actual;
      if (!actual) return `\u6682\u65E0\u8BB0\u5F55\uFF08\u8BA1\u5212 ${sched}\uFF09`;
      const label = actual.kind === "actual" ? "\u5B9E\u9645" : "\u9884\u8BA1";
      return `${label} ${showRaw(actual.time)}\uFF08\u8BA1\u5212 ${sched}\uFF09`;
    }
    function statsDelayText(value) {
      return value === null || value === void 0 ? "\u7F3A\u5931" : `${value} \u5206\u949F`;
    }
    function statsConflictsText(conflicts) {
      if (!Array.isArray(conflicts) || conflicts.length === 0) return "\u65E0";
      return conflicts.map((c) => `${c.field}\uFF08\u643A\u7A0B: ${showRaw(c.ctrip)} / FlightStats: ${showRaw(c.flightstats)}\uFF09`).join("\uFF1B");
    }
    function renderFlightStatsBlock(data) {
      const sourceLabel = data.sources && data.sources.flightstats ? data.sources.flightstats : "\u672A\u67E5\u8BE2";
      const lines = [];
      for (const flight of data.flights) {
        const title = flight.flightNo || "\u822A\u73ED";
        const fs = flight.flightstats;
        if (!fs) {
          lines.push(`FlightStats \u660E\u7EC6\uFF08${title}\uFF09\uFF1A${sourceLabel}`);
          continue;
        }
        const status = fs.status || {};
        const statusZh = status.zh || status.raw || "\u7F3A\u5931";
        const statusRaw = status.raw && status.raw !== statusZh ? `\uFF08${status.raw}\uFF09` : "";
        const description = status.description ? `\uFF0C${status.description}` : "";
        const dep = fs.departure || {};
        const arr = fs.arrival || {};
        const delay = fs.delay || {};
        lines.push(`FlightStats \u660E\u7EC6\uFF08${title}\uFF09\uFF1A`);
        lines.push(`  \u72B6\u6001: ${statusZh}${statusRaw}${description}`);
        lines.push(`  \u8D77\u98DE: ${statsTimeText(dep)}`);
        lines.push(`  \u964D\u843D: ${statsTimeText(arr)}`);
        lines.push(
          `  \u5EF6\u8BEF: \u8D77\u98DE ${statsDelayText(delay.departure)} / \u5230\u8FBE ${statsDelayText(delay.arrival)}`
        );
        lines.push(`  \u767B\u673A\u53E3: \u51FA\u53D1 ${showRaw(dep.gate)} / \u5230\u8FBE ${showRaw(arr.gate)}`);
        lines.push(`  \u884C\u674E\u8F6C\u76D8: ${showRaw(arr.baggage)}`);
        lines.push(`  \u673A\u578B: ${showRaw(fs.aircraft)}`);
        lines.push(`  \u65F6\u957F: ${showRaw(fs.duration)}`);
        lines.push(`  \u6700\u540E\u66F4\u65B0: ${showRaw(status.lastUpdated)}`);
        lines.push(`  \u51B2\u7A81: ${statsConflictsText(flight.conflicts)}`);
      }
      if (lines.length === 0) {
        lines.push(`FlightStats \u660E\u7EC6\uFF1A${sourceLabel}`);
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
    function invalidFlightNoMessage(raw) {
      const shown = raw === null || raw === void 0 ? "" : String(raw);
      if (shown.trim() === "") return `\u822A\u73ED\u53F7\u4E0D\u80FD\u4E3A\u7A7A\uFF0C${FLIGHT_NO_HINT}`;
      return `\u65E0\u6548\u7684\u822A\u73ED\u53F7: ${shown}\uFF0C${FLIGHT_NO_HINT}`;
    }
    async function cmdFlight2(opts, positional, deps) {
      const d = resolveDeps(deps);
      const o = opts || {};
      const dateInput = o.date === void 0 ? todayShanghai(d.now()) : o.date;
      const dateCheck = validateDate(dateInput);
      if (!dateCheck.ok) return fail(dateCheck.error, dateCheck.message);
      const date = dateCheck.date;
      const rawNo = positional && positional[0];
      const flightNo = normalizeFlightNo(rawNo);
      if (!flightNo) return fail("\u53C2\u6570\u9519\u8BEF", invalidFlightNoMessage(rawNo));
      const ctripPromise = d.api.queryFlight(flightNo, date);
      const fsPromise = o["ctrip-only"] ? Promise.resolve(null) : Promise.resolve().then(() => d.fs.queryFlightStats(flightNo, date)).catch((err) => ({
        success: false,
        error: "\u8BF7\u6C42\u5931\u8D25",
        message: err && err.message ? err.message : String(err)
      }));
      const [res, fsRes] = await Promise.all([ctripPromise, fsPromise]);
      if (!res || res.success !== true) {
        return fail(
          res && res.error ? res.error : "\u8BF7\u6C42\u5931\u8D25",
          res && res.message ? res.message : "\u4E0A\u6E38\u8BF7\u6C42\u5931\u8D25"
        );
      }
      const body = res.data || {};
      if (body.rt !== 4) {
        return mapFlightError(body.rt, body.rtmsg, date);
      }
      const rawList = Array.isArray(body.flst) ? body.flst : [];
      let flightstatsSource;
      if (rawList.length === 0) {
        if (fsRes === null) flightstatsSource = "\u672A\u67E5\u8BE2";
        else if (fsRes && fsRes.success === true) flightstatsSource = "ok";
        else flightstatsSource = fsRes && fsRes.error ? fsRes.error : "\u8BF7\u6C42\u5931\u8D25";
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
        flights
      };
      return success(data, o, "flight");
    }
    function normFlightKey(value) {
      if (value === null || value === void 0) return "";
      return String(value).trim().toUpperCase().replace(/[\s-]+/g, "");
    }
    async function cmdRoute2(opts, positional, deps) {
      const d = resolveDeps(deps);
      const o = opts || {};
      const dateInput = o.date === void 0 ? todayShanghai(d.now()) : o.date;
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
          res && res.error ? res.error : "\u8BF7\u6C42\u5931\u8D25",
          res && res.message ? res.message : "\u4E0A\u6E38\u8BF7\u6C42\u5931\u8D25"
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
        const fnoSet = /* @__PURE__ */ new Set();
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
          to: { input: toInput, code: to.code, name: to.name, source: to.source }
        },
        total,
        count: flights.length,
        codeshareHidden,
        flights
      };
      return success(data, o, "route");
    }
    function cmdCities2(opts, positional, deps) {
      const d = resolveDeps(deps);
      const o = opts || {};
      const keyword = typeof o.query === "string" ? o.query.trim() : "";
      const cities = d.listCities({ query: keyword });
      const data = {
        query: { type: "cities", keyword: keyword === "" ? null : keyword },
        count: cities.length,
        cities
      };
      return success(data, o, "cities");
    }
    module2.exports = {
      todayShanghai,
      validateDate,
      normalizeFlightNo,
      normalizeFlight,
      cmdFlight: cmdFlight2,
      cmdRoute: cmdRoute2,
      cmdCities: cmdCities2
    };
  }
});

// run.js
var { SKILL_VERSION } = require_api();
var { cmdFlight, cmdRoute, cmdCities } = require_commands();
var BOOLEAN_OPTIONS = /* @__PURE__ */ new Set(["table", "json", "all", "ctrip-only"]);
function parseOptions(args, startIndex) {
  const opts = {};
  const positional = [];
  let i = startIndex;
  while (i < args.length) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      let key;
      let inlineValue;
      if (eq !== -1) {
        key = arg.slice(2, eq);
        inlineValue = arg.slice(eq + 1);
      } else {
        key = arg.slice(2);
      }
      key = key.toLowerCase();
      if (BOOLEAN_OPTIONS.has(key)) {
        opts[key] = true;
        i++;
      } else if (inlineValue !== void 0) {
        opts[key] = inlineValue;
        i++;
      } else if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
        opts[key] = args[i + 1];
        i += 2;
      } else {
        opts[key] = true;
        i++;
      }
    } else {
      positional.push(arg);
      i++;
    }
  }
  return { opts, positional };
}
function showHelp() {
  console.log(`
\u643A\u7A0B\u822A\u73ED\u52A8\u6001\u67E5\u8BE2\u5DE5\u5177 v${SKILL_VERSION}

\u7528\u6CD5:
  node skill.js <command> [args] [options]

\u547D\u4EE4:
  flight <flightNo>              \u67E5\u8BE2\u5355\u4E2A\u822A\u73ED\u52A8\u6001
  route <from> <to>              \u67E5\u8BE2\u822A\u7EBF\u5F53\u65E5\u822A\u73ED\u5217\u8868
  cities                         \u5217\u51FA\u5185\u7F6E\u57CE\u5E02\u7801\u8868

\u9009\u9879:
  --date <YYYY-MM-DD>            \u67E5\u8BE2\u65E5\u671F\uFF0C\u9ED8\u8BA4\u4E0A\u6D77\u65F6\u533A\u4ECA\u5929\uFF08flight / route\uFF09
  --query <\u5173\u952E\u8BCD>               \u6309\u57CE\u5E02\u7801\u6216\u57CE\u5E02\u540D\u8FC7\u6EE4\uFF08cities\uFF09
  --all                          \u5C55\u5F00\u5171\u4EAB\u822A\u73ED\uFF08\u9ED8\u8BA4\u6298\u53E0\uFF0Croute\uFF09
  --ctrip-only                   \u4EC5\u67E5\u643A\u7A0B\uFF0C\u8DF3\u8FC7 FlightStats \u6570\u636E\u6E90\uFF08flight\uFF09
  --table                        \u5BF9\u9F50\u8868\u683C\u8F93\u51FA\uFF08\u9ED8\u8BA4\u8F93\u51FA JSON\uFF09
  --json                         \u8F93\u51FA JSON\uFF08\u9ED8\u8BA4\u884C\u4E3A\u7684\u663E\u5F0F\u522B\u540D\uFF09
  -h, --help                     \u663E\u793A\u5E2E\u52A9
  -v, --version                  \u663E\u793A\u7248\u672C

\u8BF4\u660E:
  - flight \u547D\u4EE4\u5E76\u884C\u67E5\u8BE2\u643A\u7A0B\u4E0E FlightStats \u4E24\u4E2A\u6570\u636E\u6E90\uFF0C\u8017\u65F6\u7EA6\u6570\u79D2\uFF08FlightStats \u4E3B\u5BFC\uFF09\uFF1B
    --ctrip-only \u53EF\u8DF3\u8FC7 FlightStats \u9000\u56DE\u6BEB\u79D2\u7EA7\u54CD\u5E94\u3002
  - \u57CE\u5E02\u652F\u6301\u57CE\u5E02\u7801\uFF08SHA\uFF09\u3001\u673A\u573A\u4E09\u5B57\u7801\uFF08PEK\uFF09\u4E0E\u4E2D\u6587\u540D\uFF08\u4E0A\u6D77\uFF09\uFF1B\u673A\u573A\u7801\u81EA\u52A8\u6620\u5C04\u4E3A\u57CE\u5E02\u7801\u3002
  - \u822A\u73ED\u53F7\u5FFD\u7565\u5927\u5C0F\u5199\u3001\u8FDE\u5B57\u7B26\u4E0E\u7A7A\u683C\uFF0Cmu5101\u3001MU-5101 \u5747\u5F52\u4E00\u5316\u4E3A MU5101\uFF1B\u4E0D\u505A\u524D\u7F00\u8865\u5168\u3002
  - \u65E5\u671F\u5FC5\u987B\u4E3A YYYY-MM-DD \u4E14\u662F\u771F\u5B9E\u65E5\u5386\u65E5\uFF1B\u4E0A\u6E38\u4EC5\u652F\u6301\u4ECA\u5929\u5F80\u524D 4 \u5929\u8D77\u7684\u65E5\u671F\u3002
  - \u5171\u4EAB\u822A\u73ED\u9ED8\u8BA4\u6298\u53E0\uFF08\u4EC5\u6298\u53E0\u627F\u8FD0\u822A\u73ED\u4E5F\u5728\u7ED3\u679C\u96C6\u4E2D\u7684\u6761\u76EE\uFF09\uFF0C--all \u5C55\u5F00\u5168\u90E8\u3002

\u793A\u4F8B:
  # \u67E5\u8BE2\u6307\u5B9A\u65E5\u671F\u822A\u73ED\u52A8\u6001
  node skill.js flight MU5101 --date 2026-12-25

  # \u67E5\u8BE2\u4ECA\u65E5\u822A\u73ED\u52A8\u6001\uFF08\u7701\u7565\u65E5\u671F\u9ED8\u8BA4\u4E0A\u6D77\u65F6\u533A\u4ECA\u5929\uFF09
  node skill.js flight CA1831

  # \u67E5\u8BE2\u4E0A\u6D77\u5230\u5317\u4EAC\u7684\u5F53\u65E5\u822A\u73ED
  node skill.js route \u4E0A\u6D77 \u5317\u4EAC --date 2026-12-25

  # \u673A\u573A\u7801\u81EA\u52A8\u6620\u5C04\u4E3A\u57CE\u5E02\u7801\uFF0C\u8868\u683C\u8F93\u51FA\u5E76\u5C55\u5F00\u5171\u4EAB\u822A\u73ED
  node skill.js route SHA PEK --date 2026-12-25 --all --table

  # \u56FD\u9645\u822A\u7EBF\uFF08\u4E1C\u4EAC\uFF09
  node skill.js route \u4E0A\u6D77 \u4E1C\u4EAC --date 2026-12-25 --table

  # \u67E5\u8BE2\u57CE\u5E02\u7801
  node skill.js cities --query \u4E0A\u6D77

  # \u67E5\u770B\u7248\u672C
  node skill.js -v
`);
}
var COMMANDS = {
  flight: {
    handler: (opts, pos) => cmdFlight(opts, pos),
    args: ["flightNo"],
    req: ["\u822A\u73ED\u53F7"]
  },
  route: {
    handler: (opts, pos) => cmdRoute(opts, pos),
    args: ["from", "to"],
    req: ["\u51FA\u53D1\u57CE\u5E02", "\u5230\u8FBE\u57CE\u5E02"]
  },
  cities: {
    handler: (opts, pos) => cmdCities(opts, pos),
    args: [],
    req: []
  }
};
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "-h" || args[0] === "--help") {
    showHelp();
    return;
  }
  if (args[0] === "-v" || args[0] === "--version") {
    console.log(`flight-query v${SKILL_VERSION}`);
    return;
  }
  const command = args[0];
  const { opts, positional } = parseOptions(args, 1);
  const cmd = COMMANDS[command];
  if (!cmd) {
    console.log(JSON.stringify({ error: "\u672A\u77E5\u547D\u4EE4", message: `\u4E0D\u652F\u6301\u547D\u4EE4: ${command}\uFF0C\u4F7F\u7528 --help \u67E5\u770B\u5E2E\u52A9` }, null, 2));
    process.exitCode = 1;
    return;
  }
  for (let i = 0; i < cmd.args.length; i++) {
    if (!positional[i]) {
      console.log(JSON.stringify({ error: "\u53C2\u6570\u9519\u8BEF", message: `${command} \u547D\u4EE4\u9700\u8981${cmd.req[i]}\u53C2\u6570` }, null, 2));
      process.exitCode = 1;
      return;
    }
  }
  const result = await cmd.handler(opts, positional);
  if (result && result.ok) {
    console.log(result.output);
    process.exitCode = 0;
    return;
  }
  const errData = result && result.data ? result.data : { error: "\u7A0B\u5E8F\u9519\u8BEF", message: "\u547D\u4EE4\u672A\u8FD4\u56DE\u7ED3\u679C" };
  console.log(JSON.stringify({ error: errData.error, message: errData.message }, null, 2));
  process.exitCode = 1;
}
main().catch((err) => {
  console.log(JSON.stringify({ error: "\u7A0B\u5E8F\u9519\u8BEF", message: err && err.message ? err.message : String(err) }, null, 2));
  process.exitCode = 1;
});
