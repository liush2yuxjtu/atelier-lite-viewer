<div align="center">

<p>
  <a href="../../README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <strong>한국어</strong> ·
  <a href="README.fr.md">Français</a>
</p>

# Atelier Lite Viewer

### 768 KB · 무의존성 3D 의상, 핏 맵 & 2D DXF 패턴 뷰어

설치 없이 브라우저에서 **CLO 3D** 및 **Style3D** 의상을 즉시 검토하세요 — **10종 핏/물리 맵**, **카메라 완전 동기화 비교**, **곡선 2D DXF 심-워크 편집**, **10가지 포즈 동적 피팅**, **단일 파일 오프라인 HTML 베이킹**, **AI `$red-zone-off` 자동 진단 리포트**를 하나로 통합했습니다.

<p>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/"><img src="https://img.shields.io/badge/LIVE_DEMO-브라우저에서_실행-111318?style=for-the-badge&logo=webgl&logoColor=white" alt="라이브 데모" /></a>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4"><img src="https://img.shields.io/badge/VIDEO-1440×900_MP4-1A56DB?style=for-the-badge&logo=youtube&logoColor=white" alt="데모 영상" /></a>
  <a href="https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/tag/v2026.12.24.1048"><img src="https://img.shields.io/badge/WHEEL-768_KB_·_0_Deps-10B981?style=for-the-badge&logo=python&logoColor=white" alt="768 KB 휠" /></a>
  <a href="../../skills/atelier-lite-viewer/SKILL.md"><img src="https://img.shields.io/badge/AGENT-SKILL.md-7C3AED?style=for-the-badge" alt="Agent Skill" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-F59E0B?style=for-the-badge" alt="MIT 라이선스" /></a>
</p>

```bash
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git && lite-viewer ./rev1 ./rev2
```

<a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/">
  <img src="../media/atelier-lite-viewer-preview.gif" alt="Atelier Lite Viewer 데모 프리뷰" width="100%" />
</a>

| `768 KB` 휠 | `0` Python 의존성 | `10` 물리 맵 | `5` 비교 모드 | `15` 플러그인 | `0.000` 동기 오차 |
| :---: | :---: | :---: | :---: | :---: | :---: |

</div>

---

## 픽셀 동기화 듀얼 마네킹 비교 스튜디오 (`/compare`)

| 동기화 3D 핏 맵 + 실시간 Δ 스코어카드 | 픽셀 정렬 스플릿 커튼 (`A ◄► B`) |
| :---: | :---: |
| ![동기화 3D 핏 맵 비교](../media/05-compare-side-fit.png) | ![스플릿 커튼 3D 비교](../media/06-compare-split-curtain.png) |

<p align="center">
  <strong>1:1 실제 치수 2D 패턴 오버레이 비교 (코발트 A vs 크림슨 B · 동기 줌/팬)</strong><br />
  <img src="../media/07-compare-2d-overlay.png" alt="2D 패턴 오버레이 비교" width="100%" />
</p>

- **양방향 카메라 락 (`L`)** — 어느 마네킹을 회전/확대해도 무게중심 기준 `0.000` 오차로 즉시 동기화됩니다.
- **5가지 비교 모드** — 나란히 보기 · 스플릿 커튼 · 스페이스바 블링크(Blink) · 2D 병렬 · 2D 청/적 오버레이.
- **연동 3D 프로브 & 실시간 Δ** — 원단 위 마우스 오버로 두 버전의 레드존, 응력(Stress), 변형률(Strain) 차이를 동시 확인.
- **원클릭 비교 PNG 저장 (`E`)** — 현재 3D 비교 장면을 라벨이 포함된 고해상도 PNG로 내보냅니다.

---

## 올인원 스튜디오: 3D PBR · 10 핏 맵 · 10 포즈 · 2D DXF 편집

| 1. 3D 실크 PBR 스테이지 | 2. CLO 3D 10종 핏/물리 맵 |
| :---: | :---: |
| ![3D 실크 드레스 스테이지](../media/01-hero-3d-silk.png) | ![CLO3D 핏 맵 진단](../media/02-fit-map-diagnostics.png) |
| **3. 실시간 10 포즈 동적 피팅** | **4. 곡선 2D DXF 심-워크 & 1 cm 시접 편집** |
| ![10 포즈 피팅](../media/03-10posture-motion.png) | ![곡선 2D DXF 에디터](../media/04-dxf-seam-walk-editor.png) |

---

## 제품 비교

| 기능 | **Atelier Lite Viewer** | **CLO 3D / CLO-SET** | **Style3D** | **VStitcher** | **일반 3D 뷰어** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **설치 크기** | **768 KB · 무의존성** | 4–12 GB / SaaS | 5–10 GB / SaaS | 4–8 GB / SaaS | 웹 전용 |
| **단일 오프라인 HTML (`file://`)** | **지원 (3D + 10 맵 + 2D DXF)** | 미지원 | 미지원 | 미지원 | 메쉬 전용 |
| **CLO 3D + Style3D 통합** | **지원** | CLO 전용 | Style3D 전용 | Browzwear 전용 | `.glb`/`.obj` |
| **카메라 동기 비교 (커튼/블링크/2D)** | **지원 (`0.000` 오차)** | 수동 | 수동 | 제한적 | 미지원 |
| **AI 에이전트 `$red-zone-off` JSON** | **기본 탑재 (`SKILL.md`)** | 미지원 | 미지원 | 미지원 | 미지원 |
| **라이선스 & 보안** | **MIT · 100% 로컬 실행** | 상용/클라우드 | 상용/클라우드 | 엔터프라이즈 | 부분 유료 |

---

<details>
<summary><strong>🤖 AI 에이전트 컨텍스트 팩 · CLI & API 명세 (클릭하여 펼치기)</strong></summary>

- **프리셋**: `base` (0 플러그인) · `atelier-gate` (5 플러그인) · `full` (기본값 · 13 플러그인)
- **핵심 명령어**:
  - `lite-viewer ./rev1 ./rev2` (`/` 및 `/compare` 동시 실행)
  - `lite-viewer --garment ./clo_dir --ax-report` (CLO 3D 6단계 `$red-zone-off` JSON 리포트 출력)
  - `python3 -m lite_viewer.engines.bake_standalone_html --garment ./clo_dir --profile lite --out ./demo.html`
- **Agent Skill**: [`skills/atelier-lite-viewer/SKILL.md`](../../skills/atelier-lite-viewer/SKILL.md)
- **전체 영문 API 스키마, 15개 플러그인 목록, Python/TypeScript SDK 상속 예제**: [`README.md`](../../README.md)

</details>

---

<div align="center">
  <sub><a href="../../CHANGELOG.md">CHANGELOG.md</a> · <a href="../../LICENSE">MIT License</a></sub>
</div>
