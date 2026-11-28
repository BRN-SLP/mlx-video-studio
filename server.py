"""mlx-video Studio — Local FastAPI backend for Blaizzy/mlx-video.

Security boundaries:
- Binds strictly to 127.0.0.1 by default (local Apple Silicon workstation only).
- Never uses shell=True; every subprocess uses explicit argv lists.
- Enforces strict Pydantic allowlists for all CLI flags and model options.
- Validates every file read/write/reveal path with Path.resolve().is_relative_to().
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"
CONFIG_DIR = Path.home() / ".config" / "mlx-video-studio"
CONFIG_FILE = CONFIG_DIR / "settings.json"
UI_STATE_FILE = CONFIG_DIR / "ui_state.json"
PROMPTS_FILE = CONFIG_DIR / "prompts.json"

DEFAULT_PYTHON = os.environ.get("MLX_VIDEO_PYTHON", "").strip() or str(Path(sys.executable))

ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
ALLOWED_AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".flac", ".ogg"}
ALLOWED_LORA_EXTS = {".safetensors"}
MAX_IMAGE_BYTES = 50 * 1024 * 1024
MAX_AUDIO_BYTES = 200 * 1024 * 1024

CURATED_MODELS = [
    {
        "id": "ltx-2.3-distilled",
        "name": "LTX-2.3 19B Distilled",
        "repo": "prince-canuma/LTX-2.3-distilled",
        "family": "ltx",
        "precision": "bf16",
        "est_size_gb": 18.6,
        "tags": ["T2V", "I2V", "A2V", "AUDIO"],
    },
    {
        "id": "ltx-2.3-dev",
        "name": "LTX-2.3 19B Dev",
        "repo": "prince-canuma/LTX-2.3-dev",
        "family": "ltx",
        "precision": "bf16",
        "est_size_gb": 38.4,
        "tags": ["T2V", "I2V", "A2V", "AUDIO"],
    },
    {
        "id": "ltx-2-distilled",
        "name": "LTX-2 19B Distilled",
        "repo": "prince-canuma/LTX-2-distilled",
        "family": "ltx",
        "precision": "bf16",
        "est_size_gb": 18.2,
        "tags": ["T2V", "I2V", "AUDIO"],
    },
    {
        "id": "ltx-2-dev",
        "name": "LTX-2 19B Dev",
        "repo": "prince-canuma/LTX-2-dev",
        "family": "ltx",
        "precision": "bf16",
        "est_size_gb": 36.2,
        "tags": ["T2V", "I2V", "AUDIO"],
    },
    {
        "id": "wan2.2-i2v-14b",
        "name": "Wan2.2 I2V-14B",
        "repo": "Wan-AI/Wan2.2-I2V-A14B",
        "family": "wan",
        "precision": "4-bit / bf16",
        "est_size_gb": 14.8,
        "tags": ["I2V", "DUAL-MODEL", "LORA"],
    },
    {
        "id": "wan2.2-t2v-14b",
        "name": "Wan2.2 T2V-14B",
        "repo": "Wan-AI/Wan2.2-T2V-A14B",
        "family": "wan",
        "precision": "4-bit / bf16",
        "est_size_gb": 14.8,
        "tags": ["T2V", "DUAL-MODEL", "LORA"],
    },
    {
        "id": "wan2.2-ti2v-5b",
        "name": "Wan2.2 TI2V-5B",
        "repo": "Wan-AI/Wan2.2-TI2V-5B",
        "family": "wan",
        "precision": "bf16",
        "est_size_gb": 10.2,
        "tags": ["T2V", "I2V"],
    },
    {
        "id": "wan2.1-t2v-14b",
        "name": "Wan2.1 T2V-14B",
        "repo": "Wan-AI/Wan2.1-T2V-14B",
        "family": "wan",
        "precision": "4-bit / bf16",
        "est_size_gb": 13.9,
        "tags": ["T2V", "FLOW-MATCH"],
    },
]

REPO_ID_RE = re.compile(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$")
PROGRESS_PCT_RE = re.compile(r"(\d{1,3})%\|")
STEP_RE = re.compile(r"\b(\d+)\s*/\s*(\d+)\b")


# ---------------------------------------------------------------------------
# Settings Persistence
# ---------------------------------------------------------------------------

class SettingsModel(BaseModel):
    python_path: str = DEFAULT_PYTHON
    hf_cache_dir: str = str(Path.home() / ".cache" / "huggingface" / "hub")
    output_dir: str = str(Path.home() / "Movies" / "mlx-video")
    lora_dir: str = str(Path.home() / ".cache" / "mlx-video" / "loras")
    local_models_dir: str = str(Path.home() / ".cache" / "mlx-video" / "models")
    text_encoder_repo: str = ""
    default_max_tokens: int = Field(default=512, ge=32, le=4096)
    default_temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    memory_warning_gb: int = Field(default=52, ge=8, le=512)
    queue_delay_sec: int = Field(default=5, ge=0, le=60)
    no_compile: bool = False
    verbose: bool = False
    debug_latents: bool = False
    civitai_api_key: str = ""


def load_settings() -> SettingsModel:
    if CONFIG_FILE.exists():
        try:
            data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            return SettingsModel(**data)
        except Exception:
            pass
    return SettingsModel()


def save_settings(settings: SettingsModel) -> SettingsModel:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(settings.model_dump_json(indent=2), encoding="utf-8")
    ensure_directories(settings)
    return settings


def ensure_directories(settings: SettingsModel) -> None:
    for raw in (settings.output_dir, settings.lora_dir, settings.local_models_dir):
        Path(raw).expanduser().mkdir(parents=True, exist_ok=True)
    (Path(settings.output_dir).expanduser() / "_uploads").mkdir(parents=True, exist_ok=True)


def _find_ffmpeg() -> str | None:
    found = shutil.which("ffmpeg")
    if found:
        return found
    for candidate in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"):
        if Path(candidate).is_file():
            return candidate
    return None


def _subprocess_env() -> dict[str, str]:
    env = os.environ.copy()
    extra = ["/opt/homebrew/bin", "/usr/local/bin"]
    cur = env.get("PATH", "")
    parts = [p for p in cur.split(":") if p]
    for p in reversed(extra):
        if p not in parts and Path(p).is_dir():
            parts.insert(0, p)
    env["PATH"] = ":".join(parts)
    env["PYTHONUNBUFFERED"] = "1"
    env["HF_HUB_DISABLE_TELEMETRY"] = "1"
    return env


def _expand(p: str) -> Path:
    return Path(p).expanduser().resolve()


def _is_within(path: Path, roots: list[Path]) -> bool:
    rp = path.resolve()
    for root in roots:
        try:
            if rp.is_relative_to(root.resolve()):
                return True
        except Exception:
            continue
    return False


# ---------------------------------------------------------------------------
# Generation & Conversion Request Schemas
# ---------------------------------------------------------------------------

class LoraItem(BaseModel):
    path: str
    strength: float = Field(default=1.0, ge=0.0, le=3.0)
    scope: Literal["all", "high", "low"] = "all"


class GenerateRequest(BaseModel):
    family: Literal["ltx", "wan"] = "ltx"
    mode: Literal["t2v", "i2v", "a2v"] = "t2v"
    model_repo: str = "prince-canuma/LTX-2.3-distilled"
    model_dir: str = ""
    prompt: str = Field(..., min_length=1, max_length=4000)
    negative_prompt: str = Field(default="", max_length=2000)
    no_negative_prompt: bool = False

    # Dimensions & timing
    width: int = Field(default=768, ge=128, le=2048)
    height: int = Field(default=512, ge=128, le=2048)
    num_frames: int = Field(default=97, ge=9, le=513)
    fps: int = Field(default=24, ge=8, le=60)
    seed: int = Field(default=42, ge=-1, le=2**32 - 1)
    steps: int = Field(default=30, ge=1, le=150)

    # Conditioning
    image: str | None = None
    image_strength: float = Field(default=1.0, ge=0.0, le=1.0)
    image_frame_idx: int = Field(default=0, ge=0, le=512)
    end_image: str | None = None
    end_image_strength: float | None = Field(default=None, ge=0.0, le=1.0)
    audio: bool = False
    audio_file: str | None = None
    audio_start_time: float = Field(default=0.0, ge=0.0, le=3600.0)
    export_separate_audio: bool = False

    # LTX-2 specific
    pipeline: Literal["distilled", "dev", "dev-two-stage", "dev-two-stage-hq"] = "distilled"
    cfg_scale: float = Field(default=3.0, ge=0.0, le=20.0)
    audio_cfg_scale: float = Field(default=7.0, ge=0.0, le=20.0)
    cfg_rescale: float = Field(default=0.7, ge=0.0, le=1.0)
    apg: bool = False
    apg_eta: float = Field(default=1.0, ge=0.0, le=5.0)
    apg_norm_threshold: float = Field(default=0.0, ge=0.0, le=50.0)
    stg_scale: float = Field(default=1.0, ge=0.0, le=10.0)
    stg_blocks: str = ""
    modality_scale: float = Field(default=3.0, ge=0.0, le=20.0)
    enhance_prompt: bool = False
    max_tokens: int = Field(default=512, ge=32, le=4096)
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    text_encoder_repo: str = ""
    lora_path: str | None = None
    lora_strength: float = Field(default=1.0, ge=0.0, le=3.0)
    lora_strength_stage_1: float = Field(default=0.25, ge=0.0, le=3.0)
    lora_strength_stage_2: float = Field(default=0.5, ge=0.0, le=3.0)
    spatial_upscaler: str = "auto"
    stream: bool = False
    save_frames: bool = False

    # Wan specific
    scheduler: Literal["unipc", "dpm++", "euler"] = "unipc"
    guide_scale: str = ""
    shift: float | None = Field(default=None, ge=0.0, le=50.0)
    trim_first_frames: int = Field(default=0, ge=0, le=8)
    loras: list[LoraItem] = Field(default_factory=list)

    # Shared memory & debug
    tiling: Literal["auto", "none", "default", "aggressive", "conservative", "spatial", "temporal"] = "auto"
    no_compile: bool = False
    verbose: bool = False
    debug_latents: bool = False

    @field_validator("width", "height")
    @classmethod
    def check_divisible_by_16(cls, v: int) -> int:
        if v % 16 != 0:
            raise ValueError("Width and height must be divisible by 16 (64 recommended for LTX-2).")
        return v


class ConvertRequest(BaseModel):
    family: Literal["ltx", "wan"] = "wan"
    source: str = Field(..., min_length=1, max_length=1000)
    output_dir: str = Field(..., min_length=1, max_length=1000)
    variant: Literal["distilled", "dev"] = "distilled"
    model_version: Literal["auto", "2.1", "2.2"] = "auto"
    dtype: Literal["bfloat16", "float16", "float32"] = "bfloat16"
    quantize: bool = True
    quantize_only: bool = False
    bits: Literal[4, 8] = 4
    group_size: Literal[32, 64, 128] = 64


class PullModelRequest(BaseModel):
    repo_id: str = Field(..., min_length=3, max_length=200)

    @field_validator("repo_id")
    @classmethod
    def validate_repo_id(cls, v: str) -> str:
        v = v.strip()
        if not REPO_ID_RE.match(v):
            raise ValueError("Invalid Hugging Face repo ID format (expected owner/repo).")
        return v


class CivitaiPullRequest(BaseModel):
    source: str = Field(..., min_length=1, max_length=500)


class PromptTemplateCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    prompt: str = Field(..., min_length=1, max_length=4000)
    negative_prompt: str = Field(default="", max_length=2000)


class RevealRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=1000)


class DeleteModelRequest(BaseModel):
    local_path: str = Field(..., min_length=1, max_length=1000)


# ---------------------------------------------------------------------------
# CLI Command Builders (Pure argv lists — never shell=True)
# ---------------------------------------------------------------------------

def build_generate_cmd(
    req: GenerateRequest,
    settings: SettingsModel,
    output_path: Path,
) -> list[str]:
    python_bin = settings.python_path
    if req.family == "ltx":
        cmd = [
            python_bin, "-m", "mlx_video.models.ltx_2.generate",
            "--pipeline", req.pipeline,
            "--prompt", req.prompt,
            "--model-repo", req.model_repo,
            "--width", str(req.width),
            "--height", str(req.height),
            "--num-frames", str(req.num_frames),
            "--fps", str(req.fps),
            "--seed", str(req.seed),
            "--tiling", req.tiling,
            "--output-path", str(output_path),
        ]
        if req.pipeline != "distilled":
            cmd += [
                "--steps", str(req.steps),
                "--cfg-scale", str(req.cfg_scale),
                "--cfg-rescale", str(req.cfg_rescale),
            ]
            if req.negative_prompt.strip():
                cmd += ["--negative-prompt", req.negative_prompt.strip()]
        if req.audio or req.mode == "a2v":
            cmd += ["--audio", "--audio-cfg-scale", str(req.audio_cfg_scale)]
            if req.export_separate_audio:
                cmd += ["--output-audio", str(output_path.with_suffix(".wav"))]
        if req.mode == "a2v" and req.audio_file:
            cmd += ["--audio-file", req.audio_file, "--audio-start-time", str(req.audio_start_time)]
        if req.mode != "t2v" and req.image:
            cmd += ["--image", req.image, "--image-strength", str(req.image_strength)]
            if req.end_image:
                cmd += ["--end-image", req.end_image]
                if req.end_image_strength is not None:
                    cmd += ["--end-image-strength", str(req.end_image_strength)]
            elif req.image_frame_idx > 0:
                cmd += ["--image-frame-idx", str(req.image_frame_idx)]
        if req.enhance_prompt:
            cmd += [
                "--enhance-prompt",
                "--max-tokens", str(req.max_tokens),
                "--temperature", str(req.temperature),
            ]
        enc_repo = (req.text_encoder_repo or settings.text_encoder_repo).strip()
        if enc_repo:
            cmd += ["--text-encoder-repo", enc_repo]
        if req.apg:
            cmd += ["--apg", "--apg-eta", str(req.apg_eta), "--apg-norm-threshold", str(req.apg_norm_threshold)]
        if req.stg_scale != 1.0:
            cmd += ["--stg-scale", str(req.stg_scale)]
        if req.stg_blocks.strip():
            blocks = [b for b in re.split(r"[\s,]+", req.stg_blocks.strip()) if b.isdigit()]
            if blocks:
                cmd += ["--stg-blocks", *blocks]
        if req.modality_scale != 3.0:
            cmd += ["--modality-scale", str(req.modality_scale)]
        if req.lora_path:
            cmd += ["--lora-path", req.lora_path]
            if req.pipeline == "dev-two-stage-hq":
                cmd += [
                    "--lora-strength-stage-1", str(req.lora_strength_stage_1),
                    "--lora-strength-stage-2", str(req.lora_strength_stage_2),
                ]
            else:
                cmd += ["--lora-strength", str(req.lora_strength)]
        if req.spatial_upscaler and req.spatial_upscaler not in ("auto", "none"):
            cmd += ["--spatial-upscaler", req.spatial_upscaler]
        if req.stream:
            cmd.append("--stream")
        if req.save_frames:
            cmd.append("--save-frames")
        if req.verbose or settings.verbose:
            cmd.append("--verbose")
        return cmd

    # Wan 2.1 / 2.2
    model_dir = (req.model_dir or req.model_repo).strip()
    cmd = [
        python_bin, "-m", "mlx_video.models.wan_2.generate",
        "--model-dir", model_dir,
        "--prompt", req.prompt,
        "--width", str(req.width),
        "--height", str(req.height),
        "--num-frames", str(req.num_frames),
        "--steps", str(req.steps),
        "--seed", str(req.seed),
        "--scheduler", req.scheduler,
        "--tiling", req.tiling,
        "--output-path", str(output_path),
    ]
    if req.mode != "t2v" and req.image:
        cmd += ["--image", req.image]
    if req.no_negative_prompt:
        cmd.append("--no-negative-prompt")
    elif req.negative_prompt.strip():
        cmd += ["--negative-prompt", req.negative_prompt.strip()]
    if req.guide_scale.strip():
        cmd += ["--guide-scale", req.guide_scale.replace(" ", "")]
    if req.shift is not None:
        cmd += ["--shift", str(req.shift)]
    if req.trim_first_frames > 0:
        cmd += ["--trim-first-frames", str(req.trim_first_frames)]
    for lora in req.loras:
        if not lora.path.strip():
            continue
        flag = "--lora" if lora.scope == "all" else ("--lora-high" if lora.scope == "high" else "--lora-low")
        cmd += [flag, lora.path.strip(), str(lora.strength)]
    if req.no_compile or settings.no_compile:
        cmd.append("--no-compile")
    if req.debug_latents or settings.debug_latents:
        cmd.append("--debug-latents")
    return cmd


def build_convert_cmd(req: ConvertRequest, settings: SettingsModel) -> list[str]:
    python_bin = settings.python_path
    if req.family == "ltx":
        return [
            python_bin, "-m", "mlx_video.models.ltx_2.convert",
            "--source", req.source.strip(),
            "--output", req.output_dir.strip(),
            "--variant", req.variant,
        ]
    cmd = [
        python_bin, "-m", "mlx_video.models.wan_2.convert",
        "--checkpoint-dir", req.source.strip(),
        "--output-dir", req.output_dir.strip(),
        "--model-version", req.model_version,
        "--dtype", req.dtype,
    ]
    if req.quantize_only:
        cmd += ["--quantize-only", "--bits", str(req.bits), "--group-size", str(req.group_size)]
    elif req.quantize:
        cmd += ["--quantize", "--bits", str(req.bits), "--group-size", str(req.group_size)]
    return cmd


def format_cli(cmd: list[str]) -> str:
    return " ".join(shlex.quote(c) for c in cmd)


# ---------------------------------------------------------------------------
# Job Queue Manager
# ---------------------------------------------------------------------------

@dataclass
class JobRecord:
    id: str
    kind: Literal["generate", "convert", "pull"]
    title: str
    status: Literal["queued", "running", "completed", "failed", "cancelled"] = "queued"
    progress: int = 0
    stage: str = "Queued"
    created_at: float = field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None
    command: list[str] = field(default_factory=list)
    command_display: str = ""
    output_path: str | None = None
    meta: dict[str, Any] = field(default_factory=dict)
    logs: list[str] = field(default_factory=list)
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["logs"] = self.logs[-80:]
        return d


class JobManager:
    def __init__(self) -> None:
        self.jobs: dict[str, JobRecord] = {}
        self.order: list[str] = []
        self.queue: asyncio.Queue[str] = asyncio.Queue()
        self.subscribers: list[asyncio.Queue[dict[str, Any]]] = []
        self.active_proc: asyncio.subprocess.Process | None = None
        self.active_job_id: str | None = None
        self.worker_task: asyncio.Task[None] | None = None
        self._last_generate_finished_at: float | None = None

    def start(self) -> None:
        if self.worker_task is None or self.worker_task.done():
            self.worker_task = asyncio.create_task(self._worker_loop())

    async def broadcast(self, event: str, payload: dict[str, Any]) -> None:
        msg = {"event": event, "data": payload}
        dead: list[asyncio.Queue[dict[str, Any]]] = []
        for q in self.subscribers:
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                dead.append(q)
        for q in dead:
            if q in self.subscribers:
                self.subscribers.remove(q)

    async def enqueue(self, job: JobRecord) -> JobRecord:
        self.jobs[job.id] = job
        self.order.insert(0, job.id)
        await self.queue.put(job.id)
        await self.broadcast("job_update", job.to_dict())
        return job

    def list_jobs(self) -> list[dict[str, Any]]:
        return [self.jobs[jid].to_dict() for jid in self.order if jid in self.jobs]

    async def clear_finished(self) -> int:
        to_remove = [
            jid for jid, job in self.jobs.items()
            if job.status in ("completed", "failed", "cancelled")
        ]
        for jid in to_remove:
            self.jobs.pop(jid, None)
        self.order = [jid for jid in self.order if jid in self.jobs]
        await self.broadcast("jobs_cleared", {"jobs": self.list_jobs()})
        return len(to_remove)

    async def cancel(self, job_id: str) -> bool:
        job = self.jobs.get(job_id)
        if not job:
            return False
        if job.status == "queued":
            job.status = "cancelled"
            job.stage = "Cancelled"
            job.finished_at = time.time()
            await self.broadcast("job_update", job.to_dict())
            return True
        if job.status == "running" and self.active_job_id == job_id and self.active_proc:
            job.status = "cancelled"
            job.stage = "Cancelling…"
            try:
                self.active_proc.terminate()
            except ProcessLookupError:
                pass
            await self.broadcast("job_update", job.to_dict())
            return True
        return False

    async def _worker_loop(self) -> None:
        while True:
            job_id = await self.queue.get()
            job = self.jobs.get(job_id)
            if not job or job.status == "cancelled":
                self.queue.task_done()
                continue

            # Optional cooldown between consecutive video generations (default 5s)
            if job.kind == "generate" and self._last_generate_finished_at is not None:
                delay = max(0, int(load_settings().queue_delay_sec))
                elapsed = time.time() - self._last_generate_finished_at
                rem = int(round(delay - elapsed))
                while rem > 0 and job.status == "queued":
                    job.stage = f"Starting in {rem}s…"
                    await self.broadcast("job_update", job.to_dict())
                    await asyncio.sleep(1.0)
                    rem -= 1
                if job.status == "cancelled":
                    self.queue.task_done()
                    continue

            await self._run_job(job)
            if job.kind == "generate":
                self._last_generate_finished_at = time.time()
            self.queue.task_done()

    async def _run_job(self, job: JobRecord) -> None:
        job.status = "running"
        job.started_at = time.time()
        job.stage = "Initializing MLX…"
        self.active_job_id = job.id
        await self.broadcast("job_update", job.to_dict())

        env = _subprocess_env()
        if job.kind == "pull" and job.meta.get("host") in ("civitai.com", "civitai.red"):
            token = load_settings().civitai_api_key.strip()
            if token:
                env["CIVITAI_API_KEY"] = token

        try:
            proc = await asyncio.create_subprocess_exec(
                *job.command,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                env=env,
            )
            self.active_proc = proc
            assert proc.stdout is not None

            buf = bytearray()
            while True:
                chunk = await proc.stdout.read(256)
                if not chunk:
                    break
                buf.extend(chunk)
                while b"\n" in buf or b"\r" in buf:
                    nl = buf.find(b"\n")
                    cr = buf.find(b"\r")
                    idxs = [i for i in (nl, cr) if i != -1]
                    cut = min(idxs)
                    raw_line = bytes(buf[:cut]).decode("utf-8", errors="replace").strip()
                    del buf[: cut + 1]
                    if not raw_line:
                        continue
                    self._consume_line(job, raw_line)
                    await self.broadcast("job_update", job.to_dict())

            rc = await proc.wait()
            if job.status == "cancelled":
                job.stage = "Cancelled"
            elif rc == 0:
                job.status = "completed"
                job.progress = 100
                job.stage = "Completed"
                if job.kind == "generate" and job.output_path:
                    await self._finalize_clip(job)
            else:
                job.status = "failed"
                job.stage = f"Failed (exit {rc})"
                job.error = job.logs[-1] if job.logs else f"Process exited with code {rc}"
        except FileNotFoundError as exc:
            job.status = "failed"
            job.stage = "Executable not found"
            job.error = str(exc)
        except Exception as exc:
            job.status = "failed"
            job.stage = "Error"
            job.error = str(exc)
        finally:
            job.finished_at = time.time()
            self.active_proc = None
            self.active_job_id = None
            await self.broadcast("job_update", job.to_dict())

    def _consume_line(self, job: JobRecord, line: str) -> None:
        # Strip ANSI escape codes for clean UI logs
        clean = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", line).strip()
        if not clean:
            return
        if job.logs and ("%|" in clean and "%|" in job.logs[-1]):
            job.logs[-1] = clean
        else:
            job.logs.append(clean)
            if len(job.logs) > 400:
                job.logs = job.logs[-300:]

        m_pct = PROGRESS_PCT_RE.search(clean)
        if m_pct:
            job.progress = min(99, max(job.progress, int(m_pct.group(1))))
        lower = clean.lower()
        if "stage 2" in lower or "upscal" in lower:
            job.stage = "Stage 2 · Upscaling & Refine"
        elif "stage 1" in lower or "denois" in lower or "sampl" in lower:
            m_step = STEP_RE.search(clean)
            job.stage = f"Denoising {m_step.group(0)}" if m_step else "Denoising"
        elif "loading" in lower or "download" in lower or "fetching" in lower:
            job.stage = "Loading / Downloading weights"
        elif "encod" in lower:
            job.stage = "Encoding prompt / conditioning"
        elif "decod" in lower or "vae" in lower:
            job.stage = "VAE Decoding"
        elif "saving" in lower or "mux" in lower:
            job.stage = "Saving MP4"

    async def _finalize_clip(self, job: JobRecord) -> None:
        out = Path(job.output_path)  # type: ignore[arg-type]
        if not out.exists():
            return
        thumb = out.with_suffix(".jpg")
        ffmpeg = _find_ffmpeg()
        if ffmpeg:
            try:
                p = await asyncio.create_subprocess_exec(
                    ffmpeg, "-y", "-i", str(out), "-frames:v", "1", "-q:v", "3", str(thumb),
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                )
                await p.wait()
            except Exception:
                pass
        sidecar = out.with_suffix(".json")
        payload = {
            **job.meta,
            "id": out.stem,
            "filename": out.name,
            "thumb": thumb.name if thumb.exists() else None,
            "audio_path": out.with_suffix(".wav").name if out.with_suffix(".wav").exists() else None,
            "command": job.command_display,
            "created_at": job.finished_at or time.time(),
            "elapsed_sec": round((job.finished_at or time.time()) - (job.started_at or job.created_at), 1),
        }
        sidecar.write_text(json.dumps(payload, indent=2), encoding="utf-8")


# ---------------------------------------------------------------------------
# System Telemetry & Cache Scanning
# ---------------------------------------------------------------------------

def get_memory_stats() -> dict[str, Any]:
    total_bytes = 0
    used_bytes = 0
    try:
        out = subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True).strip()
        total_bytes = int(out)
    except Exception:
        total_bytes = 64 * 1024**3

    try:
        vm = subprocess.check_output(["vm_stat"], text=True)
        page_m = re.search(r"page size of (\d+) bytes", vm)
        page_size = int(page_m.group(1)) if page_m else 16384

        def _pages(label: str) -> int:
            m = re.search(rf"{re.escape(label)}:\s+(\d+)\.", vm)
            return int(m.group(1)) if m else 0

        active = _pages("Pages active")
        wired = _pages("Pages wired down")
        compressed = _pages("Pages occupied by compressor")
        used_bytes = (active + wired + compressed) * page_size
    except Exception:
        used_bytes = 0

    return {
        "total_gb": round(total_bytes / (1024**3), 1),
        "used_gb": round(used_bytes / (1024**3), 1),
    }


def _dir_size_gb(path: Path) -> float:
    total = 0
    try:
        for root, _, files in os.walk(path):
            for fn in files:
                fp = Path(root) / fn
                if not fp.is_symlink():
                    try:
                        total += fp.stat().st_size
                    except OSError:
                        pass
    except OSError:
        pass
    return round(total / (1024**3), 2)


def scan_models(settings: SettingsModel) -> dict[str, Any]:
    hf_dir = _expand(settings.hf_cache_dir)
    local_dir = _expand(settings.local_models_dir)
    lora_dir = _expand(settings.lora_dir)

    cached_repos: dict[str, Path] = {}
    if hf_dir.exists():
        for entry in hf_dir.iterdir():
            if entry.is_dir() and entry.name.startswith("models--"):
                repo_id = entry.name[len("models--"):].replace("--", "/", 1)
                cached_repos[repo_id.lower()] = entry

    models: list[dict[str, Any]] = []
    seen_repos: set[str] = set()
    for item in CURATED_MODELS:
        key = item["repo"].lower()
        seen_repos.add(key)
        cache_path = cached_repos.get(key)
        installed = cache_path is not None
        size_gb = _dir_size_gb(cache_path) if cache_path else item["est_size_gb"]
        models.append({
            **item,
            "status": "installed" if installed else "available",
            "size_gb": size_gb,
            "local_path": str(cache_path) if cache_path else None,
        })

    # Include any extra local MLX converted folders in local_models_dir
    if local_dir.exists():
        for entry in sorted(local_dir.iterdir()):
            if entry.is_dir() and not entry.name.startswith("."):
                fam = "wan" if "wan" in entry.name.lower() else "ltx"
                models.append({
                    "id": f"local-{entry.name}",
                    "name": entry.name,
                    "repo": str(entry),
                    "family": fam,
                    "precision": "local MLX",
                    "status": "installed",
                    "size_gb": _dir_size_gb(entry),
                    "tags": ["LOCAL", fam.upper()],
                    "local_path": str(entry),
                })

    # Scan LoRAs & upscalers
    loras: list[dict[str, Any]] = []
    upscalers: list[dict[str, Any]] = []
    if lora_dir.exists():
        for fp in sorted(lora_dir.glob("*.safetensors")):
            size_mb = round(fp.stat().st_size / (1024**2), 1)
            entry = {
                "name": fp.name,
                "path": str(fp),
                "size_mb": size_mb,
                "family": "wan" if "wan" in fp.name.lower() else "ltx",
            }
            if "upscal" in fp.name.lower():
                upscalers.append(entry)
            else:
                loras.append(entry)

    cache_gb = _dir_size_gb(hf_dir) if hf_dir.exists() else 0.0
    return {
        "models": models,
        "loras": loras,
        "upscalers": upscalers,
        "cache_size_gb": cache_gb,
    }


def scan_gallery(settings: SettingsModel) -> list[dict[str, Any]]:
    out_dir = _expand(settings.output_dir)
    if not out_dir.exists():
        return []
    clips: list[dict[str, Any]] = []
    for mp4 in sorted(out_dir.glob("*.mp4"), key=lambda p: p.stat().st_mtime, reverse=True):
        meta: dict[str, Any] = {}
        sidecar = mp4.with_suffix(".json")
        if sidecar.exists():
            try:
                meta = json.loads(sidecar.read_text(encoding="utf-8"))
            except Exception:
                meta = {}
        thumb = mp4.with_suffix(".jpg")
        wav = mp4.with_suffix(".wav")
        st = mp4.stat()
        clips.append({
            "id": mp4.stem,
            "filename": mp4.name,
            "path": str(mp4),
            "video_url": f"/api/media/output/{mp4.name}",
            "thumb_url": f"/api/media/output/{thumb.name}" if thumb.exists() else None,
            "audio_url": f"/api/media/output/{wav.name}" if wav.exists() else None,
            "size_mb": round(st.st_size / (1024**2), 2),
            "created_at": meta.get("created_at", st.st_mtime),
            "prompt": meta.get("prompt", mp4.stem),
            "negative_prompt": meta.get("negative_prompt", ""),
            "family": meta.get("family", "ltx"),
            "model": meta.get("model_repo") or meta.get("model_dir") or "LTX-2.3",
            "pipeline": meta.get("pipeline") or meta.get("scheduler") or "distilled",
            "width": meta.get("width", 768),
            "height": meta.get("height", 512),
            "num_frames": meta.get("num_frames", 97),
            "fps": meta.get("fps", 24),
            "seed": meta.get("seed", 42),
            "cfg_scale": meta.get("cfg_scale", 3.0),
            "audio": meta.get("audio", False),
            "tiling": meta.get("tiling", "auto"),
            "command": meta.get("command", ""),
            "meta": meta,
        })
    return clips


# ---------------------------------------------------------------------------
# FastAPI Application
# ---------------------------------------------------------------------------

from contextlib import asynccontextmanager

@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_directories(load_settings())
    manager.start()
    yield

app = FastAPI(title="mlx-video Studio", version="0.1.0", lifespan=lifespan)
manager = JobManager()


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.get("/api/health")
async def api_health() -> dict[str, Any]:
    return {"ok": True, "service": "mlx-video-studio"}


@app.get("/api/system")
async def api_system() -> dict[str, Any]:
    settings = load_settings()
    mem = get_memory_stats()
    mlx_ver = "unknown"
    metal = False
    torch_ok = False
    try:
        import mlx.core as mx  # type: ignore

        mlx_ver = mx.__version__
        metal = bool(mx.metal.is_available())
    except Exception:
        pass
    try:
        import importlib.util

        torch_ok = importlib.util.find_spec("torch") is not None
    except Exception:
        pass
    ffmpeg_ver = "not found"
    ffmpeg_bin = _find_ffmpeg()
    if ffmpeg_bin:
        try:
            first = subprocess.check_output([ffmpeg_bin, "-version"], text=True).splitlines()[0]
            ffmpeg_ver = first.split()[2] if len(first.split()) > 2 else first
        except Exception:
            ffmpeg_ver = "installed"

    return {
        "memory": mem,
        "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "python_path": settings.python_path,
        "mlx_version": mlx_ver,
        "metal_available": metal,
        "torch_installed": torch_ok,
        "ffmpeg_version": ffmpeg_ver,
        "active_job_id": manager.active_job_id,
    }


@app.get("/api/settings")
async def api_get_settings() -> dict[str, Any]:
    return load_settings().model_dump()


@app.post("/api/settings")
async def api_save_settings(payload: SettingsModel) -> dict[str, Any]:
    saved = save_settings(payload)
    return saved.model_dump()


@app.get("/api/ui-state")
async def api_get_ui_state() -> dict[str, Any]:
    if UI_STATE_FILE.exists():
        try:
            data = json.loads(UI_STATE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


@app.post("/api/ui-state")
async def api_save_ui_state(request: Request) -> dict[str, Any]:
    raw = await request.body()
    if len(raw) > 64 * 1024:
        raise HTTPException(status_code=413, detail="UI state payload too large")
    try:
        data = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid JSON: {exc}")
    if not isinstance(data, dict):
        raise HTTPException(status_code=400, detail="UI state must be a JSON object")
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    tmp = UI_STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(UI_STATE_FILE)
    return {"saved": True}


@app.get("/api/models")
async def api_models() -> dict[str, Any]:
    return scan_models(load_settings())


@app.post("/api/models/delete")
async def api_delete_model(req: DeleteModelRequest) -> dict[str, Any]:
    settings = load_settings()
    hf_dir = _expand(settings.hf_cache_dir)
    local_dir = _expand(settings.local_models_dir)
    target = _expand(req.local_path)

    is_hf_child = target.parent == hf_dir and target.name.startswith("models--")
    is_local_child = target.parent == local_dir and not target.name.startswith(".")
    if not (is_hf_child or is_local_child):
        raise HTTPException(status_code=403, detail="Only direct model folders inside HF cache or local_models_dir can be deleted")
    if not target.is_dir():
        raise HTTPException(status_code=404, detail="Model folder not found")

    shutil.rmtree(target)
    return {"deleted": str(target)}


@app.delete("/api/loras/{filename}")
async def api_delete_lora(filename: str) -> dict[str, Any]:
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    if Path(filename).suffix.lower() not in ALLOWED_LORA_EXTS:
        raise HTTPException(status_code=400, detail="Only .safetensors files can be deleted here")
    settings = load_settings()
    lora_dir = _expand(settings.lora_dir)
    target = (lora_dir / filename).resolve()
    if not _is_within(target, [lora_dir]) or not target.is_file():
        raise HTTPException(status_code=404, detail="LoRA file not found")
    target.unlink()
    return {"deleted": filename}


def _parse_civitai_source(raw: str) -> tuple[str, str, str]:
    """Parse a civitai.com / civitai.red URL or numeric ID safely (allowlisted hosts only)."""
    from urllib.parse import parse_qs, urlparse

    s = raw.strip()
    if s.isdigit():
        return ("civitai.com", "auto", s)

    parsed = urlparse(s)
    host = (parsed.hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    if host not in ("civitai.com", "civitai.red"):
        raise ValueError("Only civitai.com and civitai.red URLs (or numeric model/version IDs) are supported.")

    qs = parse_qs(parsed.query)
    if "modelVersionId" in qs and qs["modelVersionId"][0].isdigit():
        return (host, "version", qs["modelVersionId"][0])

    m_dl = re.search(r"/api/download/models/(\d+)", parsed.path)
    if m_dl:
        return (host, "version", m_dl.group(1))

    m_mod = re.search(r"/models/(\d+)", parsed.path)
    if m_mod:
        return (host, "model", m_mod.group(1))

    raise ValueError("Could not extract Civitai model or version ID from URL.")


@app.post("/api/loras/pull-civitai")
async def api_pull_civitai_lora(req: CivitaiPullRequest) -> dict[str, Any]:
    try:
        host, kind, cid = _parse_civitai_source(req.source)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    settings = load_settings()
    ensure_directories(settings)
    lora_dir = str(_expand(settings.lora_dir))

    # Inline Python downloader executed with explicit argv (never shell=True).
    # Supports both model IDs and version IDs, civitai.com / civitai.red fallback,
    # direct .safetensors files, and .zip packs (extracting .safetensors safely).
    downloader = r"""
