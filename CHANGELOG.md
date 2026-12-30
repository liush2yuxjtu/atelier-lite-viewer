# Changelog

本文件按北京时间（`Asia/Shanghai`）记录 `liush2yuxjtu/atelier-lite-viewer` 主分支 `origin/main` 每个有提交的工作日变更。
所有日期分组均按 GitHub Activity API 记录的实际入 `main` 时间核对，无提交的自然日不单列。
每个工作日按 **UX（用户体验）**、**DX（开发者体验）** 与 **AX（Agent 体验，同时覆盖 Agent as Developer 与 Agent as User）** 讲清楚真实变化，并附当日去重提交直链。

## 2026-12-30（周三 · 1 次提交）

基线范围：[提交对比 `9d108f9...55211d7`](https://github.com/liush2yuxjtu/atelier-lite-viewer/compare/9d108f9fda...55211d7485)。

### DX · 开发者体验

- 从 `t3-home-repo` 安装 `.agents/skills/changelog-ship/` 技能与 `templates/CHANGELOG.template.md`，统一更新日志体例与远端读回流程。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as Developer**：仓内发版 Agent 可直接复用本地 `changelog-ship` 模板发布与核验日志。

### 提交清单

- [`55211d7`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/55211d7485ac152a57d2c78cbfda00999cced1b3) feat(skills): install changelog-ship skill and template from t3-home-repo

## 2026-12-28（周一 · 14 次提交）

基线范围：[提交对比 `96ddd34...9d108f9`](https://github.com/liush2yuxjtu/atelier-lite-viewer/compare/96ddd34cb3...9d108f9fda)。

### UX · 用户体验

- 上线 Design2Garment 在线 3D/2D 对照门户（`docs/d2g-proof/`）：首屏放大成衣主图并分栏呈现输入上下文与实测结果，支持严格受控 A/B 对照、一键盲测模式、7 套 2D 纸样红蓝叠图及 33 秒配音演示视频。
- 修复窄屏标题换行、叠图透明底遮挡与指标胶囊重叠，同时引入单次下载预加载与零刷新切换，审版切换更顺畅。

### DX · 开发者体验

- 为每套对照样衣挂齐 Gate 00 23 维款式识别、事后标签与结构化 Brief/CLO 实测记录，并对齐资源缓存参数避免重复拉取人台模型。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as User**：外部评测与审版 Agent 可直接读取每款样衣的结构化 JSON 评测记录与盲测 A/B 对照，不必人工拼凑证据。
- **Agent as Developer**：维护演示门户的 Agent 有了受控对照锁定规则与第一轮 hillclimb 审计数据，迭代视觉与指标不再跑偏。

### 提交清单

- [`9d108f9`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/9d108f9fdaf3ab141d4a051105b39223188b0d03) feat(d2g-proof): add honest post-hoc Gate 00 tag, 1-click blind A/B mode and Wave 1 hillclimb audit
- [`f2c6164`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/f2c6164ed0937f11ab5755bc860fd155473d3535) feat(d2g-proof): attach Gate 00 23-dim style recognition and enriched Brief v2 records
- [`d1888b3`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/d1888b390c8e51c51f84a0afcf3d19c2054f7839) feat(d2g-proof): separate 5-row Input Context block from 5-row Measured Result block
- [`1651ba8`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/1651ba88660b9bcef1ad1dedd7316501154da84c) fix(d2g-proof): audit-verified honest 3D showcase, 7/7 2D overlays, and 33s voiced ZoomCut demo
- [`bb16288`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/bb16288962fcdaceca4f3c58b141fed92dd50d28) feat(d2g-proof): lock A vs B into strict controlled pairs and replace dropdowns with locked badges
- [`8c1e817`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/8c1e81782df6dc58e2ebf5fa0f86a8545fa8b84c) feat(d2g-proof): deploy 33s voiced ZoomCut demo video, standalone demo.html, and modal player
- [`57eb55c`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/57eb55c4889c0147307cffe4444a12ec76c72845) polish(d2g-proof): fix wide delta-pill overlap, expand hero garment photos to >=75% visual area across both viewports
- [`38d4a37`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/38d4a37530ecd72b537348e356d0688473958b03) feat(d2g-proof): first-view integrated photos + structured I/O rail, direct-manipulation dive-in, zero dev artifacts
- [`8853a2c`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/8853a2c8b6eb22b8e41ad9be7bb7bcf04e9c0d12) perf(d2g-proof): align preload query version with fetch cache for single avatar.bin download
- [`7afffd9`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/7afffd98532f97403f3f23d43ae747a921e96c53) fix(d2g-proof): fix narrow header wrap, hide clipped subbar note, rewrite static record links
- [`5f4278d`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/5f4278d5c92dbafec14fbb3f1d97ac37fcf9f42a) feat(d2g-proof): add input ref photos, structured I/O drawer, JSON records, zero-reload SPA switch & prefetch
- [`fe8e00e`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/fe8e00e35c2b12e76ad796785589fa54afbcc9a9) Fix 2D overlay right-stage opaque background covering Blue A layer (docs/d2g-proof)
- [`7b145c0`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/7b145c0c39fbd0a4ad25bfa8a1c92d9f85f8fe05) Fix 2D overlay transparency/missing SVGs and narrow-panel preset & context labels (docs/d2g-proof)
- [`a75b160`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/a75b160f4df9b01aa42e32042c0f0b47838864e7) Publish Design2Garment clean-context 3D online compare & 2D snapshot portal (docs/d2g-proof)

## 2026-12-24（周四 · 8 次提交）

基线范围：[提交对比 `80aee0e...96ddd34`](https://github.com/liush2yuxjtu/atelier-lite-viewer/compare/80aee0eb37...96ddd34cb3)。

### UX · 用户体验

- 正式发布独立仓库版 `lite-viewer`，融合 CLO3D、Style3D 与 2D 曲线走线编辑，并上线 GitHub Pages 可玩丝光礼服演示、自动播放动图与五语种（中/英/日/韩/法）图文主页。
- 升级多模型同步对比工作室，并修复离线单文件网页中 2D 曲线轮廓退化为矩形框和走线编辑模块被拦截的问题。

### DX · 开发者体验

- 推出零第三方 Python 依赖的独立包与 TypeScript SDK（`BaseLiteViewer` / `BaseLiteViewerStage` + 15 个可插拔插件），离线烘焙器自动内联 2D 纸样编辑能力并补齐隔离环境 `$verify` 校验。

### AX · Agent 体验（Agent as Developer / Agent as User）

- **Agent as User**：新增 `ax-red-zone-report` 插件输出结构化 `$red-zone-off` 红区诊断，配套独立 `skills/atelier-lite-viewer/SKILL.md` 与 README 折叠上下文包便于外部 Agent 开箱调用。
- **Agent as Developer**：开发者与 Agent 可直接复用父类预设（`base` / `atelier-gate` / `full`）与 `.agents/skills/verify/SKILL.md` 快速扩展和回归插件。

### 提交清单

- [`96ddd34`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/96ddd34cb3f4fae67b50e55fb072017c80309f01) docs(readme): dual-audience visual-first README with folded Agent Context Pack and 5 languages (EN/ZH/JA/KO/FR)
- [`0a2a6c4`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/0a2a6c4c5f24e405d44532a105d6e63ebfbcb056) docs(readme): 100x visual, GEO/SEO & developer-experience README overhaul with synced Compare Studio showcase
- [`72588f1`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/72588f167c7fd8d46d8dd6d2e0cf508356c311c1) feat(compare): overhaul synchronized multi-mannequin compare studio (100x upgrade)
- [`f527e7c`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/f527e7cf9e0929498e52ef85e2814b86391bf705) feat(media): add ZoomCut Screen-Studio MP4, autoplay README GIF, 4 live snapshots, and true curved DXF outer_rings
- [`d3d9894`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/d3d98947063ca1d55ab84dfa6cfacb3016c85c4e) fix(dxf-editor): pass mount/popoverHost and exact Pattern2DEngine schema in offline bridge
- [`39a88d2`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/39a88d280edc90ef2ecfbdd47d808d00dfab482e) fix(bake): inline Pattern2DEngine DXF editor as offline blob module for file:// and GitHub Pages
- [`15aaede`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/15aaede09fdffc6b5eabe98ea7218fd0e80d53c0) feat: add playable GitHub Pages standalone HTML demo, viral GEO/SEO README, and Agent Skill
- [`23ef2be`](https://github.com/liush2yuxjtu/atelier-lite-viewer/commit/23ef2be61e0a29181fc3a0fe49e1f2271bb0886e) feat: initial standalone distributable Atelier Lite Viewer (Base + Plugins, v2026.12.24.1048)

## 验收

- 本文件覆盖 2026-12-24 至 2026-12-30 全部 3 个有提交的工作日（共 23 条去重非合并提交；拆分前上游演进见 [`tools/LITE_VIEWER_CHANGELOG.md`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/blob/main/tools/LITE_VIEWER_CHANGELOG.md)）。
- 每个工作日的起止范围均已对照 GitHub Activity API `refs/heads/main` 与本地真实 `git diff` 核验。
- GitHub Pages 线上站点与外部服务实时状态未在本轮日志发布中复测（未验证）。
