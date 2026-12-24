# Lite Viewer Changelog

本文件记录 `liush2yuxjtu/boat-cloandstyle3d` 主分支 `origin/main` 中 Lite Viewer 套件的精简版本日志。
适用范围涵盖 `tools/clo3d-dataset-viewer/`、`tools/garment-lite-viewer/`、`tools/style3d-lite-viewer/` 与 `tools/shared/`。
版本号采用北京时间（`Asia/Shanghai`，`+08:00`）的 GitHub Activity API 入 `main` 时间戳，格式为 `vYYYY.MM.DD.HHMM`。
排除项包括已回滚提交（`c3f4fe9` / `9f274b8`）、合并重放提交（`30d3166`）与未合入本地草稿。

当前版本：`v2026.12.24.1048`

## v2026.12.24.1048

- **UX / DX**：推出单一统一入口 `tools/lite-viewer/server.py`（`BaseLiteViewer` 父类 + `LiteViewerPlugin` 插件架构），融合 CLO3D、Unified 与 Style3D 三个查看器。开发者可通过 `--preset base|atelier-gate|full`、`--plugins`、`--enable-plugin` 与 `--disable-plugin` 按需启停 15 个插件，独立版默认全量启用。
- **UX**：将本周 `Pattern2DEngine`（走线、虚影对位、放量编辑、缝份显示、标尺、只追加批注与撤销重做）融合进 2D DXF 面板并新增「走线编辑」切换。
- **UX**：10 姿势试衣录屏升级为批量打包上传（`/api/video/frames_batch`）与 `fast`/`balanced`/`cinema` 速度档位，默认极速编码。
- **AX**：新增 `ax-red-zone-report` 插件。`make`、`bake` 与 `display` 均按 CLO3D 官方 6 阶段 `$red-zone-off` 流程输出结构化红区报错 JSON（`/api/ax-report`、CLI 与离线 HTML `window.__LITE_VIEWER_AX__`），并同步映射至 `atelier-gate` 部分插件版。
- 提交：[`a666413`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/a666413693ea8e8c00bdcc09b10a7b93bfa6f074)（关联 `atelier-gate` [`ef9833f`](https://github.com/liush2yuxjtu/atelier-gate/commit/ef9833f11d62f561d77196a43ab0a5847beef2f6)）

## v2026.12.22.1004

- **UX**：`studio3d.js` 与 `clo_bundle_parser.py` 直接按 CLO 原生 `fGlossiness` 反算粗糙度。页面同步补齐灰度染色贴图、`MeshPhysicalMaterial` 丝光质感与加载人台后的整身自动取景。
- **DX**：`tools/clo3d-dataset-viewer/.agents/skills/verify/SKILL.md` 新增粗糙度读回与无头离线渲染验收块。
- 提交：[`d497c60`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/d497c605e58e272af22b1b791b76d0c9e19ab3bd)

## v2026.12.21.1619

- **UX / AX**：`tools/garment-lite-viewer/` 内置 `clo_bundle_parser.py` 兜底副本。独立 Boat 交付包脱离整仓目录也能直接解析并预览 CLO3D 成衣。
- **DX**：`clo_worker.py` 同时探测整仓与同目录解析器。浅路径启动不再触发导入越界。
- 提交：[`627eefa`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/627eefa2052ca71b975d12da8a507f23fc8626b9)

## v2026.12.16.1534

- **UX / AX**：Lite Viewer 同步接入车胚实拍参考图（`chepei_references.py`）、`oracle_verdict.py` 裁决展示、2D CAD 草图生成（`cad_drafting.py` / `dxf_drafting.py`）与更新后的嵌套 `$verify` 校验。
- 提交：[`23e60d9`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/23e60d9bb5a7467be1d797279b9a192d723c0063)、[`f692ac4`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/f692ac426b5ac1595759bc2a645faea834b47dca)

## v2026.12.14.1844

- **UX**：`sewing_panel.js` 上线原生 `.zprj` 缝合配对面板。版师可一键导出可打印的离线车坯配对图与缝合 JSON。
- **DX / AX**：`garment_check.py`（`--check`）改为非阻断式客观测量诊断器，覆盖 2D 纸样规则、M40 尺码契约与 3D 力学褶皱指标。`bake_handoff_zip.py`（`--zip`）与 `bake_preflight.py` 补齐交接打包器、`--bake`/`--lite`/`--full` 档位与烘焙完整性门禁。
- 提交：[`f8a512b`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/f8a512b036226461f42ccfeaebc7295938286b99)、[`0a18adf`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/0a18adff4afecbd72ec0a33e59fc705859b01b3b)、[`fa36343`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/fa363432652156ceb22e12b83e190088840c8315)、[`93a3675`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/93a3675eea96fd278e07188cbaffd21767056c56)、[`e41ab8b`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/e41ab8bf01feb1188754a6dd144e48f6b38f7064)、[`bf28021`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/bf280213eae202cd26a147c80938fd6fd8cd9e95)、[`90ecbfa`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/90ecbfa2ec25e52bd732af7279cf7996bb108c54)、[`2c9af8e`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/2c9af8ea9abc036bec7e8f6aeaae23819eb56769)

## v2026.12.11.1842

- **UX**：`compare.html` 与 `compare.js` 上线双版并排纸样对比。左右双视口支持同步视角、共用力学色标、同比例 2D DXF 对比、窄屏适配、构建记录读回与同步 10 姿势预览。
- **AX**：Agent 接入 `tryon-comparison.json`、`clo-input.json` 与 FormFabric 实时 Boat 验证结果，方便跨版客观对照。
- 提交：[`06053ff`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/06053ff4b6aa8ee5fa0575badd829cad952a1a24)、[`96323f4`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/96323f4355f5ea5e13f5fb7ce955ea3b8b5a2281)、[`4077711`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/4077711d85b668d93623fa050404206df647b467)、[`8177f79`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/8177f799671c6a589ba0d5a9519028ce3046d3fa)、[`cc4b8ec`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/cc4b8ec8a215d0d9d66d1c83986f165c30a797df)、[`d5faf38`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/d5faf386ea3630703fabd84e23c278845d4c7087)

## v2026.12.11.1450

- **UX**：全系列 Lite Viewer 上线人台与成衣大致尺寸对照（`garment_dimensions.py`）。版师可在页面或离线 HTML 中一键通过 `et_cad_bridge.py` 在 Boat ET CAD 中打开 DXF。
- **UX**：新增多版次审版协作台（`/review`，`review_workbench.py`）、单款轻量离线审阅版（`bake_review_html.py`）、`bake` 一键完整离线导出、流式批量烘焙预估、局域网只读访问（`--lan-network`）与设计原图展示。
- **UX**：`garment-lite-viewer` 完成全屏视觉优先改版，所有高频操作改为一键直达并去除冗余下拉与技术术语。
- 提交：[`b3aa966`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/b3aa966b646e3d8749e4ae69b11b5fdbbaab1af1)、[`10654cc`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/10654cce52f7c42ae57862bb633a2603243b9549)、[`d3d67dd`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/d3d67dd7e88f119c7ac38d4e92bae23de1fcaf25)、[`dc432c0`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/dc432c057b8d4abb990b6cede248b68235eb2782)、[`4a23af6`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/4a23af661a5c2614f2b4d98e5276597a3bc2c6b0)、[`960ab22`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/960ab22d926635c5b442685ff5083e120dd398a0)、[`e313cfe`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/e313cfe7fdbe617904cc7a151bb7a06c38f23cbf)、[`4a98e68`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/4a98e68d67c8ef8c8e5a5a57df7e5dac16215d17)、[`66c3d5b`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/66c3d5b0eda6944ffb833132d03aaef688f76b78)、[`6f66337`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/6f66337c5dc5cb56e7eba6f25d6131d700cc1c6d)、[`7c99279`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/7c9927933519aeb2f85d0cbfcd4a94c8fffe9b1b)、[`fac56bb`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/fac56bb2df6d4d079f37abf1217e5cc5f3e59870)、[`64c830a`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/64c830a5b6c86146a1e36099265c0fb1a0f3294c)、[`0482274`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/048227413c12a371c4f54bebdd22bb7fba2fc3cc)

## v2026.12.10.1459

- **UX / DX**：查看器对齐 CLO3D 2026.1 原生 `GetStrainLimit`、4 图标尺与品类压力带。渲染管线补齐 PBR 与 `alphaMap` 支持，并修复举手腋下鼓包、自缝裂口与缺失 MTL 贴图保护。
- 提交：[`3a3656e`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/3a3656ed410dbad1a931fa2430ccdfe26bad6c93)、[`d1da59a`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/d1da59a80adcb64e61855715dfe40e45dd365c1f)、[`5bfb072`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/5bfb072eb043a2b4db2b74ae1e2140101c65270c)、[`92ba4de`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/92ba4dedb61f157da4855e9c5b3c20cd04bb028c)

## v2026.12.09.1537

- **UX**：新增统一成衣展台 `tools/garment-lite-viewer/`（同屏混合浏览 Style3D 与 CLO3D，并内嵌 `/fabric-lab/` 面料手感实验室）。
- **UX / AX**：上线 CLO3D 原生 `.zprj` 试身 / 压力 / 应力 / 应变 4 图、交互式 2D AAMA DXF 蓝图（`dxf_cad_viewer.js`）、离线 HTML 烘焙首版（`bake_standalone_html.py`），以及跨查看器共享的 10 姿势纯 `f(t)` 无闪烁录屏工作室与自动机位（`posture_video_studio.js` / `video_recorder_api.py`）。
- 提交：[`5de9a84`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/5de9a843f78308a7d5903c7af9f654d44674d8d6)、[`1a71ec6`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/1a71ec6d5d4eac5adfd1eca8a8df989380d7022c)、[`24b9229`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/24b92299783d1d8578c740a456b3582f12d28c97)、[`5711108`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/5711108d881855176e188429d6a42ca1aa8b2aee)

## v2026.12.08.1740

- **UX / DX**：CLO3D Lite Viewer 改版为中文视觉优先展台。页面支持单款 `--garment` 启动、主条直控（`2D⇄3D`、炸开、微风、灯光、配色、线框），并在 `studio3d.js` 启用按需渲染与切后台暂停 `rAF`。
- 提交：[`36791fd`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/36791fd70d22a1bd40892d7271d645c8b07284fa)、[`e32db0d`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/e32db0da8aa8505975074f5023452e0c1912082f)、[`e23155b`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/e23155b4d7eeaa30b1e74695bdbcda496d65b311)、[`8b16405`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/8b16405cced00559b980a5a025817dadc0276b58)、[`a4ac379`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/a4ac3797ae6d0a3f6d8e0a123dcc98c5ba1267c6)

## v2026.12.04.1908

- **UX / DX**：首次入库 `tools/style3d-lite-viewer/`（原生 `.sproj` 解析、实时 3D 渲染、力学贴图、2D/3D 展开与 GLB 导出）及 `tools/clo3d-dataset-viewer/` 初版。
- 提交：[`03c5318`](https://github.com/liush2yuxjtu/boat-cloandstyle3d/commit/03c531867eefd62417b0339a30853af38969e72c)

---

> 关联独立子仓：`liush2yuxjtu/atelier-gate` 内的浏览器端 3D WASM / CLO3D Mia 嵌入式 Lite Viewer 更新独立记录于该仓主分支（`v2026.12.23.1859`–`v2026.12.24.0927`）。