import json, os, re, sys, urllib.error, urllib.request, zipfile
from pathlib import Path
from urllib.parse import urlparse

host, kind, cid, out_dir = sys.argv[1:5]
token = os.environ.get("CIVITAI_API_KEY", "").strip()
headers = {"User-Agent": "mlx-video-studio/0.1"}
if token:
    headers["Authorization"] = f"Bearer {token}"

class SafeAuthRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, hdrs, newurl):
        new_req = super().redirect_request(req, fp, code, msg, hdrs, newurl)
        if new_req is not None and urlparse(req.full_url).hostname != urlparse(newurl).hostname:
            new_req.headers.pop("Authorization", None)
            new_req.unredirected_hdrs.pop("Authorization", None)
        return new_req

opener = urllib.request.build_opener(SafeAuthRedirect())

def fetch_json(url):
    req = urllib.request.Request(url, headers=headers)
    with opener.open(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))

def resolve_version(start_host, start_kind, target_id):
    hosts = [start_host, "civitai.red" if start_host == "civitai.com" else "civitai.com"]
    kinds = ["version", "model"] if start_kind == "auto" else [start_kind]
    last_err = None
    for h in hosts:
        for k in kinds:
            url = f"https://{h}/api/v1/model-versions/{target_id}" if k == "version" else f"https://{h}/api/v1/models/{target_id}"
            try:
                data = fetch_json(url)
                if k == "model":
                    versions = data.get("modelVersions") or []
                    if not versions:
                        raise SystemExit("No model versions found on Civitai.")
                    return h, versions[0]
                return h, data
            except urllib.error.HTTPError as e:
                last_err = f"HTTP {e.code} from {h}"
                if e.code in (401, 403):
                    raise SystemExit(f"HTTP {e.code} ({h}): this model requires a Civitai API Key — add it in Settings -> Paths & Storage -> API Keys.")
                if e.code == 404:
                    continue
                raise
    raise SystemExit(f"Could not find Civitai ID {target_id} ({last_err or '404 Not Found'}).")

