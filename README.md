# mlx-video Studio

<p align="left">
  <img src="./icon-preview.png" width="88" alt="mlx-video Studio icon" />
</p>

**Generate AI videos locally on your Apple Silicon Mac (M1 / M2 / M3 / M4)** — no cloud, no subscriptions, and no terminal commands needed after setup.

A clean, dark-mode local Web UI and native macOS `.app` launcher for [**Blaizzy/mlx-video**](https://github.com/Blaizzy/mlx-video), built with **zero frontend build tools** (pure FastAPI + vanilla HTML/CSS/JS).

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

## Quick Install (3 Easy Steps for macOS)

> **Requirements:** An **Apple Silicon Mac** (M1, M2, M3, or M4) running **macOS 13+** with at least **24–32 GB Unified Memory** (48–64 GB+ recommended for high-quality pipelines).

1. **Open Terminal** on your Mac: press `Cmd + Space`, type `Terminal`, and press `Enter`.
2. **Paste this command** and press `Enter`:
   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/BRN-SLP/mlx-video-studio/main/install.sh)"
   ```
3. **Wait ~2–3 minutes** while it installs `mlx-video` and builds **`/Applications/mlx-video Studio.app`**. The app opens automatically when finished — drag it from **Applications** to your **Dock** for one-click launch anytime.

### What the installer does automatically
- Checks that you are on an Apple Silicon Mac (`arm64`).
- Installs [`uv`](https://docs.astral.sh/uv/) (fast Python manager) and `ffmpeg` (if Homebrew is installed) when missing.
- Creates a clean, isolated Python 3.12 environment in `~/.mlx-video-studio/.venv` (never touches your system Python).
- Installs `Blaizzy/mlx-video` + Studio dependencies and builds **`/Applications/mlx-video Studio.app`**.

### Useful installer options
```bash
# Update to the latest version (just re-run the same installer)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/BRN-SLP/mlx-video-studio/main/install.sh)"

# Reuse an existing Python virtual environment that already has mlx-video
bash install.sh --python /path/to/.venv/bin/python

# Install without opening the app immediately
bash install.sh --no-launch

