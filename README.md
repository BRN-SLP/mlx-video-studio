# mlx-video Studio

<p align="left">
  <img src="./icon-preview.png" width="88" alt="mlx-video Studio icon" />
</p>

A fast, flat, dark-mode local Web UI and native macOS `.app` launcher for [**Blaizzy/mlx-video**](https://github.com/Blaizzy/mlx-video) on Apple Silicon Macs — built with **zero frontend build tools** (pure FastAPI + vanilla HTML/CSS/JS).

*UI by **BRN.SLP***

---

## Screenshots

| Studio Workspace (`LTX-2.3` / `Wan 2.2`) | Models & LoRA Manager (HF + Civitai) |
|---|---|
| ![Studio Workspace](./docs/screenshots/01-studio.png) | ![Models & LoRA](./docs/screenshots/04-models.png) |

| Wan 2.2 Dual-LoRA Stack & VAE Controls | Gallery & Clip Inspector |
|---|---|
| ![Wan LoRA & VAE](./docs/screenshots/03-wan-lora.png) | ![Gallery & Inspector](./docs/screenshots/05-gallery.png) |

---

## Quick Install (macOS App — One Command)

On any Apple Silicon Mac, install `mlx-video`, Studio dependencies, and the stylized **`mlx-video Studio.app`** into `/Applications` in a single command:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/BRN-SLP/mlx-video-studio/main/install.sh)"
```

What the installer does:
1. Checks macOS + Apple Silicon (`arm64`), and installs `uv` and `ffmpeg` via Homebrew if missing.
2. Clones this repository into `~/.mlx-video-studio/app` and creates an isolated Python 3.12 virtual environment with `Blaizzy/mlx-video` + UI dependencies.
3. Builds **`/Applications/mlx-video Studio.app`** (with Retina `.icns` icon) and launches it.

Useful installer flags:
```bash
# Reuse an existing Python venv that already has mlx-video
bash install.sh --python /path/to/.venv/bin/python

# Install without auto-launching
bash install.sh --no-launch

