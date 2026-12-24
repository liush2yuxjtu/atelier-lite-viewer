<div align="center">

<p>
  <a href="../../README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <strong>日本語</strong> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.fr.md">Français</a>
</p>

# Atelier Lite Viewer

### 768 KB・依存関係ゼロの 3D アパレル／フィットマップ／2D DXF ビューア

**CLO 3D** と **Style3D** の衣装データをブラウザで即座に確認 — **10 種フィット・物理マップ**、**カメラ同期比較**、**2D DXF 縫い合わせ検証**、**10 ポーズ試着**、**単一ファイルオフライン HTML**、**AI エージェント向け `$red-zone-off` 自動診断**を搭載。

<p>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/"><img src="https://img.shields.io/badge/LIVE_DEMO-ブラウザで試す-111318?style=for-the-badge&logo=webgl&logoColor=white" alt="ライブデモ" /></a>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4"><img src="https://img.shields.io/badge/VIDEO-1440×900_MP4-1A56DB?style=for-the-badge&logo=youtube&logoColor=white" alt="デモ動画" /></a>
  <a href="https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/tag/v2026.12.24.1048"><img src="https://img.shields.io/badge/WHEEL-768_KB_·_0_Deps-10B981?style=for-the-badge&logo=python&logoColor=white" alt="768 KB Wheel" /></a>
  <a href="../../skills/atelier-lite-viewer/SKILL.md"><img src="https://img.shields.io/badge/AGENT-SKILL.md-7C3AED?style=for-the-badge" alt="Agent Skill" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-F59E0B?style=for-the-badge" alt="MIT License" /></a>
</p>

```bash
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git && lite-viewer ./rev1 ./rev2
```

<a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/">
  <img src="../media/atelier-lite-viewer-preview.gif" alt="Atelier Lite Viewer デモプレビュー" width="100%" />
</a>

| `768 KB` パッケージ | `0` Python 依存 | `10` 物理マップ | `5` 比較モード | `15` プラグイン | `0.000` 同期誤差 |
| :---: | :---: | :---: | :---: | :---: | :---: |

</div>

---

## カメラ完全同期・マルチマネキン比較（`/compare`）

| 同期 3D フィットマップ + リアルタイム Δ スコア | ピクセル一致スプリットカーテン（`A ◄► B`） |
| :---: | :---: |
| ![同期3Dフィットマップ比較](../media/05-compare-side-fit.png) | ![スプリットカーテン3D比較](../media/06-compare-split-curtain.png) |

<p align="center">
  <strong>1:1 実寸 2D パターン重ね合わせ差分（青 A vs 赤 B・同期ズーム＆パン）</strong><br />
  <img src="../media/07-compare-2d-overlay.png" alt="2D パターン重ね合わせ差分" width="100%" />
</p>

- **双方向カメラロック（`L`）** — どちらのマネキンを回転・拡大しても重心基準で `0.000` 誤差同期。
- **5 つの比較ビュー** — 並列表示 · スプリットカーテン · スペースキー瞬時切替（Blink） · 2D 並列 · 2D 青赤重ね合わせ。
- **連動 3D プローブ＆定量 Δ** — 生地上ホバーで両版の応力・ひずみ・レッドゾーン比率を同時表示。
- **ワンクリック PNG 書き出し（`E`）** — 並列またはカーテン比較画面をラベル付き高解像度 PNG で保存。

---

## オールインワン 3D・物理マップ・10 ポーズ・2D CAD

| 1. 3D シルク PBR ステージ | 2. CLO 3D 10 種フィット・物理マップ |
| :---: | :---: |
| ![3D シルクドレスステージ](../media/01-hero-3d-silk.png) | ![CLO3D フィットマップ診断](../media/02-fit-map-diagnostics.png) |
| **3. リアルタイム 10 ポーズ動的試着** | **4. 曲線 2D DXF 縫い合わせ＆1 cm 縫い代編集** |
| ![10 ポーズ試着](../media/03-10posture-motion.png) | ![曲線 2D DXF エディタ](../media/04-dxf-seam-walk-editor.png) |

---

## 製品比較

| 機能 | **Atelier Lite Viewer** | **CLO 3D / CLO-SET** | **Style3D** | **VStitcher** | **汎用 3D ビューア** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **導入サイズ** | **768 KB・依存ゼロ** | 4–12 GB / SaaS | 5–10 GB / SaaS | 4–8 GB / SaaS | Web のみ |
| **オフライン単一 HTML（`file://`）** | **対応（3D+10 マップ+2D DXF）** | 非対応 | 非対応 | 非対応 | メッシュのみ |
| **CLO 3D + Style3D 統合対応** | **対応** | CLO のみ | Style3D のみ | Browzwear のみ | `.glb`/`.obj` |
| **カメラ同期比較（カーテン／2D 差分）** | **対応（誤差 `0.000`）** | 手動 | 手動 | 限定的 | 非対応 |
| **AI エージェント `$red-zone-off` JSON** | **標準搭載（`SKILL.md` 付）** | 非対応 | 非対応 | 非対応 | 非対応 |
| **ライセンス＆プライバシー** | **MIT・完全ローカル実行** | 商用／クラウド | 商用／クラウド | エンタープライズ | フリーミアム |

---

<details>
<summary><strong>🤖 AI エージェント向けコンテキストパック・CLI／API 仕様（クリックして展開）</strong></summary>

- **プリセット**: `base`（0 プラグイン） · `atelier-gate`（5 プラグイン） · `full`（デフォルト・13 プラグイン）
- **主要コマンド**:
  - `lite-viewer ./rev1 ./rev2`（`/` および `/compare` を同時起動）
  - `lite-viewer --garment ./clo_dir --ax-report`（CLO 3D 公式 6 段階 `$red-zone-off` JSON 出力）
  - `python3 -m lite_viewer.engines.bake_standalone_html --garment ./clo_dir --profile lite --out ./demo.html`
- **Agent Skill**: [`skills/atelier-lite-viewer/SKILL.md`](../../skills/atelier-lite-viewer/SKILL.md)
- **完全な英語スキーマ・15 プラグイン一覧・Python/TypeScript SDK 継承例**: [`README.md`](../../README.md)

</details>

---

<div align="center">
  <sub><a href="../../CHANGELOG.md">CHANGELOG.md</a> · <a href="../../LICENSE">MIT License</a></sub>
</div>