# Uninstall app, venv, and source files (your videos, models, LoRAs, and settings are kept)
bash ~/.mlx-video-studio/app/install.sh --uninstall
```

---

## Generating Your First Video

1. Open **mlx-video Studio** from Applications (or your Dock).
2. Leave the default model set to **`LTX-2.3 19B Distilled`** (the fastest pipeline to start with) and mode **`T2V`** (Text-to-Video).
3. Type a description in the prompt box at the bottom — or click one of the built-in sample prompts — and click **Generate**.
4. **First run note:** The very first time you use a model, it downloads the weights (~18 GB for LTX-2.3 Distilled) from Hugging Face automatically. You can watch live progress in the **Logs** drawer. Every generation after that runs **100% locally offline**.
5. Finished videos appear in **Recent Takes** (right rail) and **Gallery**, and are saved automatically to **`~/Movies/mlx-video/`**.

---

## Where Your Files Live

To open any hidden folder (like `~/.cache/...`) in Finder, press **`Cmd + Shift + G`** and paste the path:

| What | Default Folder |
|---|---|
| **Your rendered videos & metadata** | `~/Movies/mlx-video/` |
| **Local LoRA & upscaler `.safetensors` files** | `~/.cache/mlx-video/loras/` |
| **Local converted MLX models (e.g. Wan 2.1 / 2.2)** | `~/.cache/mlx-video/models/` |
| **Downloaded Hugging Face models (LTX-2 / 2.3)** | `~/.cache/huggingface/hub/` |
| **App settings, saved state & prompt templates** | `~/.config/mlx-video-studio/` |
| **App logs (for troubleshooting)** | `~/Library/Logs/mlx-video-studio.log` |

All folders can be changed anytime inside the app under **Settings** (bottom-right) → **Paths & Storage**.

---

## Downloading LoRAs from Civitai (`civitai.com` & `civitai.red`)

1. Open the **Models & LoRA** tab.
2. Paste any `civitai.com` or `civitai.red` model URL, version URL, or numeric version ID into the top-right **`Civitai URL / ID`** box and click **Pull LoRA**.
3. The `.safetensors` file downloads into `~/.cache/mlx-video/loras/` and appears in **LoRA Adapters** — click **Attach in Studio** on as many LoRAs as you need (for Wan 2.2, `High-Noise` / `Low-Noise` is detected automatically from the filename).
4. **For gated / NSFW LoRAs:** create a free API key in your Civitai account settings and paste it into **Settings → Paths & Storage → API Keys → Civitai API Key**.

---

## FAQ & Troubleshooting

- **`git` / Xcode Command Line Tools error during install:**
  Run `xcode-select --install` in Terminal, click **Install** in the macOS popup, wait for it to finish, then re-run the install command.
- **Status bar says `FFmpeg not found`:**
  Install FFmpeg via [Homebrew](https://brew.sh/) (`brew install ffmpeg`) and restart **mlx-video Studio**.
- **Video generation runs out of memory / feels slow:**
  Switch **Output** size to `Small`, lower **Frames** (e.g. `49f` or `65f`), and set **LoRA & VAE → VAE Tiling Mode** to `aggressive` or `spatial`.
- **Wan 2.1 / 2.2 says it needs `--model-dir`:**
  Wan models use a converted local MLX folder. Place your converted folder in `~/.cache/mlx-video/models/` (it shows up automatically in **Models & LoRA**), or use **Models & LoRA → + Convert & Quantize** to convert a PyTorch checkpoint (requires `pip install torch`).
- **How do I close the app cleanly?**
  Just close the **mlx-video Studio** window (`Cmd + W` or red close button) — the background local server stops automatically. You can also stop it manually in **Settings → Diagnostics → Stop Background Server**.

---

## Features Overview

### Studio Workspace (`LTX-2 / LTX-2.3` & `Wan 2.1 / Wan 2.2`)
- **Modes:** `T2V`, `I2V` (`--image`, `--image-strength`, `--image-frame-idx`, `--end-image`, `--end-image-strength`), and `A2V` (`--audio-file`, `--audio-start-time`, `--audio`, `--output-audio`).
- **LTX-2 / LTX-2.3:** Pipelines (`distilled`, `dev`, `dev-two-stage`, `dev-two-stage-hq`), Steps, Video/Audio CFG, CFG Rescale, APG (`--apg`, `--apg-eta`, `--apg-norm-threshold`), STG (`--stg-scale`, `--stg-blocks`), Modality Scale, Gemma prompt enhancer (`--enhance-prompt`, `--max-tokens`, `--temperature`, `--text-encoder-repo`), LoRA stage strengths, Spatial Upscaler (`x2` / `x1.5`), VAE Tiling (7 modes), `--stream`, `--save-frames`.
- **Wan 2.1 / Wan 2.2:** Flow-matching schedulers (`unipc`, `dpm++`, `euler`), dual guide scale (`low,high`), noise `shift`, `--no-negative-prompt`, `--trim-first-frames`, repeatable multi-LoRA stack (`--lora`, `--lora-high`, `--lora-low`), VAE Tiling, `--no-compile`, `--debug-latents`.
- **Output Dimensions:** 11 scrollable aspect ratios (`1:2` through `2:1`) × `Small / Normal / Large` (`÷64` presets) + custom `Width` / `Height` sliders (`256–1536`, step `64`).
- **Prompt Composer:** Saved **Prompt Templates** library (`+ Save Current`, click to load, individual delete) + one-click `Clear` for positive and negative prompts.
- **Persistence & Controls:** Automatically remembers all Studio parameters across restarts (`ui_state.json`); `Clear` stage & old logs, `Copy CLI`, live SSE progress overlay, and instant job cancellation.

### Models & LoRA Manager
- Scans Hugging Face cache, local MLX models, and local `.safetensors` LoRAs & upscalers.
- Pull from Hugging Face or `civitai.com` / `civitai.red`, attach multiple LoRAs without leaving the tab, delete local `.safetensors`, and convert/quantize models (`4-bit` / `8-bit`, group size `32` / `64` / `128`).

### Gallery & Render Queue
- Serialized MLX GPU queue (1 job at a time to protect Unified Memory).
- Inline `<video>` playback, full reproducible parameters, `Reuse in Studio`, `Copy CLI`, `Reveal in Finder`, and `Delete Video` (removes `.mp4` + sidecars).

---

## Tested Environment & Versions

Verified on **Apple Silicon (MacBook Pro 16", 64 GB Unified Memory, macOS)**:

| Component | Minimum Required | Tested Version | Notes |
|---|---|---|---|
| **macOS** | 13.0+ (Apple Silicon) | macOS (arm64 / Metal) | Apple Silicon required for MLX GPU |
| **Python** | `>= 3.11` | `3.12.16` | Auto-managed by `install.sh` via `uv` |
| **mlx / mlx-metal** | `>= 0.22.0` | `0.32.5` | Metal GPU backend (`Device(gpu, 0)`) |
| **mlx-video** | latest `main` | `0.0.1` (`87db56a`) | `Blaizzy/mlx-video` |
| **FastAPI / Uvicorn** | `>= 0.115` / `>= 0.30` | `0.165.0` / `0.54.0` | Local loopback API + SSE |
| **FFmpeg** | any modern build | `9.0.2` (Homebrew) | Poster thumbnails & audio/video muxing |
| **Pillow** | `>= 10.3.0` | `13.0.0` | `.app` Retina `.icns` icon generator |
| **PyTorch** *(optional)* | — | optional | Only required when converting raw PyTorch Wan checkpoints |

---

## Manual Installation (Developers)

If you prefer manual setup instead of `install.sh`:

```bash
# 1. Create a Python 3.12 venv and install mlx-video
mkdir -p ~/mlx-video && cd ~/mlx-video
uv venv --python 3.12
source .venv/bin/activate
uv pip install git+https://github.com/Blaizzy/mlx-video.git

# 2. Clone Studio and install UI dependencies
git clone https://github.com/BRN-SLP/mlx-video-studio.git
cd mlx-video-studio
uv pip install -r requirements.txt

# 3. Run the local server (http://127.0.0.1:8742)
python server.py

# Optional: build the macOS .app launcher on your Desktop
python scripts/build_mac_app.py
```

### Running Tests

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
- **No shell execution:** `shell=True` is never used; every subprocess runs with explicit `argv` lists and Pydantic-validated parameters.
- **Path traversal protection:** media serving (`/api/media/...`), deletion (`/api/gallery/...`, `/api/loras/...`), and Finder reveal (`/api/reveal`) enforce `Path.resolve().is_relative_to(...)` against configured studio directories.
- **Civitai host allowlist:** `/api/loras/pull-civitai` accepts only `civitai.com` and `civitai.red`.
- **HTTP security headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.

---

## Credits & License

- Built for [**Blaizzy/mlx-video**](https://github.com/Blaizzy/mlx-video) (Prince Canuma) and Apple's [**MLX**](https://github.com/ml-explore/mlx) framework.
- Interface & Studio application by **BRN.SLP**.
- Released under the [MIT License](./LICENSE).
