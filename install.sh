#!/usr/bin/env bash
# mlx-video Studio — one-command installer for Apple Silicon macOS.
#
#   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/BRN-SLP/mlx-video-studio/main/install.sh)"
#
# What it does:
#   1. Checks Apple Silicon + macOS, installs `uv` and `ffmpeg` (via Homebrew) if missing
#   2. Creates an isolated Python venv and installs Blaizzy/mlx-video + Studio dependencies
#   3. Builds the stylized "mlx-video Studio.app" launcher into /Applications (or ~/Applications)
#
# Flags:   --python PATH   reuse an existing Python env (it must have, or will receive, mlx-video)
#          --no-launch     do not open the app when finished
#          --uninstall     remove the app, venv and cloned sources (your videos/LoRAs/settings are kept)
#          --help
#
# Env:     MLX_VIDEO_STUDIO_HOME     install root          (default: ~/.mlx-video-studio)
#          MLX_VIDEO_APPS_DIR        where to put the .app (default: /Applications, else ~/Applications)
#          MLX_VIDEO_PYTHON_VERSION  venv Python version   (default: 3.12)
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

REPO_URL="${MLX_VIDEO_STUDIO_REPO:-https://github.com/BRN-SLP/mlx-video-studio.git}"
MLX_VIDEO_GIT="git+https://github.com/Blaizzy/mlx-video.git"
ROOT="${MLX_VIDEO_STUDIO_HOME:-$HOME/.mlx-video-studio}"
PY_VERSION="${MLX_VIDEO_PYTHON_VERSION:-3.12}"
APP_NAME="mlx-video Studio.app"
EXISTING_PY=""
NO_LAUNCH=0
UNINSTALL=0

say()  { printf '\033[1;33m==>\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m ✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m !\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m ✗\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --python)    [ $# -ge 2 ] || die "--python needs a path"; EXISTING_PY="$2"; shift 2 ;;
    --no-launch) NO_LAUNCH=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help)   sed -n '2,18p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "Unknown option: $1 (try --help)" ;;
  esac
done

# Never let a bad env var point rm -rf at something dangerous.
case "$ROOT" in ""|"/"|"$HOME"|"$HOME/") die "Refusing unsafe MLX_VIDEO_STUDIO_HOME: '$ROOT'";; esac

if [ -n "${MLX_VIDEO_APPS_DIR:-}" ]; then
  APPS_DIR="$MLX_VIDEO_APPS_DIR"
elif [ -w /Applications ]; then
  APPS_DIR="/Applications"
else
  APPS_DIR="$HOME/Applications"
fi
APP_PATH="$APPS_DIR/$APP_NAME"

# ------------------------------------------------------------------ uninstall
if [ "$UNINSTALL" -eq 1 ]; then
  say "Uninstalling mlx-video Studio"
  curl -fsS -m 2 -X POST http://127.0.0.1:8742/api/shutdown >/dev/null 2>&1 || true
  for d in "$APP_PATH" "/Applications/$APP_NAME" "$HOME/Applications/$APP_NAME" "$HOME/Desktop/$APP_NAME"; do
    [ -d "$d" ] && rm -rf "$d" && ok "Removed $d"
  done
  [ -d "$ROOT" ] && rm -rf "$ROOT" && ok "Removed $ROOT"
  say "Kept your data: ~/Movies/mlx-video, ~/.cache/mlx-video, ~/.config/mlx-video-studio"
  exit 0
fi

# ------------------------------------------------------------------ preflight
[ "$(uname -s)" = "Darwin" ] || die "mlx-video Studio requires macOS."
[ "$(uname -m)" = "arm64" ]  || die "mlx-video needs an Apple Silicon Mac (M1/M2/M3/M4); this Mac is $(uname -m)."
if ! command -v git >/dev/null || { [ "$(command -v git)" = "/usr/bin/git" ] && ! xcode-select -p >/dev/null 2>&1; }; then
  die "git (Xcode Command Line Tools) is not installed yet — run: xcode-select --install, wait for it to finish, then re-run this installer."
fi

say "Checking tools"
if ! command -v uv >/dev/null; then
  if command -v brew >/dev/null; then
    say "Installing uv via Homebrew"; brew install uv
  else
    say "Installing uv (official installer from astral.sh)"
    curl -LsSf https://astral.sh/uv/install.sh | sh
    export PATH="$HOME/.local/bin:$PATH"
  fi
fi
command -v uv >/dev/null || die "uv could not be installed — see https://docs.astral.sh/uv/"
ok "uv $(uv --version | awk '{print $2}')"

if ! command -v ffmpeg >/dev/null && [ ! -x /opt/homebrew/bin/ffmpeg ]; then
  if command -v brew >/dev/null; then
    say "Installing ffmpeg via Homebrew (used for thumbnails and audio/video muxing)"; brew install ffmpeg
  else
    warn "ffmpeg not found and Homebrew is unavailable — install it later with: brew install ffmpeg"
  fi
else
  ok "ffmpeg found"
fi

# ------------------------------------------------------------------ sources
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi
if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/server.py" ]; then
  SRC_DIR="$SCRIPT_DIR"
  ok "Using sources in $SRC_DIR"
else
  SRC_DIR="$ROOT/app"
  mkdir -p "$ROOT"
  if [ -d "$SRC_DIR/.git" ]; then
    say "Updating sources in $SRC_DIR"; git -C "$SRC_DIR" pull --ff-only
  else
    say "Cloning $REPO_URL"; git clone --depth 1 "$REPO_URL" "$SRC_DIR"
  fi
fi

# ------------------------------------------------------------------ python env
if [ -n "$EXISTING_PY" ]; then
  [ -x "$EXISTING_PY" ] || die "--python $EXISTING_PY is not executable"
  PY="$EXISTING_PY"
  ok "Reusing Python env: $PY"
else
  VENV="$ROOT/.venv"
  PY="$VENV/bin/python"
  if [ ! -x "$PY" ]; then
    say "Creating Python $PY_VERSION environment in $VENV"
    uv venv --python "$PY_VERSION" "$VENV"
  fi
fi

say "Installing mlx-video + Studio dependencies (first run downloads a few hundred MB)"
uv pip install --python "$PY" "$MLX_VIDEO_GIT" -r "$SRC_DIR/requirements.txt"

"$PY" - <<'PYCHECK' || die "Environment check failed — see messages above."
import sys
assert sys.version_info >= (3, 11), f"Python >= 3.11 required, got {sys.version.split()[0]}"
import mlx.core as mx, mlx_video, fastapi, uvicorn, PIL
print(f"  python {sys.version.split()[0]} · mlx {mx.__version__} · metal={mx.metal.is_available()} · fastapi {fastapi.__version__}")
PYCHECK
ok "Environment ready"

# ------------------------------------------------------------------ app bundle
mkdir -p "$APPS_DIR"
say "Building $APP_PATH"
MLX_VIDEO_PYTHON="$PY" MLX_VIDEO_APP_PATH="$APP_PATH" "$PY" "$SRC_DIR/scripts/build_mac_app.py"

echo
ok "Installed: $APP_PATH"
echo "   Sources: $SRC_DIR"
echo "   Python:  $PY"
echo "   Logs:    ~/Library/Logs/mlx-video-studio.log"
echo "   Remove:  bash \"$SRC_DIR/install.sh\" --uninstall"

if [ "$NO_LAUNCH" -eq 0 ]; then
  say "Launching"; open "$APP_PATH"
fi
