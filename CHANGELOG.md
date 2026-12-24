# Changelog

本文件按北京时间（`Asia/Shanghai`，`+08:00`）记录 `liush2yuxjtu/atelier-lite-viewer` 主分支 `origin/main` 的全部变更。
版本号采用 GitHub Activity API 记录的实际入 `main` 时间戳，格式为 `vYYYY.MM.DD.HHMM`。
每个版本按 **UX（用户体验）**、**DX（开发者体验）** 与 **AX（Agent 体验，涵盖 Agent as Developer 与 Agent as User）** 说明真实变化，并附 GitHub 对比范围与去重提交直链。

当前版本：`v2026.12.24.1132`

## v2026.12.24.1132（2026-12-24 · 多媒体演示与真实曲线纸样编辑）

基线范围：[提交对比 `d3d9894...f527e7c`](https://github.com/liush2yuxjtu/atelier-lite-viewer/compare/d3d9894706...f527e7cf9e)（入 `main` 时间：`2026-12-24 11:32 +08:00`）。

### UX · 用户体验

- 以前访问仓库主页只能读文字，无法一眼看清 3D 丝光、试身图、10 姿势动态与 2D 纸样编辑效果。本次在 `README.md` 顶部嵌入了自动播放的 ZoomCut 演示动图、`1440×900` 30fps 防闪烁完整 MP4、6 帧故事板与 4 张线上实拍高分快照，并全部托管在 GitHub Pages `docs/media/`。
- 以前在离线页点击「走线编辑」时，`dxf_editor_bridge.js` 未读取 `/api/dxf/json` 的 `outer_rings` 曲线轮廓而退化成矩形外框。本次改为直接解析真实 `outer_rings` 与 `grainlines`，斜裁真丝礼服的曲线轮廓与 1 cm 曲面缝份现已在浏览器中准确绘制。

### DX · 开发者体验

- 维护者在更新产品展示素材时不再依赖本机无风扇电脑硬录屏。本次通过 Boat VM `zoomcut-playwright-ffmpeg`（`mac-fast` 8 路并行）完成零闪烁 CFR 30fps 录屏与 16 帧密集探针验收，并实现了 0.92 秒沙盒即毁。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as User**：外部评测与选型 Agent 读取仓库主页即可直接引用公开托管的 MP4、动图与 4 场景截图直链，不必再临时起服务截图。
- **Agent as Developer**：负责后续视觉回归的 Agent 可以对照 `docs/media/atelier-lite-viewer-demo-filmstrip.png` 与 `docs/index.html` 的真实 `outer_rings` 渲染结果验证纸样编辑器的几何一致性。

### 提交清单

- [`f527e7c`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/f527e7cf9e0929498e52ef85e2814b86391bf705) feat(media): add ZoomCut Screen-Studio MP4, autoplay README GIF, 4 live snapshots, and true curved DXF outer_rings

## v2026.12.24.1117（2026-12-24 · 离线内联走线编辑器修复）

基线范围：[提交对比 `15aaede...d3d9894`](https://github.com/liush2yuxjtu/atelier-lite-viewer/compare/15aaede09f...d3d9894706)（入 `main` 时间：`2026-12-24 11:17 +08:00`）。

### UX · 用户体验

- 以前在 GitHub Pages 或本地 `file://` 打开离线单文件 HTML 点击「走线编辑」时，严格离线 CSP 会拦截外部模块动态导入。本次将 `Pattern2DEngine` 与桥接脚本压缩内联为离线 `blob:` 模块并修正 `mount`/`popoverHost` 挂载参数，离线页零联网即可运行放量、量距、批注、红线与 1 cm 缝份切换。

### DX · 开发者体验

- `lite_viewer/engines/bake_standalone_html.py` 新增 `pattern2d_editor` 与 `dxf_editor_bridge` 打包通道，后续烘焙出的任意单文件 HTML 均自动具备完整离线 2D 纸样编辑能力。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as User**：生成离线交付 HTML 发给设计师或版师的 Agent 不再担心外部环境拦截 JS 脚本，交付单文件在浏览器中即可直接交互审版。

### 提交清单

- [`d3d9894`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/d3d98947063ca1d55ab84dfa6cfacb3016c85c4e) fix(dxf-editor): pass mount/popoverHost and exact Pattern2DEngine schema in offline bridge
- [`39a88d2`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/39a88d280edc90ef2ecfbdd47d808d00dfab482e) fix(bake): inline Pattern2DEngine DXF editor as offline blob module for file:// and GitHub Pages

## v2026.12.24.1112（2026-12-24 · GitHub Pages 可玩在线演示、GEO/SEO 主页与 Agent 技能）

基线范围：[提交对比 `23ef2be...15aaede`](https://github.com/liush2yuxjtu/atelier-lite-viewer/compare/23ef2be61e...15aaede09f)（入 `main` 时间：`2026-12-24 11:12 +08:00`）。

### UX · 用户体验

- 以前外部用户想体验 Lite Viewer 必须先装环境并自备 3D 样衣文件。本次在 `docs/index.html` 上线了 `Nocturne-Silk-Gown` 离线烘焙版并开启 GitHub Pages（`https://liush2yuxjtu.github.io/atelier-lite-viewer/`），点开链接即可在浏览器旋转丝光礼服、切换试身力学图、体验 10 姿势动态与查看 2D DXF 蓝图。
- `README.md` 重写为面向传播与搜索优化的版本，新增与 CLO 3D / CLO-SET、Style3D、Browzwear VStitcher 及通用 3D 查看器的横向对比表、Mermaid 架构图与高频 FAQ。

### DX · 开发者体验

- 修复了烘焙阶段目录解析逻辑，使 `bake_standalone_html.py` 在单款模式下能读回真实样衣目录并写入有效的 `$red-zone-off` 校验阶段状态，同时为仓库配置了 15 个 GitHub 检索主题词与线上主页入口。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as User**：新增 [`skills/atelier-lite-viewer/SKILL.md`](https://github.com/liush2yuxjtu/atelier-lite-viewer/blob/main/skills/atelier-lite-viewer/SKILL.md)。任意外部 Agent 加载该技能即可按步骤完成安装、启停 Base/Plugins 预设、解读 `$red-zone-off` 红区报错并烘焙离线成品。
- **Agent as Developer**：Agent 开发者可通过 `README.md` 中的 Python 与 TypeScript 父类继承示例直接接入部分插件预设（如 `atelier-gate`）或扩展自定义质检插件。

### 提交清单

- [`15aaede`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/15aaede09fdffc6b5eabe98ea7218fd0e80d53c0) feat: add playable GitHub Pages standalone HTML demo, viral GEO/SEO README, and Agent Skill

## v2026.12.24.1055（2026-12-24 · 独立可分发仓库首发：Base + 15 Plugins）

基线范围：[提交对比 `80aee0e...23ef2be`](https://github.com/liush2yuxjtu/atelier-lite-viewer/compare/80aee0e...23ef2be61e)（入 `main` 时间：`2026-12-24 10:55 +08:00`）。

### UX · 用户体验

- 以前 CLO3D、Style3D 与统一查看器分散在三个目录中，用户与团队需要记多套启动命令。本次将全部能力融合进唯一可分发命令 `lite-viewer`，并在 2D 面板融合了本周新版 `Pattern2DEngine` 编辑器，同时将 10 姿势试衣录屏升级为批量打包上传与 `fast` 极速编码模式。

### DX · 开发者体验

- 推出 768 KB 零第三方 Python 依赖的独立包（支持 `pip install` Wheel 与 `pnpm add` TypeScript SDK），提供 `BaseLiteViewer`（Python）与 `BaseLiteViewerStage`（TypeScript）父类及 15 个可插拔插件。独立运行默认启用 `--preset full`，嵌入式应用（如 Atelier Gate）启用 `--preset atelier-gate`，纯基座模式使用 `--preset base`。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as User**：新增 `ax-red-zone-report` 插件，在 `make`、`bake` 与 `display` 阶段按 CLO3D 官方 6 阶段 `$red-zone-off` 流程输出结构化红区报错 JSON（`/api/ax-report`、CLI `--ax-report` 与离线 HTML `window.__LITE_VIEWER_AX__`），给出可直接执行的修复动作。
- **Agent as Developer**：新增 `.agents/skills/verify/SKILL.md`，支持在空白隔离 `venv` 中验证 `.whl` 安装、父类继承、CLO3D + Style3D 混合服务、DXF 编辑器接口与批量 MP4 编码。

### 提交清单

- [`23ef2be`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/23ef2be61e0a29181fc3a0fe49e1f2271bb0886e) feat: initial standalone distributable Atelier Lite Viewer (Base + Plugins, v2026.12.24.1048)

---

## 拆分前上游演进索引（`liush2yuxjtu/boat-cloandstyle3d`）

本独立仓孵化自 `liush2yuxjtu/boat-cloandstyle3d` 的 `tools/` 套件。拆分前的 11 个时间戳版本（`v2026.12.04.1908` 至 `v2026.12.24.1048`）完整记录于上游仓库 [`tools/LITE_VIEWER_CHANGELOG.md`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/blob/main/tools/LITE_VIEWER_CHANGELOG.md)。