resolved_host, ver = resolve_version(host, kind, cid)
files = ver.get("files") or []
chosen = (
    next((f for f in files if str(f.get("name", "")).lower().endswith(".safetensors")), None)
    or next((f for f in files if str(f.get("name", "")).lower().endswith(".zip")), None)
    or (files[0] if files else None)
)
if not chosen:
    raise SystemExit("No downloadable files found in this Civitai model version.")

dl_url = chosen.get("downloadUrl") or f"https://{resolved_host}/api/download/models/{ver['id']}"
raw_name = Path(chosen.get("name") or f"civitai_{ver['id']}.safetensors").name
safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", raw_name)
is_zip = safe_name.lower().endswith(".zip")
if not is_zip and not safe_name.lower().endswith(".safetensors"):
    raise SystemExit(f"Unsupported file format in Civitai version: {raw_name}")

dest_dir = Path(out_dir)
tmp = dest_dir / f".{safe_name}.part"
print(f"Downloading {safe_name} from {resolved_host}...", flush=True)

dl_req = urllib.request.Request(dl_url, headers=headers)
try:
    with opener.open(dl_req, timeout=180) as resp:
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        last_pct = -1
        with tmp.open("wb") as out:
            while True:
                chunk = resp.read(1024 * 512)
                if not chunk:
                    break
                out.write(chunk)
                done += len(chunk)
                if total > 0:
                    pct = int(done * 100 / total)
                    if pct != last_pct and (pct % 2 == 0 or pct == 100):
                        last_pct = pct
                        print(f"{pct}%| {done / (1024**2):.1f}/{total / (1024**2):.1f} MB", flush=True)