# Uninstall app, venv, and cloned sources (keeps ~/Movies/mlx-video, ~/.cache/mlx-video, ~/.config/mlx-video-studio)
bash ~/.mlx-video-studio/app/install.sh --uninstall
```

---

## Tested Environment & Requirements

Verified on **Apple Silicon (MacBook Pro 16", 64 GB Unified Memory, macOS)**:

| Component | Minimum Required | Tested Version | Notes |
|---|---|---|---|
| **macOS** | 13.0+ (Apple Silicon) | macOS (arm64 / Metal) | Apple Silicon required for MLX GPU |
| **Python** | `>= 3.11` | `3.12.16` | Installed via `uv` or Homebrew |
| **mlx / mlx-metal** | `>= 0.22.0` | `0.32.5` | Metal GPU backend (`Device(gpu, 0)`) |
| **mlx-video** | latest `main` | `0.0.1` (`87db56a`) | `Blaizzy/mlx-video` |
| **FastAPI / Uvicorn** | `>= 0.115` / `>= 0.30` | `0.165.0` / `0.54.0` | Local loopback API + SSE |
| **FFmpeg** | any modern build | `9.0.2` (Homebrew) | Poster thumbnails & audio/video muxing |
| **Pillow** | `>= 10.3.0` | `13.0.0` | `.app` Retina `.icns` icon generator |
| **PyTorch** *(optional)* | — | optional | Only required if converting raw PyTorch Wan checkpoints |

---

## Features

### 1. Studio Workspace (`LTX-2 / LTX-2.3` & `Wan 2.1 / Wan 2.2`)
- **All generation modes:** `T2V` (Text-to-Video), `I2V` (Image-to-Video with `--image`, `--image-strength`, `--image-frame-idx`, `--end-image`, `--end-image-strength`), and `A2V` (Audio-to-Video with `--audio-file`, `--audio-start-time`, `--audio`, `--output-audio`).
- **LTX-2 / LTX-2.3 full parameter set:**
  - Pipelines: `distilled`, `dev`, `dev-two-stage`, `dev-two-stage-hq`
  - Guidance: `Steps`, `Video CFG`, `Audio CFG`, `CFG Rescale`, `APG` (`--apg`, `--apg-eta`, `--apg-norm-threshold`), `STG` (`--stg-scale`, `--stg-blocks`), `Modality Scale`
  - Gemma prompt enhancer (`--enhance-prompt`, `--max-tokens`, `--temperature`, `--text-encoder-repo`)
  - LoRA (`--lora-path`, `--lora-strength`, `--lora-strength-stage-1`, `--lora-strength-stage-2`), Spatial Upscaler (`x2` / `x1.5`), VAE Tiling (`auto`, `none`, `default`, `conservative`, `aggressive`, `spatial`, `temporal`), `--stream`, `--save-frames`
- **Wan 2.1 / Wan 2.2 full parameter set:**
  - Flow-matching schedulers: `unipc`, `dpm++`, `euler`
  - Dual guide scale (`low,high`), noise `shift`, `--no-negative-prompt`, `--trim-first-frames`
  - Repeatable multi-LoRA stack (`--lora`, `--lora-high`, `--lora-low`) with automatic `High-Noise` / `Low-Noise` scope detection by filename
  - VAE Tiling, `--no-compile`, `--debug-latents`
- **Aspect Ratio & Custom Resolution Picker:**
  - 11 scrollable aspect ratios (`1:2`, `9:16`, `2:3`, `3:4`, `4:5`, `1:1`, `5:4`, `4:3`, `3:2`, `16:9`, `2:1`) × `Small / Normal / Large` (`÷64` presets)
  - Direct `Width` & `Height` sliders (`256–1536`, step `64`) for any custom resolution
- **Prompt Composer & Templates:**
  - Built-in **Prompt Templates** library (`+ Save Current`, one-click load, individual delete) saved to `~/.config/mlx-video-studio/prompts.json`
  - Individual `Clear` buttons for positive and negative prompts
- **Exact CLI Export & Live Logs:**
  - `Copy CLI` produces the exact `argv` command executed by the server
  - Real-time SSE progress overlay, collapsible stdout/stderr log drawer, `Clear` button for resetting the stage and old logs, and clean job cancellation
- **Automatic State Persistence:**
  - All Studio settings, prompt text, model choice, LoRAs, and dimensions persist automatically across restarts (`~/.config/mlx-video-studio/ui_state.json`).

### 2. Models & LoRA Manager
- Scans your local **Hugging Face cache** (`~/.cache/huggingface/hub`), **local MLX models** (`~/.cache/mlx-video/models`), and **LoRA / Upscaler `.safetensors`** (`~/.cache/mlx-video/loras`).
- Pull Hugging Face repos directly from the UI.
- Pull `.safetensors` LoRA adapters directly from **`civitai.com`** and **`civitai.red`** (by model URL, version URL, or numeric version ID, with optional Civitai API Key in Settings).
- Attach multiple LoRAs in a row without losing your place; delete local `.safetensors` files safely.
- Built-in **Convert & Quantize** modal for `mlx_video.models.ltx_2.convert` and `mlx_video.models.wan_2.convert` (`bfloat16` / `float16` / `float32`, `4-bit` / `8-bit`, group size `32` / `64` / `128`, `--quantize-only`).

### 3. Gallery & Render Queue
- Live **Active Queue** strip showing running and queued MLX jobs (serialized 1 GPU job at a time to protect Unified Memory).
- Automatic `.mp4` + `.jpg` thumbnail + `.json` metadata sidecar storage in `~/Movies/mlx-video`.
- **Clip Inspector** with inline `<video>` playback, reproducible parameters, `Reuse in Studio`, `Copy CLI`, `Reveal in Finder`, and `Delete Video` (removes `.mp4` and sidecars cleanly).

---

## Installation

### 1. Install `mlx-video` in a Python 3.11+ virtual environment

Using [`uv`](https://docs.astral.sh/uv/) (recommended):

```bash
mkdir -p ~/mlx-video && cd ~/mlx-video
uv venv --python 3.12
source .venv/bin/activate
uv pip install git+https://github.com/Blaizzy/mlx-video.git
```

Or using `pip`:

```bash
python3.12 -m venv ~/mlx-video/.venv
source ~/mlx-video/.venv/bin/activate
pip install git+https://github.com/Blaizzy/mlx-video.git
```

Install `ffmpeg` via Homebrew (if not already installed):

```bash
brew install ffmpeg
```

### 2. Clone `mlx-video-studio` and install UI dependencies

```bash
git clone https://github.com/BRN-SLP/mlx-video-studio.git
cd mlx-video-studio
uv pip install -r requirements.txt
# (or: pip install -r requirements.txt)
```

> **Optional (Wan PyTorch checkpoint conversion only):** If you plan to convert raw PyTorch Wan 2.1/2.2 checkpoints yourself via **Convert & Quantize**, also install `torch`:
> ```bash
> uv pip install torch
> ```
> Pre-converted MLX models and LTX-2 do **not** require PyTorch.

---

## Running the App

### Option A — Launch via Terminal

```bash
python server.py
# Server starts on http://127.0.0.1:8742
```

Custom host/port:

```bash
python server.py --host 127.0.0.1 --port 8742
```

### Option B — Build the Stylized macOS `.app` Launcher (Desktop / Dock)

Run once from the same virtual environment where `mlx-video` is installed:

```bash
python scripts/build_mac_app.py
```

This generates a Retina `.icns` icon and creates **`~/Desktop/mlx-video Studio.app`** (you can drag it to `/Applications` or your Dock):
- Double-clicking launches `server.py` on `127.0.0.1:8742`, injects `/opt/homebrew/bin` into `PATH` so `ffmpeg` is always detected, and opens a standalone frameless app window (`1440×900`, Chrome `--app` mode, falling back to your default browser).
- Closing the app window cleanly stops the local server automatically.
- Server logs are written to `~/Library/Logs/mlx-video-studio.log`.

---

## Directory Layout & Configuration

All paths can be customized in **Settings → Paths & Storage** (saved in `~/.config/mlx-video-studio/settings.json`):

| Purpose | Default Path |
|---|---|
| **Rendered videos & metadata** | `~/Movies/mlx-video/` |
| **Local LoRA & upscaler `.safetensors`** | `~/.cache/mlx-video/loras/` |
| **Local converted MLX models (e.g. Wan)** | `~/.cache/mlx-video/models/` |
| **Hugging Face cache (LTX-2 / LTX-2.3)** | `~/.cache/huggingface/hub/` |
| **Studio settings, UI state & templates** | `~/.config/mlx-video-studio/` |

### Civitai API Key (optional)
To download gated or NSFW LoRA adapters from `civitai.com` or `civitai.red`:
1. Generate a personal API key in your Civitai account settings.
2. Open **Settings → Paths & Storage → API Keys** inside `mlx-video Studio` and paste your key.
3. Paste any `civitai.com` / `civitai.red` model URL, version URL, or numeric version ID into **Models & LoRA → Pull LoRA**.

---

## Running Tests

```bash
PYTHONPATH=. python -c "
import tests.test_server as t
for name in sorted(dir(t)):
    if name.startswith('test_'):
        getattr(t, name)()
        print('PASS:', name)
"
```

---

## Security Model

- **Loopback-only binding** (`127.0.0.1`) by default.
- **No shell execution:** `shell=True` is never used; every subprocess is invoked via explicit `argv` lists with Pydantic-validated inputs.
- **Path traversal protection:** media serving (`/api/media/...`), deletion (`/api/gallery/...`, `/api/loras/...`), and Finder reveal (`/api/reveal`) verify `Path.resolve().is_relative_to(...)` against configured studio directories.
- **Civitai host allowlist:** `/api/loras/pull-civitai` strictly accepts only `civitai.com` and `civitai.red`.
- **Safe HTTP headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.

---

## Credits & License

- Built for [**Blaizzy/mlx-video**](https://github.com/Blaizzy/mlx-video) (Prince Canuma) and Apple's [**MLX**](https://github.com/ml-explore/mlx) framework.
- Interface & Studio application by **BRN.SLP**.
- Released under the [MIT License](./LICENSE).
