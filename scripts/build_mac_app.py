"""Build a stylized macOS .app bundle ('mlx-video Studio.app') on the Desktop."""

from __future__ import annotations

import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

PROJECT_DIR = Path(__file__).resolve().parent.parent
APP_PATH = Path(os.environ.get("MLX_VIDEO_APP_PATH", str(Path.home() / "Desktop" / "mlx-video Studio.app")))
VENV_PYTHON = Path(os.environ.get("MLX_VIDEO_PYTHON", sys.executable))
ICON_PREVIEW_PATH = PROJECT_DIR / "icon-preview.png"


def _rounded_rect_mask(size: int, pad: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([pad, pad, size - pad, size - pad], radius=radius, fill=255)
    return mask


def render_icon_1024() -> Image.Image:
    """Render a crisp macOS dark-studio squircle icon with warm amber cinema prism."""
    S = 1024
    pad = 86
    radius = 210

    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # Subtle drop shadow
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([pad, pad + 18, S - pad, S - pad + 18], radius=radius, fill=(0, 0, 0, 125))
    shadow = shadow.filter(ImageFilter.GaussianBlur(28))
    canvas.alpha_composite(shadow)

    # Vertical obsidian gradient tile
    tile = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    td = ImageDraw.Draw(tile)
    for y in range(pad, S - pad):
        t = (y - pad) / (S - 2 * pad)
        r = int(24 * (1 - t) + 11 * t)
        g = int(27 * (1 - t) + 12 * t)
        b = int(33 * (1 - t) + 15 * t)
        td.line([(pad, y), (S - pad, y)], fill=(r, g, b, 255))

    # Soft amber ambient glow centered behind emblem
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = S // 2, S // 2 - 14
    gd.ellipse([cx - 250, cy - 250, cx + 250, cy + 250], fill=(245, 158, 11, 56))
    glow = glow.filter(ImageFilter.GaussianBlur(105))
    tile.alpha_composite(glow)

    # Clip tile to squircle
    mask = _rounded_rect_mask(S, pad, radius)
    clipped = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    clipped.paste(tile, (0, 0), mask)
    canvas.alpha_composite(clipped)

    # Crisp metallic outer rim + inner recessed frame
    rim = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rim)
    rd.rounded_rectangle([pad, pad, S - pad, S - pad], radius=radius, outline=(72, 80, 96, 175), width=6)
    rd.rounded_rectangle([pad + 34, pad + 34, S - pad - 34, S - pad - 34], radius=radius - 28, outline=(38, 42, 50, 220), width=3)
    canvas.alpha_composite(rim)

    # Subtle film-frame corner ticks inside the bezel
    ticks = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    tk = ImageDraw.Draw(ticks)
    m = 215
    L = 36
    tc = (92, 100, 115, 170)
    # top-left, top-right, bottom-left, bottom-right
    for x0, y0, dx, dy in [
        (m, m, L, L),
        (S - m, m, -L, L),
        (m, S - m, L, -L),
        (S - m, S - m, -L, -L),
    ]:
        tk.line([(x0, y0), (x0 + dx, y0)], fill=tc, width=5)
        tk.line([(x0, y0), (x0, y0 + dy)], fill=tc, width=5)
    canvas.alpha_composite(ticks)

    # Precision circular lens aperture ring
    ring = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    rg = ImageDraw.Draw(ring)
    R = 236
    rg.ellipse([cx - R, cy - R, cx + R, cy + R], outline=(52, 58, 70, 230), width=8)
    # Warm amber 270-degree precision arc
    rg.arc([cx - R, cy - R, cx + R, cy + R], start=-130, end=140, fill=(245, 158, 11, 245), width=10)
    canvas.alpha_composite(ring)

    # Iconic solid warm-amber cinema Play Prism (with crisp soft glow)
    prism_glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    pg = ImageDraw.Draw(prism_glow)
    tri = [
        (cx - 72, cy - 118),
        (cx + 126, cy),
        (cx - 72, cy + 118),
    ]
    pg.polygon(tri, fill=(245, 158, 11, 120))
    prism_glow = prism_glow.filter(ImageFilter.GaussianBlur(24))
    canvas.alpha_composite(prism_glow)

    prism = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    pd = ImageDraw.Draw(prism)
    pd.polygon(tri, fill=(245, 158, 11, 255))
    # Upper facet specular sheen for tactile studio-hardware depth
    facet = [
        (cx - 72, cy - 118),
        (cx + 126, cy),
        (cx - 12, cy - 16),
    ]
    pd.polygon(facet, fill=(252, 200, 74, 155))
    canvas.alpha_composite(prism)

    # Minimal 5-bar MLX audio-video waveform bars along the lower bezel
    wave = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wave)
    bar_heights = [16, 34, 48, 28, 56, 36, 20]
    bw = 10
    gap = 16
    total_w = len(bar_heights) * bw + (len(bar_heights) - 1) * gap
    sx = cx - total_w // 2
    by = S - pad - 88
    for idx, bh in enumerate(bar_heights):
        x = sx + idx * (bw + gap)
        color = (245, 158, 11, 230) if idx == 4 else (142, 149, 162, 175)
        wd.rounded_rectangle([x, by - bh // 2, x + bw, by + bh // 2], radius=5, fill=color)
    canvas.alpha_composite(wave)

    return canvas


def build_icns(base_img: Image.Image, out_icns: Path) -> None:
    iconset = out_icns.parent / "AppIcon.iconset"
    if iconset.exists():
        shutil.rmtree(iconset)
    iconset.mkdir(parents=True, exist_ok=True)

    specs = [
        (16, "icon_16x16.png"),
        (32, "icon_16x16@2x.png"),
        (32, "icon_32x32.png"),
        (64, "icon_32x32@2x.png"),
        (128, "icon_128x128.png"),
        (256, "icon_128x128@2x.png"),
        (256, "icon_256x256.png"),
        (512, "icon_256x256@2x.png"),
        (512, "icon_512x512.png"),
        (1024, "icon_512x512@2x.png"),
    ]
    for px, fname in specs:
        resized = base_img.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(iconset / fname, format="PNG")

    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(out_icns)], check=True)
    shutil.rmtree(iconset)


