"""Allow `python3 -m lite_viewer` execution."""

from lite_viewer.server import main

if __name__ == "__main__":
    raise SystemExit(main())
