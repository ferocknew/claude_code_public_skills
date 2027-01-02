/**
 * 命令行参数解析
 *
 * 支持形式:
 *   --key value     普通选项
 *   --key=value     等号写法（按首个 = 切分，值保留后续的 =）
 *   --flag          布尔选项（命中 BOOLEAN_FLAGS 时不消费下一个 token）
 *   --flag=value    布尔选项等号写法（false/0/no/空串为假，其余非空值为真）
 *   -h / -v         短选项
 *
 * 未知位置参数按出现顺序收集到 positional。
 */

const BOOLEAN_FLAGS = new Set([
  "h",
  "help",
  "v",
  "version",
  "pty",
  "force",
  "keep-going",
  "keepgoing",
  "try-keyboard-interactive",
  "trykeyboardinteractive",
  "insecure",
  "quiet",
  "stdin",
  "no-dotenv",
]);

/**
 * 解析命令行参数
 * @param {string[]} args - 参数数组
 * @returns {{positional: string[], options: Object}}
 */
function parseArgs(args) {
  const options = {};
  const positional = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "--") {
      // 之后所有参数都视为位置参数
      positional.push(...args.slice(i + 1));
      break;
    }

    if (arg.startsWith("--")) {
      const body = arg.slice(2);
      const eq = body.indexOf("=");
      if (eq !== -1) {
        const eqKey = body.slice(0, eq).toLowerCase();
        const eqValue = body.slice(eq + 1);
        if (BOOLEAN_FLAGS.has(eqKey)) {
          const lowered = eqValue.toLowerCase();
          options[eqKey] = !(lowered === "" || lowered === "false" || lowered === "0" || lowered === "no");
        } else {
          options[eqKey] = eqValue;
        }
        continue;
      }
      const key = body.toLowerCase();
      if (BOOLEAN_FLAGS.has(key)) {
        options[key] = true;
        continue;
      }
      const value = args[i + 1];
      if (value !== undefined && !value.startsWith("--")) {
        options[key] = value;
        i++;
      } else {
        options[key] = true;
      }
    } else if (arg.startsWith("-") && arg.length > 1) {
      options[arg.slice(1).toLowerCase()] = true;
    } else {
      positional.push(arg);
    }
  }

  return { positional, options };
}

module.exports = { parseArgs };
