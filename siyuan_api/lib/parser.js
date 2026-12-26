/**
 * 命令行参数解析
 */

// 短布尔标志（精确匹配）
const SHORT_FLAGS = {
  "-h": "help",
  "-v": "version"
};

// 长布尔标志（键转小写后匹配，--HELP / --Version 等价）
const LONG_FLAGS = {
  help: "help",
  version: "version"
};

// 带值选项白名单（键一律小写）
const VALUE_OPTIONS = new Set([
  "format", "notebook", "path", "title", "parentid",
  "nextid", "previousid", "attrs", "url", "token"
]);

/**
 * 解析命令行参数
 * @param {string[]} args - 参数数组
 * @returns {Object} { positional: string[], options: Object }
 */
function parseArgs(args) {
  const options = {};
  const positional = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    // 选项终止符：其后参数原样归入 positional
    if (arg === "--") {
      for (let j = i + 1; j < args.length; j++) {
        positional.push(args[j]);
      }
      break;
    }

    if (Object.prototype.hasOwnProperty.call(SHORT_FLAGS, arg)) {
      options[SHORT_FLAGS[arg]] = true;
      continue;
    }

    // 长布尔标志先转小写再判断（与旧实现的大小写行为保持一致）
    if (arg.startsWith("--") && Object.prototype.hasOwnProperty.call(LONG_FLAGS, arg.slice(2).toLowerCase())) {
      options[LONG_FLAGS[arg.slice(2).toLowerCase()]] = true;
      continue;
    }

    // --key=value：仅对白名单内的键生效，= 后内容原样作为值（可为空串）
    if (arg.startsWith("--") && arg.includes("=")) {
      const eq = arg.indexOf("=");
      const key = arg.slice(2, eq).toLowerCase();
      if (VALUE_OPTIONS.has(key)) {
        options[key] = arg.slice(eq + 1);
      } else {
        positional.push(arg);
      }
      continue;
    }

    // --key value：命中白名单时无条件消费下一个参数；
    // 转小写：使 --parentID / --nextID 等任意大小写均与 cmd 中 options.parentid 小写访问匹配
    if (arg.startsWith("--") && VALUE_OPTIONS.has(arg.slice(2).toLowerCase())) {
      if (i + 1 < args.length) {
        options[arg.slice(2).toLowerCase()] = args[i + 1];
        i++;
      }
      continue;
    }

    // 未识别参数（含 -5 dollars、- item、--- 等正文）一律归入 positional
    positional.push(arg);
  }

  return { positional, options };
}

module.exports = {
  parseArgs
};
