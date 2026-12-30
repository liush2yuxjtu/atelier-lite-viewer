# Changelog

本文件按北京时间（`Asia/Shanghai`）记录 `<owner>/<repo>` 主分支 `origin/main` 每个有提交的工作日变更。
所有日期分组均按 GitHub Activity API 记录的实际入 `main` 时间核对，无提交的自然日不单列。
每个工作日按 **UX（用户体验）**、**DX（开发者体验）** 与 **AX（Agent 体验，同时覆盖 Agent as Developer 与 Agent as User）** 讲清楚真实变化，并附当日去重提交直链。

## YYYY-MM-DD（周X · N 次提交）

基线范围：[提交对比 `<before_7>...<after_7>`](https://github.com/<owner>/<repo>/compare/<before_10>...<after_10>)。

### UX · 用户体验

- 以前<目标用户遇到什么卡点或做不了什么>，现在<通过这项人话可见能力直接达成什么结果，控制在 1–2 句、约 60–110 字，不写内部函数名、公式、字节数或底层协议细节>。

### DX · 开发者体验

- 开发者<以前面临什么维护/调试/部署痛点>，现在<通过哪项核心脚本、结构或测试入口更稳、更快地完成开发与回归，控制在 1–2 句、约 60–110 字>。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as User**：<外部或业务 Agent 现在可以直接调用什么入口、参数或能力完成端到端任务，不再依赖手工操作或猜测>。
- **Agent as Developer**：<负责开发、测试或回归的 Agent 现在可以直接运行什么自检、调试器或验证套件拦住问题>。

### 提交清单

- [`<short_sha>`](https://github.com/<owner>/<repo>/commit/<full_sha>) <verbatim commit subject>

## 验收

- 本文件覆盖 YYYY-MM-DD 至 YYYY-MM-DD 全部 M 个有提交的工作日（共 K 条去重非合并提交）。
- 每个工作日的起止范围均已对照 GitHub Activity API `refs/heads/main` 与本地真实 `git diff` 核验。
- 相关线上站点与外部服务实时状态未在本轮日志发布中复测（未验证）。
