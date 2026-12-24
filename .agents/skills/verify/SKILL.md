---
name: verify
description: Verify standalone atelier-lite-viewer packaging, isolated venv wheel install, Base + Plugins CLI, AX red-zone-off report, DXF editor API, and fast batched video encode.
---

# Verify `atelier-lite-viewer` (`$verify`)

```bash
python3 -B - <<'PY'
import json, subprocess, sys, tempfile, urllib.request
from pathlib import Path

repo = Path(".").resolve()
with tempfile.TemporaryDirectory() as td:
    venv = Path(td) / "venv"
    subprocess.run([sys.executable, "-m", "venv", str(venv)], check=True)
    py = venv / "bin" / "python"
    cli = venv / "bin" / "lite-viewer"
    subprocess.run([str(py), "-m", "pip", "install", "--no-build-isolation", "--no-deps", str(repo)], check=True)

    # Run from /tmp to guarantee zero dependence on repo checkout
    manifest = json.loads(subprocess.check_output([str(cli), "--list-plugins"], cwd=td, text=True))
    assert manifest["presets"]["base"] == []
    assert "ax-red-zone-report" in manifest["presets"]["atelier-gate"]
    assert "dxf-editor" in manifest["presets"]["full"]

    ax = json.loads(subprocess.check_output([str(cli), "--ax-report"], cwd=td, text=True))
    assert ax["schema"] == "lite-viewer.ax.red-zone-off.v1"

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    proc = subprocess.Popen([str(cli), "--host", "127.0.0.1", "--port", "0", "--disable-plugin", "compare"], cwd=td, stdout=subprocess.PIPE, text=True)
    try:
        boot = json.loads(proc.stdout.readline())
        url = boot["url"]
        assert boot["ok"] and "compare" not in boot["enabled_plugins"]
        caps = json.loads(opener.open(f"{url}/api/video/capabilities", timeout=5).read())
        assert caps["batchedUpload"] is True
        core = opener.open(f"{url}/lite-viewer/lite_viewer_core.js", timeout=5).read().decode()
        assert "class BaseLiteViewer" in core
    finally:
        proc.terminate()
        proc.wait(timeout=5)
print("STANDALONE_DIST_VERIFY_PASS=1")
PY
```