except urllib.error.HTTPError as e:
    tmp.unlink(missing_ok=True)
    if e.code in (401, 403):
        raise SystemExit(f"HTTP {e.code}: download requires a Civitai API Key (set it in Settings -> API Keys).")
    raise

if is_zip:
    extracted = []
    with zipfile.ZipFile(tmp, "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            member_name = Path(info.filename).name
            if not member_name.lower().endswith(".safetensors"):
                continue
            clean_member = re.sub(r"[^A-Za-z0-9._-]+", "_", member_name)
            target = (dest_dir / clean_member).resolve()
            if not target.is_relative_to(dest_dir.resolve()):
                continue
            with zf.open(info, "r") as src_f, target.open("wb") as dst_f:
                while True:
                    buf = src_f.read(1024 * 512)
                    if not buf:
                        break
                    dst_f.write(buf)
            extracted.append(clean_member)
    tmp.unlink(missing_ok=True)
    if not extracted:
        raise SystemExit("ZIP archive did not contain any .safetensors files.")
    print(f"Extracted {len(extracted)} LoRA(s): {', '.join(extracted)}", flush=True)
else:
    dest = dest_dir / safe_name
    tmp.replace(dest)
    print(f"Saved LoRA to {dest}", flush=True)
"""
    cmd = [settings.python_path, "-c", downloader, host, kind, cid, lora_dir]
    job = JobRecord(
        id=uuid.uuid4().hex[:10],
        kind="pull",
        title=f"Civitai LoRA ({host} #{cid})",
        command=cmd,
        command_display=f"civitai download https://{host}/{kind}/{cid}",
        meta={"host": host, "kind": kind, "id": cid},
    )
    await manager.enqueue(job)
    return job.to_dict()


# ---------------------------------------------------------------------------
# Prompt Templates Persistence
# ---------------------------------------------------------------------------

def _load_prompts() -> list[dict[str, Any]]:
    if PROMPTS_FILE.exists():
        try:
            data = json.loads(PROMPTS_FILE.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return data
        except Exception:
            pass
    return []


def _save_prompts(items: list[dict[str, Any]]) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    tmp = PROMPTS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(PROMPTS_FILE)


@app.get("/api/prompts")
async def api_list_prompts() -> dict[str, Any]:
    return {"prompts": _load_prompts()}


@app.post("/api/prompts")
async def api_create_prompt(req: PromptTemplateCreate) -> dict[str, Any]:
    items = _load_prompts()
    item = {
        "id": uuid.uuid4().hex[:10],
        "title": req.title.strip(),
        "prompt": req.prompt.strip(),
        "negative_prompt": req.negative_prompt.strip(),
        "created_at": time.time(),
    }
    items.insert(0, item)
    _save_prompts(items[:200])
    return item


@app.delete("/api/prompts/{prompt_id}")
async def api_delete_prompt(prompt_id: str) -> dict[str, Any]:
    items = _load_prompts()
    new_items = [p for p in items if p.get("id") != prompt_id]
    if len(new_items) == len(items):
        raise HTTPException(status_code=404, detail="Prompt template not found")
    _save_prompts(new_items)
    return {"deleted": prompt_id}


@app.post("/api/models/pull")
async def api_pull_model(req: PullModelRequest) -> dict[str, Any]:
    settings = load_settings()
    code = (
        "import sys; from huggingface_hub import snapshot_download; "
        "p = snapshot_download(repo_id=sys.argv[1]); print('Downloaded to:', p)"
    )
    cmd = [settings.python_path, "-c", code, req.repo_id]
    job = JobRecord(
        id=uuid.uuid4().hex[:10],
        kind="pull",
        title=f"Pull {req.repo_id}",
        command=cmd,
        command_display=f"huggingface-cli download {shlex.quote(req.repo_id)}",
        meta={"repo_id": req.repo_id},
    )
    await manager.enqueue(job)
    return job.to_dict()


@app.post("/api/uploads")
async def api_upload(
    kind: Literal["image", "audio", "lora"] = Form(...),
    file: UploadFile = File(...),
) -> dict[str, Any]:
    settings = load_settings()
    ensure_directories(settings)
    raw_name = Path(file.filename or "upload.bin").name
    ext = Path(raw_name).suffix.lower()

    if kind == "image":
        allowed, max_bytes = ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES
        dest_dir = _expand(settings.output_dir) / "_uploads"
    elif kind == "audio":
        allowed, max_bytes = ALLOWED_AUDIO_EXTS, MAX_AUDIO_BYTES
        dest_dir = _expand(settings.output_dir) / "_uploads"
    else:
        allowed, max_bytes = ALLOWED_LORA_EXTS, 4 * 1024**3
        dest_dir = _expand(settings.lora_dir)

    if ext not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported file type '{ext}'. Allowed: {sorted(allowed)}")

    safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(raw_name).stem).strip("._") or "file"
    dest_name = f"{safe_stem}_{uuid.uuid4().hex[:6]}{ext}" if kind != "lora" else f"{safe_stem}{ext}"
    dest = (dest_dir / dest_name).resolve()
    if not _is_within(dest, [dest_dir]):
        raise HTTPException(status_code=400, detail="Invalid upload destination")

    written = 0
    with dest.open("wb") as out:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            written += len(chunk)
            if written > max_bytes:
                out.close()
                dest.unlink(missing_ok=True)
                raise HTTPException(status_code=413, detail="Uploaded file exceeds size limit")
            out.write(chunk)

    url = f"/api/media/upload/{dest.name}" if kind != "lora" else None
    return {
        "filename": dest.name,
        "path": str(dest),
        "url": url,
        "size_bytes": written,
        "kind": kind,
    }


@app.post("/api/cli-preview")
async def api_cli_preview(req: GenerateRequest) -> dict[str, Any]:
    settings = load_settings()
    out = _expand(settings.output_dir) / f"mlx_{req.family}_seed{req.seed}.mp4"
    cmd = build_generate_cmd(req, settings, out)
    return {"command": format_cli(cmd), "argv": cmd}


@app.post("/api/jobs/generate")
async def api_create_generate_job(req: GenerateRequest) -> dict[str, Any]:
    settings = load_settings()
    ensure_directories(settings)
    if req.family == "wan":
        model_dir = _expand(req.model_dir) if req.model_dir.strip() else None
        if not model_dir or not model_dir.is_dir():
            raise HTTPException(
                status_code=400,
                detail="Wan models require a local converted MLX directory in --model-dir. Use Models & LoRA → Convert & Quantize first.",
            )
    if req.mode == "a2v" and not req.audio_file:
        raise HTTPException(status_code=400, detail="A2V mode requires an attached audio file (--audio-file).")
    stamp = time.strftime("%Y%m%d_%H%M%S")
    tag = "ltx" if req.family == "ltx" else "wan"
    out_path = _expand(settings.output_dir) / f"{stamp}_{tag}_s{req.seed}.mp4"
    cmd = build_generate_cmd(req, settings, out_path)
    job = JobRecord(
        id=uuid.uuid4().hex[:10],
        kind="generate",
        title=f"{req.model_repo.split('/')[-1]} · {req.width}×{req.height} · {req.num_frames}f",
        command=cmd,
        command_display=format_cli(cmd),
        output_path=str(out_path),
        meta=req.model_dump(),
    )
    await manager.enqueue(job)
    return job.to_dict()


@app.post("/api/jobs/convert")
async def api_create_convert_job(req: ConvertRequest) -> dict[str, Any]:
    settings = load_settings()
    cmd = build_convert_cmd(req, settings)
    job = JobRecord(
        id=uuid.uuid4().hex[:10],
        kind="convert",
        title=f"Convert {req.family.upper()} ({req.bits}-bit)" if req.quantize else f"Convert {req.family.upper()}",
        command=cmd,
        command_display=format_cli(cmd),
        output_path=req.output_dir,
        meta=req.model_dump(),
    )
    await manager.enqueue(job)
    return job.to_dict()


@app.get("/api/jobs")
async def api_list_jobs() -> dict[str, Any]:
    return {"jobs": manager.list_jobs(), "active_job_id": manager.active_job_id}


@app.post("/api/jobs/clear")
async def api_clear_jobs() -> dict[str, Any]:
    cleared = await manager.clear_finished()
    return {"cleared": cleared, "jobs": manager.list_jobs()}


@app.post("/api/jobs/{job_id}/cancel")
async def api_cancel_job(job_id: str) -> dict[str, Any]:
    ok = await manager.cancel(job_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Job not found or already finished")
    return {"cancelled": True, "id": job_id}


@app.get("/api/jobs/stream")
async def api_jobs_stream(request: Request) -> StreamingResponse:
    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
    manager.subscribers.append(q)

    async def event_gen():
        try:
            init_payload = json.dumps({"jobs": manager.list_jobs()})
            yield f"event: init\ndata: {init_payload}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield f"event: {msg['event']}\ndata: {json.dumps(msg['data'])}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            if q in manager.subscribers:
                manager.subscribers.remove(q)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@app.get("/api/gallery")
async def api_gallery() -> dict[str, Any]:
    return {"clips": scan_gallery(load_settings())}


@app.delete("/api/gallery/{clip_id}")
async def api_delete_clip(clip_id: str) -> dict[str, Any]:
    if not clip_id or "/" in clip_id or "\\" in clip_id or ".." in clip_id:
        raise HTTPException(status_code=400, detail="Invalid clip ID")
    settings = load_settings()
    out_dir = _expand(settings.output_dir)
    mp4 = (out_dir / f"{clip_id}.mp4").resolve()
    if not _is_within(mp4, [out_dir]) or not mp4.is_file():
        raise HTTPException(status_code=404, detail="Clip not found")
    removed: list[str] = []
    for ext in (".mp4", ".json", ".jpg", ".wav"):
        candidate = (out_dir / f"{clip_id}{ext}").resolve()
        if _is_within(candidate, [out_dir]) and candidate.is_file():
            candidate.unlink()
            removed.append(candidate.name)
    return {"deleted": clip_id, "removed_files": removed}


@app.get("/api/media/{bucket}/{filename}")
async def api_media(bucket: Literal["output", "upload"], filename: str) -> FileResponse:
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    settings = load_settings()
    base = _expand(settings.output_dir)
    target_dir = base if bucket == "output" else (base / "_uploads")
    target = (target_dir / filename).resolve()
    if not _is_within(target, [target_dir]) or not target.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(target)


@app.post("/api/reveal")
async def api_reveal(req: RevealRequest) -> dict[str, Any]:
    settings = load_settings()
    allowed_roots = [
        _expand(settings.output_dir),
        _expand(settings.lora_dir),
        _expand(settings.local_models_dir),
        _expand(settings.hf_cache_dir),
    ]
    target = _expand(req.path)
    if not _is_within(target, allowed_roots) or not target.exists():
        raise HTTPException(status_code=403, detail="Path outside allowed studio directories or missing")
    if sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(target)])
    return {"revealed": str(target)}


@app.post("/api/shutdown")
async def api_shutdown() -> JSONResponse:
    loop = asyncio.get_running_loop()
    loop.call_later(0.3, lambda: os.kill(os.getpid(), signal.SIGTERM))
    return JSONResponse({"shutting_down": True})


# Serve static frontend
if STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")


def main() -> None:
    import argparse
    import uvicorn

    parser = argparse.ArgumentParser(description="Run mlx-video Studio local web server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8742, help="Bind port (default: 8742)")
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
