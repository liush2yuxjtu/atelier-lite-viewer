<div align="center">

<p>
  <a href="../../README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <strong>Français</strong>
</p>

# Atelier Lite Viewer

### Visionneuse 3D Vêtement, Cartes de Fit & Patronage 2D DXF — 768 Ko, Zéro Dépendance

Inspectez vos prototypes **CLO 3D** et **Style3D** dans n'importe quel navigateur : **10 cartes physiques**, **comparaison synchronisée au pixel près**, **édition 2D DXF (marche de couture)**, **essayage 10 postures**, **HTML hors-ligne mono-fichier** et **rapports IA `$red-zone-off`**.

<p>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/"><img src="https://img.shields.io/badge/DÉMO_LIVE-Ouvrir_dans_le_Navigateur-111318?style=for-the-badge&logo=webgl&logoColor=white" alt="Démo Interactive" /></a>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4"><img src="https://img.shields.io/badge/VIDÉO-1440×900_MP4-1A56DB?style=for-the-badge&logo=youtube&logoColor=white" alt="Vidéo 1440x900 MP4" /></a>
  <a href="https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/tag/v2026.12.24.1048"><img src="https://img.shields.io/badge/WHEEL-768_Ko_·_0_Déps-10B981?style=for-the-badge&logo=python&logoColor=white" alt="Wheel 768 Ko" /></a>
  <a href="../../skills/atelier-lite-viewer/SKILL.md"><img src="https://img.shields.io/badge/AGENT-SKILL.md-7C3AED?style=for-the-badge" alt="Agent Skill" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/LICENCE-MIT-F59E0B?style=for-the-badge" alt="Licence MIT" /></a>
</p>

```bash
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git && lite-viewer ./rev1 ./rev2
```

<a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/">
  <img src="../media/atelier-lite-viewer-preview.gif" alt="Aperçu Atelier Lite Viewer" width="100%" />
</a>

| `768 Ko` Wheel | `0` Dép. Python | `10` Cartes Physiques | `5` Modes Comparaison | `15` Plugins | `0.000` Dérive Caméra |
| :---: | :---: | :---: | :---: | :---: | :---: |

</div>

---

## Studio de Comparaison Verrouillée au Pixel Près (`/compare`)

| Cartes de Fit 3D Synchronisées + Score Δ en Direct | Rideau Divisé Aligné au Pixel (`A ◄► B`) |
| :---: | :---: |
| ![Cartes de Fit 3D synchronisées et score delta](../media/05-compare-side-fit.png) | ![Comparaison 3D par rideau divisé](../media/06-compare-split-curtain.png) |

<p align="center">
  <strong>Superposition Patronage 2D à l'Échelle 1:1 (Bleu A vs Rouge B · Zoom & Pan Synchronisés)</strong><br />
  <img src="../media/07-compare-2d-overlay.png" alt="Superposition 2D DXF à l'échelle 1:1" width="100%" />
</p>

- **Verrouillage Caméra Bidirectionnel (`L`)** — Pivotez l'un des mannequins ; le second suit autour de son centre d'ancrage avec une dérive de `0.000`.
- **5 Modes en 1 Clic** — Côte à côte · Rideau divisé · Bascule instantanée `Espace` (Blink) · 2D synchronisé · Superposition 2D Bleu/Rouge.
- **Sonde 3D Liée & Δ en Direct** — Survolez une couture pour lire simultanément les tensions, déformations et zones rouges des deux versions.
- **Export PNG en 1 Clic (`E`)** — Exportez une planche comparative haute définition prête pour l'atelier ou l'usine.

---

## Un Seul Studio : 3D PBR · 10 Cartes Fit · 10 Postures · Patronage 2D DXF

| 1. Scène 3D Soie PBR & Référence | 2. 10 Cartes de Fit & Tension CLO 3D |
| :---: | :---: |
| ![Scène 3D robe en soie](../media/01-hero-3d-silk.png) | ![Diagnostic carte de fit CLO3D](../media/02-fit-map-diagnostics.png) |
| **3. Essayage Cinématique 10 Postures** | **4. Éditeur 2D DXF Courbes & Valeur de Couture 1 cm** |
| ![Essayage 10 postures](../media/03-10posture-motion.png) | ![Éditeur 2D DXF Pattern2DEngine](../media/04-dxf-seam-walk-editor.png) |

---

## Comparatif

| Fonctionnalité | **Atelier Lite Viewer** | **CLO 3D / CLO-SET** | **Style3D** | **VStitcher** | **Visionneuses 3D Génériques** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Empreinte** | **768 Ko · 0 déps** | 4–12 Go / SaaS | 5–10 Go / SaaS | 4–8 Go / SaaS | Web seul |
| **HTML Hors-Ligne Mono-Fichier (`file://`)** | **Oui (3D + 10 Cartes + 2D DXF)** | Non | Non | Non | Maillage seul |
| **Multi-Moteur (CLO 3D + Style3D)** | **Oui (Unifié)** | CLO seul | Style3D seul | Browzwear seul | `.glb`/`.obj` |
| **Comparaison Verrouillée (Rideau / 2D Diff)** | **Oui (`0.000` dérive)** | Manuel | Manuel | Limité | Non |
| **Rapport IA `$red-zone-off` JSON + `SKILL.md`** | **Oui (Intégré)** | Non | Non | Non | Non |
| **Licence & Confidentialité** | **MIT · 100 % Local** | Payant / Cloud | Payant / Cloud | Entreprise | Freemium |

---

<details>
<summary><strong>🤖 Pack de Contexte Agent IA — Architecture, CLI, API & 15 Plugins (Cliquer pour déplier)</strong></summary>

- **Préréglages**: `base` (0 plugin) · `atelier-gate` (5 plugins) · `full` (défaut · 13 plugins)
- **Commandes clés**:
  - `lite-viewer ./rev1 ./rev2` (lance `/` et `/compare`)
  - `lite-viewer --garment ./clo_dir --ax-report` (rapport JSON `$red-zone-off` 6 étapes)
  - `python3 -m lite_viewer.engines.bake_standalone_html --garment ./clo_dir --profile lite --out ./demo.html`
- **Agent Skill**: [`skills/atelier-lite-viewer/SKILL.md`](../../skills/atelier-lite-viewer/SKILL.md)
- **Spécification complète (schéma JSON, 15 plugins, héritage SDK Python & TypeScript)**: [`README.md`](../../README.md)

</details>

---

<div align="center">
  <sub><a href="../../CHANGELOG.md">CHANGELOG.md</a> · <a href="../../LICENSE">Licence MIT</a></sub>
</div>