def build_app() -> None:
    if APP_PATH.exists():
        shutil.rmtree(APP_PATH)

    macos_dir = APP_PATH / "Contents" / "MacOS"
    res_dir = APP_PATH / "Contents" / "Resources"
    macos_dir.mkdir(parents=True, exist_ok=True)
    res_dir.mkdir(parents=True, exist_ok=True)

    # 1. Generate stylized .icns icon + preview
    img = render_icon_1024()
    img.save(ICON_PREVIEW_PATH, format="PNG")
    build_icns(img, res_dir / "AppIcon.icns")

    # 2. Info.plist
    info_plist = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>mlx-video Studio</string>
    <key>CFBundleExecutable</key>
    <string>mlx-video-studio</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleIdentifier</key>
    <string>io.github.blaizzy.mlx-video-studio</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>mlx-video Studio</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>0.1.0</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>LSMinimumSystemVersion</key>
    <string>13.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>
"""
    (APP_PATH / "Contents" / "Info.plist").write_text(info_plist, encoding="utf-8")

    # 3. Launcher executable — stays alive while the app window is open so macOS
    #    LaunchServices does not SIGTERM the child server/window process group.
    launcher = f"""#!/bin/zsh
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${{PATH:-}}"

PORT=8742
URL="http://127.0.0.1:${{PORT}}"
PROJECT_DIR="{PROJECT_DIR}"
PYTHON_BIN="{VENV_PYTHON}"
LOG_FILE="$HOME/Library/Logs/mlx-video-studio.log"
PROFILE_DIR="$HOME/Library/Application Support/mlx-video-studio-chrome"

mkdir -p "$HOME/Library/Logs" "$PROFILE_DIR"

SERVER_PID=""
cleanup() {{
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
}}
trap cleanup EXIT INT TERM

if ! /usr/bin/curl -sf "${{URL}}/api/health" >/dev/null 2>&1; then
  cd "$PROJECT_DIR"
  "$PYTHON_BIN" "$PROJECT_DIR/server.py" --host 127.0.0.1 --port "$PORT" >>"$LOG_FILE" 2>&1 &
  SERVER_PID=$!
  for _ in {{1..60}}; do
    if /usr/bin/curl -sf "${{URL}}/api/health" >/dev/null 2>&1; then
      break
    fi
    /bin/sleep 0.25
  done
fi

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
if [ -x "$CHROME" ]; then
  # Foreground execution keeps the macOS .app alive until the window is closed
  "$CHROME" \
    --app="${{URL}}" \
    --user-data-dir="$PROFILE_DIR" \
    --window-size=1440,900 \
    --no-first-run \
    --no-default-browser-check >>"$LOG_FILE" 2>&1
else
  /usr/bin/open "$URL"
  if [ -n "$SERVER_PID" ]; then
    wait "$SERVER_PID"
  fi
fi
"""
    exec_path = macos_dir / "mlx-video-studio"
    exec_path.write_text(launcher, encoding="utf-8")
    exec_path.chmod(exec_path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    # Touch bundle so macOS Finder picks up the new AppIcon immediately
    os.utime(APP_PATH, None)
    print(f"Built {APP_PATH}")


if __name__ == "__main__":
    build_app()
