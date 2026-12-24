<div align="center">

<p>
  <a href="../../README.md">English</a> ·
  <strong>简体中文</strong> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.fr.md">Français</a>
</p>

# Atelier Lite Viewer

### 768 KB、零第三方依赖的 3D 成衣、试身图与 2D DXF 查看器

在任意浏览器中极速审阅 **CLO 3D** 与 **Style3D** 成衣 — 集 **10 通道试身与力学图**、**像素级双人台同步对比**、**曲线 2D DXF 走线编辑**、**10 姿势动态试衣**、**离线单文件 HTML 烘焙** 与 **AI `$red-zone-off` 红区诊断报告** 于一体。

<p>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/"><img src="https://img.shields.io/badge/在线试玩-浏览器直开-111318?style=for-the-badge&logo=webgl&logoColor=white" alt="在线试玩" /></a>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4"><img src="https://img.shields.io/badge/高清视频-1440×900_MP4-1A56DB?style=for-the-badge&logo=youtube&logoColor=white" alt="观看高清视频" /></a>
  <a href="https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/tag/v2026.12.24.1048"><img src="https://img.shields.io/badge/Python_包-768_KB_·_零依赖-10B981?style=for-the-badge&logo=python&logoColor=white" alt="768 KB 零依赖安装包" /></a>
  <a href="../../skills/atelier-lite-viewer/SKILL.md"><img src="https://img.shields.io/badge/Agent_技能-SKILL.md-7C3AED?style=for-the-badge" alt="Agent 技能" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/协议-MIT-F59E0B?style=for-the-badge" alt="MIT 协议" /></a>
</p>

```bash
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git && lite-viewer ./rev1 ./rev2
```

<a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/">
  <img src="../media/atelier-lite-viewer-preview.gif" alt="Atelier Lite Viewer — 3D 丝光礼服、试身图、10 姿势动态试衣与曲线 2D 纸样编辑" width="100%" />
</a>

| `768 KB` 安装包 | `0` 第三方依赖 | `10` 物理图层 | `5` 同步对比视图 | `15` 可插拔插件 | `0.000` 机位漂移 |
| :---: | :---: | :---: | :---: | :---: | :---: |

</div>

---

## 像素级双人台同步对比工作台（`/compare`）

| 同步 3D 试身图 + 实时量化差值条 | 像素对齐卷帘对比（`A ◄► B`） |
| :---: | :---: |
| ![同步双人台试身图与量化差值条](../media/05-compare-side-fit.png) | ![像素对齐卷帘对比](../media/06-compare-split-curtain.png) |

<p align="center">
  <strong>1:1 物理比例 2D 纸样叠图对比（A 蓝 vs B 红 · 同步缩放与拖拽）</strong><br />
  <img src="../media/07-compare-2d-overlay.png" alt="1:1 物理比例 2D 纸样蓝红叠图对比" width="100%" />
</p>

- **双向重心锁定机位（`L`）** — 拖动任意人台，另一侧零延迟同角度同步跟随，初始与重锁同步误差 `0.000`。
- **5 种对比模式一键切换** — 并排双窗 · 卷帘擦除 · 空格闪切 · 2D 同步缩放 · 2D 蓝红叠图对比。
- **双屏联动探针与量化差值** — 悬停任意部位同时测算两版试身/应力/应变，顶部实时给出红区与应力 `Δ`。
- **一键导出高清对比图（`E`）** — 直接将当前并排或卷帘 WebGL 画面合成为带版本标注的 PNG。

---

## 一站式全能视觉：3D 丝光 · 10 物理图 · 10 姿势 · 2D 走线编辑

| 1. 3D 真丝 PBR 主舞台与参考图 | 2. CLO 3D 10 通道试身与力学图 |
| :---: | :---: |
| ![3D 真丝礼服主舞台](../media/01-hero-3d-silk.png) | ![CLO3D 试身图诊断](../media/02-fit-map-diagnostics.png) |
| **3. 实时 10 姿势动态试衣** | **4. 曲线 2D DXF 走线编辑与 1 cm 缝份** |
| ![10 姿势动态试衣](../media/03-10posture-motion.png) | ![曲线 2D DXF 走线编辑器](../media/04-dxf-seam-walk-editor.png) |

---

## 产品横向对比

| 能力维度 | **Atelier Lite Viewer** | **CLO 3D / CLO-SET** | **Style3D** | **VStitcher** | **通用 3D 查看器** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **体积与依赖** | **768 KB · 零依赖** | 4–12 GB / 云端订阅 | 5–10 GB / 云端订阅 | 4–8 GB / 企业版 | 仅网页 |
| **离线单文件 HTML（`file://`）** | **支持（3D + 10 图 + 2D 纸样）** | 不支持 | 不支持 | 不支持 | 仅静态网格 |
| **多引擎融合（CLO 3D + Style3D）** | **支持（唯一统一入口）** | 仅 CLO | 仅 Style3D | 仅 Browzwear | 仅 `.glb`/`.obj` |
| **锁定机位对比（卷帘 / 闪切 / 2D 叠图）** | **支持（`0.000` 漂移）** | 手动 | 手动 | 受限 | 不支持 |
| **10 试身物理图 + 2D 走线编辑** | **支持（浏览器原生）** | 仅桌面软件 | 仅桌面软件 | 仅桌面软件 | 不支持 |
| **AI Agent `$red-zone-off` JSON + `SKILL.md`** | **支持（开箱即用）** | 不支持 | 不支持 | 不支持 | 不支持 |
| **协议与隐私** | **MIT 开源 · 100% 本地** | 商业付费 / 上传云端 | 商业付费 / 上传云端 | 商业企业版 | 免费增值 |

