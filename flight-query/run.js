#!/usr/bin/env node
/**
 * 携程航班动态查询工具
 *
 * 用法:
 *   node skill.js <command> [args] [options]
 *
 * 命令:
 *   flight <flightNo> [--date YYYY-MM-DD] [--table] [--json]
 *       查询单个航班动态（--date 缺省为上海时区今天）
 *   route <from> <to> [--date YYYY-MM-DD] [--all] [--table] [--json]
 *       查询航线当日航班列表（共享航班默认折叠，--all 展开）
 *   cities [--query <关键词>] [--table] [--json]
 *       列出内置城市码表（288 个城市码 + 27 个机场码映射）
 */

const { SKILL_VERSION } = require("./lib/api");
const { cmdFlight, cmdRoute, cmdCities } = require("./lib/commands");

// 布尔开关不能吞掉后面的位置参数（如 route --table 上海 北京）
const BOOLEAN_OPTIONS = new Set(["table", "json", "all", "ctrip-only"]);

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
      } else if (inlineValue !== undefined) {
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
携程航班动态查询工具 v${SKILL_VERSION}

用法:
  node skill.js <command> [args] [options]

命令:
  flight <flightNo>              查询单个航班动态
  route <from> <to>              查询航线当日航班列表
  cities                         列出内置城市码表

选项:
  --date <YYYY-MM-DD>            查询日期，默认上海时区今天（flight / route）
  --query <关键词>               按城市码或城市名过滤（cities）
  --all                          展开共享航班（默认折叠，route）
  --ctrip-only                   仅查携程，跳过 FlightStats 数据源（flight）
  --table                        对齐表格输出（默认输出 JSON）
  --json                         输出 JSON（默认行为的显式别名）
  -h, --help                     显示帮助
  -v, --version                  显示版本

说明:
  - flight 命令并行查询携程与 FlightStats 两个数据源，耗时约数秒（FlightStats 主导）；
    --ctrip-only 可跳过 FlightStats 退回毫秒级响应。
  - 城市支持城市码（SHA）、机场三字码（PEK）与中文名（上海）；机场码自动映射为城市码。
  - 航班号忽略大小写、连字符与空格，mu5101、MU-5101 均归一化为 MU5101；不做前缀补全。
  - 日期必须为 YYYY-MM-DD 且是真实日历日；上游仅支持今天往前 4 天起的日期。
  - 共享航班默认折叠（仅折叠承运航班也在结果集中的条目），--all 展开全部。

示例:
  # 查询指定日期航班动态
  node skill.js flight MU5101 --date 2026-12-25

  # 查询今日航班动态（省略日期默认上海时区今天）
  node skill.js flight CA1831

  # 查询上海到北京的当日航班
  node skill.js route 上海 北京 --date 2026-12-25

  # 机场码自动映射为城市码，表格输出并展开共享航班
  node skill.js route SHA PEK --date 2026-12-25 --all --table

  # 国际航线（东京）
  node skill.js route 上海 东京 --date 2026-12-25 --table

  # 查询城市码
  node skill.js cities --query 上海

  # 查看版本
  node skill.js -v
`);
}

// ===================== 命令分发 =====================

const COMMANDS = {
  flight: {
    handler: (opts, pos) => cmdFlight(opts, pos),
    args: ["flightNo"],
    req: ["航班号"],
  },
  route: {
    handler: (opts, pos) => cmdRoute(opts, pos),
    args: ["from", "to"],
    req: ["出发城市", "到达城市"],
  },
  cities: {
    handler: (opts, pos) => cmdCities(opts, pos),
    args: [],
    req: [],
  },
};

// ===================== 主入口 =====================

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
    console.log(JSON.stringify({ error: "未知命令", message: `不支持命令: ${command}，使用 --help 查看帮助` }, null, 2));
    process.exitCode = 1;
    return;
  }

  for (let i = 0; i < cmd.args.length; i++) {
    if (!positional[i]) {
      console.log(JSON.stringify({ error: "参数错误", message: `${command} 命令需要${cmd.req[i]}参数` }, null, 2));
      process.exitCode = 1;
      return;
    }
  }

  // 用 process.exitCode 而非 process.exit：管道输出较大时避免 stdout 缓冲被截断，退出码语义一致
  const result = await cmd.handler(opts, positional);
  if (result && result.ok) {
    console.log(result.output);
    process.exitCode = 0;
    return;
  }

  const errData = result && result.data ? result.data : { error: "程序错误", message: "命令未返回结果" };
  console.log(JSON.stringify({ error: errData.error, message: errData.message }, null, 2));
  process.exitCode = 1;
}

main().catch((err) => {
  console.log(JSON.stringify({ error: "程序错误", message: err && err.message ? err.message : String(err) }, null, 2));
  process.exitCode = 1;
});
