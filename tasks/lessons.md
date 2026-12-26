# Lessons

- 2026-05-31：为本仓库新增 Node.js skill 时，优先遵循现有 `pnpm-lock.yaml` 习惯，使用 `pnpm install` / `pnpm build` 验证，不要提交 npm 生成的 `package-lock.json`。
- 2026-05-31：生成 skill 专用 `.env` 时只放必要配置，并使用带业务前缀的大写变量名，例如 `FINANCIAL_MCP_URL`、`FINANCIAL_MCP_TOKEN`，避免通用 `url`、`token` 造成冲突。
- 2026-10-24：Windows 上重写 git 历史时，filter-repo 与 filter-branch 都会被含尾随空格的非法路径（GitHub 网页误建的 `agent-browser /SKILL.md`）卡死；先用 `git -c core.protectNTFS=false filter-branch --index-filter` 删除该路径，再做 `tree-filter` 内容替换；完成后 `git diff <重写前树> HEAD` 必须为空再推送。
- 2026-10-24：Windows Git Bash 会在 node 启动前把 `/tmp`、`/var/www` 等远端绝对路径改写成 `C:/Users/.../Temp`、`C:/Program Files/Git/...`，表现为 sftp 报 `No such file`；sftp 远端参数必须经 `normalizeRemotePath()` 按 `MSYSTEM`/`EXEPATH` 还原，自定义 MSYS 挂载用 `MSYS_NO_PATHCONV=1`。
- 2026-12-26：验证 skill 时不要在本地起任何应用（用户明确要求）：用 `node --require` 预加载进程内 `fetch` 替身，被测入口复制到系统临时目录运行；`lib/api.js` 在模块加载时执行 `const fetch = globalThis.fetch`，替身必须在 `require` 之前预加载；`AbortSignal.timeout` 的定时器不阻止事件循环退出，替身下 CLI 子进程会提前以退出码 0 结束，超时用例要挂保活定时器，且超时必须来自被测代码的 `signal`。
- 2026-12-26：改完源码必须重建 `skill.js` 并核对：`build.js` 失败只打印 `✗` 不改退出码；esbuild 默认 ascii 输出，产物里的中文是 Unicode 转义，核对中文标记要先解码；banner 第 2 行版本要与 `SKILL.md` 的 `version:` 一致，且产物 mtime 晚于所有源码。
- 2026-12-26：pnpm 12.4.1 下 `pnpm install` 会忽略 `package.json` 的 `pnpm.overrides`、删除锁文件顶层 `overrides` 段、自动生成技能目录的 `pnpm-workspace.yaml`，并因 esbuild 的 postinstall 被拦截而以退出码 1 结束（包已装好）；依赖装好后重建只用 `pnpm run build`，生成的工作区文件在提交前删除。
- 2026-12-26：测试时不得在技能目录内直接运行 `run.js` / `skill.js` 或 `require('./lib/env')`，会加载同目录 `.env` 的真实地址与 Token；子 Agent 的回传结论要逐条用 `git diff` 和只读命令核对，不能直接采信。