---

## 30 秒极速上手

```bash
# 1. 安装最新版（含同步对比工作台）
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git

# 2. 同时载入两版样衣并打开 / 与 /compare
lite-viewer ./garment_v1 ./garment_v2

# 3. 烘焙离线可玩单文件 HTML（微信 / Slack / GitHub Pages 直接打开）
python3 -m lite_viewer.engines.bake_standalone_html --garment ./garment_v1 --profile lite --out ./demo.html
```

---

## 折叠扩展资料与 Agent 规范包

<details>
<summary><strong>🤖 Agent 完整上下文包 — 架构、CLI、HTTP 接口、<code>$red-zone-off</code> 协议与 15 插件清单（点击展开）</strong></summary>

### 1. 预设与插件体系（Base + 15 Plugins）

| 预设 | 适用场景 | 启用插件 |
| :--- | :--- | :--- |
| `base` / `minimal` | 纯 3D 网格与相机基座 | `[]` |
| `atelier-gate` | 嵌入式 Web 工作台轻量集成 | `wasm-cloth-stage`, `mia-garment-stage`, `trackpad-mobile-gestures`, `dimensions`, `ax-red-zone-report` |
| `full` *(默认)* | 完整独立版审版、对比、纸样编辑与录屏 | `fit-maps`, `ax-red-zone-report`, `dxf-editor`, `posture-video`, `dimensions`, `sewing-pairs`, `compare`, `review-workbench`, `offline-bake`, `fabric-lab`, `et-cad`, `style3d-engine`, `trackpad-mobile-gestures` |

### 2. 一键安装 Agent 技能（`SKILL.md`）

```bash
mkdir -p .agents/skills/atelier-lite-viewer
curl -fsSL https://raw.githubusercontent.com/liush2yuxjtu/atelier-lite-viewer/main/skills/atelier-lite-viewer/SKILL.md \
  -o .agents/skills/atelier-lite-viewer/SKILL.md
```

### 3. 核心 CLI 与 HTTP 接口

```bash
lite-viewer --list-plugins
lite-viewer --garment ./clo_dir --sproj ./style3d.sproj
lite-viewer --preset atelier-gate --garment ./clo_dir
lite-viewer --plugins fit-maps,compare,dxf-editor ./v1 ./v2
lite-viewer --garment ./clo_dir --ax-report --out ./ax.json
```

- `GET /` · `GET /compare?left=<id>&right=<id>&layout=side|curtain|blink|pattern|pattern-overlay`
- `GET /api/health` · `GET /api/state` · `GET /api/garments` · `GET /api/plugins`
- `GET /api/garment.bin?id=<id>` · `GET /api/avatar.bin?id=<id>` · `GET /api/dxf/svg?id=<id>` · `GET /api/dxf/json?id=<id>`
- `GET /api/ax-report?phase=make|bake|display`（输出 `lite-viewer.ax.red-zone-off.v1` 结构化报错与 CLO 修复指令）
- 浏览器自动化句柄：`window.__LITE_VIEWER_AX__` · `window.__COMPARE_STUDIO__` · `window.__POSTURE_STUDIO__`
- 对比快捷键：`1`–`5` 同步机位 · `L` 锁机位 · `Space` 闪切 · `X` 换边 · `R` 复位 · `E` 导出图 · `M/F/C/T/S/G/K` 切换图层 · `A/O/W` 人台/缝线/线框

完整英文机读 Schema 与 Python/TypeScript 父类继承代码见主文档 [`README.md`](../../README.md)。

</details>

<details>
<summary><strong>🎬 6 帧 ZoomCut 演示故事板与完整 1440×900 MP4</strong></summary>

<br />

![6 帧 ZoomCut 故事板](../media/atelier-lite-viewer-demo-filmstrip.png)

- **高清 30fps 防闪烁 MP4**：[下载 / 在线播放 `atelier-lite-viewer-demo.mp4`](https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4)
- **GitHub Pages 在线试玩**：[https://liush2yuxjtu.github.io/atelier-lite-viewer/](https://liush2yuxjtu.github.io/atelier-lite-viewer/)

</details>

---

<div align="center">
  <sub>版本号采用北京时间（<code>Asia/Shanghai</code>）入主分支时间戳 — <a href="../../CHANGELOG.md">CHANGELOG.md</a> · <a href="../../LICENSE">MIT 协议</a></sub>
</div>
