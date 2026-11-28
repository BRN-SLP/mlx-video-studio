// mlx-video Studio — Live Frontend Client

const ASPECT_PRESETS = {
  "1:2":  { small: [320, 640], normal: [448, 896], large: [640, 1280] },
  "9:16": { small: [384, 640], normal: [512, 896], large: [704, 1280] },
  "2:3":  { small: [384, 576], normal: [512, 768], large: [768, 1152] },
  "3:4":  { small: [384, 512], normal: [576, 768], large: [768, 1024] },
  "4:5":  { small: [512, 640], normal: [640, 832], large: [768, 960] },
  "1:1":  { small: [512, 512], normal: [768, 768], large: [1024, 1024] },
  "5:4":  { small: [640, 512], normal: [832, 640], large: [960, 768] },
  "4:3":  { small: [512, 384], normal: [768, 576], large: [1024, 768] },
  "3:2":  { small: [576, 384], normal: [768, 512], large: [1152, 768] },
  "16:9": { small: [640, 384], normal: [896, 512], large: [1280, 704] },
  "2:1":  { small: [640, 320], normal: [896, 448], large: [1280, 640] },
};

const state = {
  view: "studio",
  mode: "t2v",
  subtab: "basic",
  family: "ltx",
  pipeline: "distilled",
  scheduler: "unipc",
  aspect: "16:9",
  sizeTier: "normal",
  width: 896,
  height: 512,
  customSize: false,
  frames: 97,
  fps: 24,
  steps: 30,
  trim: 0,
  startImagePath: null,
  endImagePath: null,
  audioFilePath: null,
  ltxLoraAttachedName: null,
  wanLoras: [],
  prompts: [],
  settings: null,
  system: null,
  modelsData: { models: [], loras: [], upscalers: [], cache_size_gb: 0 },
  modelFilter: "all",
  clips: [],
  selectedClipId: null,
  activeStudioClipId: null,
  stageCleared: false,
  jobs: [],
  convertFamily: "wan",
  qBits: 4,
  qGroup: 64,
  ltxVariant: "distilled",
};

function getActiveResolution() {
  return [state.width, state.height];
}

function applyAspectPreset(aspect, tier) {
  state.aspect = aspect;
  state.sizeTier = tier;
  state.customSize = false;
  const row = ASPECT_PRESETS[aspect] || ASPECT_PRESETS["16:9"];
  const [w, h] = row[tier] || row.normal;
  state.width = w;
  state.height = h;
  syncAspectControls();
  updateVideoPill();
}

function formatSizeMb(mb) {
  if (mb >= 1000) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb} MB`;
}

function fileBasename(p) {
  if (!p) return "";
  return p.split("/").pop() || p;
}

const $ = id => document.getElementById(id);

let toastTimer;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || JSON.stringify(body);
    } catch (_) {}
    throw new Error(detail);
  }
  return res.json();
}

function renderWaveform(containerId, count, cursorIdx) {
  const el = $(containerId);
  if (!el) return;
  const heights = [18, 34, 52, 26, 74, 92, 48, 30, 66, 84, 42, 22, 58, 78, 36, 28, 64, 96, 54, 40, 70, 44, 24, 50];
  el.innerHTML = "";
  for (let i = 0; i < count; i++) {
    const bar = document.createElement("span");
    bar.style.height = `${Math.max(16, heights[i % heights.length])}%`;
    if (cursorIdx !== undefined) {
      if (i === cursorIdx) bar.classList.add("cursor");
      else if (i < cursorIdx) bar.classList.add("played");
    }
    el.appendChild(bar);
  }
}

// ---------------------------------------------------------------------------
// Navigation & Layout Controls
// ---------------------------------------------------------------------------

function switchView(viewName) {
  state.view = viewName;
  document.querySelectorAll(".top-nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === viewName));
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === `view-${viewName}`));
  if (viewName === "models") loadModels();
  if (viewName === "gallery") loadGallery();
}

function switchMode(mode) {
  state.mode = mode;
  document.querySelectorAll(".mode-tab").forEach(t => t.classList.toggle("active", t.dataset.mode === mode));
  $("audioCondSection").style.display = mode === "a2v" ? "flex" : "none";
  $("imageCondSection").style.display = mode === "t2v" ? "none" : "flex";
  $("imageCondTitle").textContent = mode === "a2v" ? "Keyframes (Optional)" : "Start Frame";
  updateVideoPill();
}

function switchSubtab(subtab) {
  state.subtab = subtab;
  document.querySelectorAll(".sub-tab").forEach(t => t.classList.toggle("active", t.dataset.subtab === subtab));
  document.querySelectorAll(".studio-inspector .inspector-pane").forEach(p => p.classList.toggle("active", p.id === `pane-${subtab}`));
  if (subtab === "guidance") {
    $("negPromptRow").classList.add("visible");
    $("negToggleChip").classList.add("active");
  }
}

function applyModelFamily() {
  const sel = $("modelSelect");
  const opt = sel.options[sel.selectedIndex];
  const fam = opt.dataset.family || "ltx";
  state.family = fam;
  if (fam === "wan" && opt.dataset.localPath) {
    $("wanModelDir").value = opt.dataset.localPath;
  }

  if (opt.dataset.pipeline) {
    state.pipeline = opt.dataset.pipeline;
    document.querySelectorAll('[data-segmented="pipeline"] .seg-btn').forEach(b => {
      b.classList.toggle("active", b.dataset.val === state.pipeline);
    });
  }

  $("modelPrecisionHint").textContent = fam === "wan" ? "MLX · WAN" : "MLX · LTX-2";
  $("guidanceFamilyTag").textContent = fam === "wan" ? "WAN 2.1 / 2.2" : "LTX-2 / 2.3";
  $("addWanLoraBtn").style.display = fam === "wan" ? "inline-flex" : "none";

  document.querySelectorAll(".ltx-only").forEach(el => {
    el.style.display = fam === "ltx" ? "" : "none";
  });
  document.querySelectorAll(".wan-only").forEach(el => {
    el.style.display = fam === "wan" ? (el.classList.contains("field-row") ? "grid" : "flex") : "none";
  });

  // Preserve upload-card visibility states across family switches
  if (fam === "ltx") {
    const hasEnd = Boolean(state.endImagePath);
    $("endFrameCard").style.display = hasEnd ? "block" : "none";
    $("endImgStrengthWrap").style.display = hasEnd ? "flex" : "none";
    $("endFrameUploadBtn").style.display = hasEnd ? "none" : "flex";
    $("imgFrameIdxField").style.display = hasEnd ? "none" : "flex";
  }

  if (fam === "wan") {
    state.frames = 81;
    applyAspectPreset("16:9", "large");
  } else {
    state.frames = 97;
    applyAspectPreset("3:2", "normal");
  }
  updateFrameLabel();
  updateVideoPill();
}

function syncAspectControls() {
  document.querySelectorAll("#aspectGrid .aspect-btn").forEach(b => {
    b.classList.toggle("active", !state.customSize && b.dataset.aspect === state.aspect);
  });
  document.querySelectorAll('[data-segmented="sizeTier"] .seg-btn').forEach(b => {
    b.classList.toggle("active", !state.customSize && b.dataset.val === state.sizeTier);
  });
  if ($("widthSlider")) $("widthSlider").value = String(state.width);
  if ($("heightSlider")) $("heightSlider").value = String(state.height);
  const wDisp = document.querySelector('[data-display="widthSlider"]');
  const hDisp = document.querySelector('[data-display="heightSlider"]');
  if (wDisp) wDisp.textContent = String(state.width);
  if (hDisp) hDisp.textContent = String(state.height);
  $("resolutionReadout").textContent = `${state.width} × ${state.height}${state.customSize ? " · custom" : " · ÷64"}`;
}

function updateFrameLabel() {
  const sec = (state.frames / state.fps).toFixed(1);
  $("framesVal").textContent = `${state.frames}f · ${sec}s`;
  $("fpsVal").textContent = String(state.fps);
  $("totalFramesCounter").textContent = String(state.frames).padStart(3, "0");
}

function updateVideoPill() {
  const [w, h] = getActiveResolution();
  const modelLabel = $("modelSelect").options[$("modelSelect").selectedIndex]?.text || "LTX-2.3";
  const audioTag = (state.mode === "a2v" || (state.family === "ltx" && $("audioToggle").checked)) ? " · AUDIO" : "";
  $("videoPillText").textContent = `${w}×${h} · ${state.fps}fps · ${modelLabel}${audioTag}`;
}

function buildGeneratePayload() {
  const [w, h] = getActiveResolution();
  return {
    family: state.family,
    mode: state.mode,
    model_repo: $("modelSelect").value,
    model_dir: $("wanModelDir").value.trim(),
    prompt: $("promptTextarea").value.trim(),
    negative_prompt: $("negPromptInput").value.trim(),
    no_negative_prompt: $("noNegToggle").checked,
    width: w,
    height: h,
    num_frames: state.frames,
    fps: state.fps,
    seed: Number($("seedInput").value) || 42,
    steps: state.steps,
    image: state.startImagePath,
    image_strength: Number($("imageStrength").value),
    image_frame_idx: Number($("imageFrameIdx").value) || 0,
    end_image: state.endImagePath,
    end_image_strength: state.endImagePath ? Number($("endImageStrength").value) : null,
    audio: $("audioToggle").checked,
    audio_file: state.audioFilePath,
    audio_start_time: Number($("audioStartTime").value) || 0.0,
    export_separate_audio: $("exportWavToggle").checked,
    pipeline: state.pipeline,
    cfg_scale: Number($("cfgScale").value),
    audio_cfg_scale: Number($("audioCfg").value),
    cfg_rescale: Number($("cfgRescale").value),
    apg: $("apgToggle").checked,
    apg_eta: Number($("apgEta").value),
    apg_norm_threshold: Number($("apgNorm").value) || 0.0,
    stg_scale: Number($("stgScale").value),
    stg_blocks: $("stgBlocks").value.trim(),
    modality_scale: Number($("modalityScale").value) || 3.0,
    enhance_prompt: $("gemmaToggle").checked,
    max_tokens: Number($("gemmaTokens").value) || 512,
    temperature: Number($("gemmaTemp").value) || 0.7,
    lora_path: $("ltxLoraPath").value.trim() || null,
    lora_strength: Number($("ltxLoraStrength").value) || 1.0,
    lora_strength_stage_1: Number($("loraS1").value) || 0.25,
    lora_strength_stage_2: Number($("loraS2").value) || 0.5,
    spatial_upscaler: $("upscalerSelect").value,
    stream: $("streamToggle").checked,
    save_frames: $("saveFramesToggle").checked,
    scheduler: state.scheduler,
    guide_scale: $("wanGuidePair").value.trim(),
    shift: $("wanShift").value ? Number($("wanShift").value) : null,
    trim_first_frames: state.trim,
    loras: state.wanLoras,
    tiling: $("tilingSelect").value,
    no_compile: $("noCompileLocal").checked,
  };
}

// ---------------------------------------------------------------------------
// File Uploads
// ---------------------------------------------------------------------------

async function uploadFile(kind, file) {
  const fd = new FormData();
  fd.append("kind", kind);
  fd.append("file", file);
  return api("/api/uploads", { method: "POST", body: fd });
}

// ---------------------------------------------------------------------------
// Real Video Player
// ---------------------------------------------------------------------------

function loadClipIntoStudio(clip) {
  state.activeStudioClipId = clip.id;
  state.stageCleared = false;
  const video = $("studioVideo");
  $("emptyStage").style.display = "none";
  video.style.display = "block";
  video.src = clip.video_url;
  video.load();
  $("exportMp4Link").href = clip.video_url;
  $("exportMp4Link").download = clip.filename;
  $("exportMp4Link").style.display = "inline-flex";
  $("totalFramesCounter").textContent = String(clip.num_frames || 97).padStart(3, "0");
  renderRecentTakes();
  scheduleSaveUiState();
}

function clearStagePreview() {
  state.activeStudioClipId = null;
  state.stageCleared = true;
  const video = $("studioVideo");
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.style.display = "none";
  $("emptyStage").style.display = "flex";
  $("exportMp4Link").style.display = "none";
  $("scrubberFill").style.width = "0%";
  $("scrubberThumb").style.left = "0%";
  $("curFrameCounter").textContent = "000";
  renderRecentTakes();
  scheduleSaveUiState();
}

async function clearOldRuns(alsoClearStage = false) {
  try {
    await api("/api/jobs/clear", { method: "POST" });
  } catch (_) {}
  const hasActive = state.jobs.some(j => j.status === "running");
  if (!hasActive) {
    $("logDrawerTitle").textContent = "MLX Output Log";
    $("logDrawerBody").textContent = "No active job output yet.";
    if (alsoClearStage) $("logDrawer").classList.remove("open");
  }
  if (alsoClearStage) clearStagePreview();
  showToast(alsoClearStage ? "Stage and old runs cleared" : "Old run logs cleared");
}

async function deleteClip(clip) {
  if (!clip) return;
  if (!window.confirm(`Delete "${clip.filename}" from disk?`)) return;
  try {
    await api(`/api/gallery/${encodeURIComponent(clip.id)}`, { method: "DELETE" });
    if (state.activeStudioClipId === clip.id) {
      clearStagePreview();
    }
    if (state.selectedClipId === clip.id) {
      state.selectedClipId = null;
    }
    await loadGallery();
    showToast(`Deleted ${clip.filename}`);
  } catch (err) {
    showToast(`Delete failed: ${err.message}`);
  }
}

function wireVideoPlayer() {
  const video = $("studioVideo");
  $("playBtn").onclick = () => {
    if (!video.src) return;
    if (video.paused) video.play();
    else video.pause();
  };

  video.onplay = () => {
    $("playIcon").innerHTML = '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
  };
  video.onpause = () => {
    $("playIcon").innerHTML = '<polygon points="6 4 20 12 6 20 6 4"/>';
  };
  video.ontimeupdate = () => {
    if (!video.duration) return;
    const pct = (video.currentTime / video.duration) * 100;
    $("scrubberFill").style.width = `${pct}%`;
    $("scrubberThumb").style.left = `${pct}%`;
    const curFrame = Math.round(video.currentTime * (state.fps || 24));
    $("curFrameCounter").textContent = String(curFrame).padStart(3, "0");
  };

  $("scrubberTrack").onclick = e => {
    if (!video.duration) return;
    const rect = $("scrubberTrack").getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    video.currentTime = ratio * video.duration;
  };

  $("muteBtn").onclick = () => {
    video.muted = !video.muted;
    showToast(video.muted ? "Audio muted" : "Audio unmuted");
  };
}

// ---------------------------------------------------------------------------
// System Telemetry, Models, Gallery, Jobs SSE
// ---------------------------------------------------------------------------

async function pollSystem() {
  try {
    const sys = await api("/api/system");
    state.system = sys;
    const { used_gb, total_gb } = sys.memory;
    $("memoryText").textContent = `MLX · ${used_gb} / ${total_gb} GB`;
    const warn = state.settings?.memory_warning_gb || 52;
    $("memoryDot").classList.toggle("amber", used_gb >= warn);
    $("statusRuntime").textContent = `mlx ${sys.mlx_version} · Python ${sys.python} · FFmpeg ${sys.ffmpeg_version}`;
    $("settingsMlxBadge").textContent = sys.metal_available ? `● MLX ${sys.mlx_version} · Metal` : `MLX ${sys.mlx_version}`;

    const rt = $("runtimeInfoTable");
    rt.innerHTML = "";
    [
      ["MLX Version", `${sys.mlx_version} (${sys.metal_available ? "Metal GPU" : "CPU"})`],
      ["Python", sys.python],
      ["FFmpeg", sys.ffmpeg_version],
      ["Unified Memory", `${used_gb} / ${total_gb} GB`],
      ["PyTorch (Wan Convert)", sys.torch_installed ? "Installed" : "Not installed (optional)"],
      ["Interface", "UI by BRN.SLP"],
    ].forEach(([k, v]) => {
      const row = document.createElement("div");
      row.className = "kv-row";
      const ke = document.createElement("span"); ke.className = "kv-key"; ke.textContent = k;
      const ve = document.createElement("span"); ve.className = "kv-val"; ve.textContent = v;
      row.append(ke, ve);
      rt.appendChild(row);
    });
  } catch (_) {}
}

async function loadSettings() {
  const s = await api("/api/settings");
  state.settings = s;
  $("setPythonPath").value = s.python_path;
  $("setHfCache").value = s.hf_cache_dir;
  $("setOutputDir").value = s.output_dir;
  $("setLoraDir").value = s.lora_dir;
  $("setCivitaiKey").value = s.civitai_api_key || "";
  $("setTextEncoder").value = s.text_encoder_repo || "";
  $("setMaxTokens").value = s.default_max_tokens;
  $("setTemp").value = s.default_temperature;
  $("setMemLimit").value = s.memory_warning_gb;
  document.querySelector('[data-display="setMemLimit"]').textContent = `${s.memory_warning_gb} GB`;
  if ($("setQueueDelay")) $("setQueueDelay").value = s.queue_delay_sec ?? 5;
  $("setVerbose").checked = s.verbose;
  $("setDebugLatents").checked = s.debug_latents;
  $("setNoCompile").checked = s.no_compile;
  $("emptyOutDir").textContent = s.output_dir;
}

async function loadModels() {
  try {
    state.modelsData = await api("/api/models");
    const sel = $("modelSelect");
    (state.modelsData.models || []).forEach(m => {
      if (m.status === "installed" && ![...sel.options].some(o => o.value === m.repo)) {
        const opt = document.createElement("option");
        opt.value = m.repo;
        opt.dataset.family = m.family;
        if (m.local_path) opt.dataset.localPath = m.local_path;
        opt.textContent = m.name;
        sel.appendChild(opt);
      }
    });
    renderModels();
    renderLorasAndUpscalers();
  } catch (err) {
    showToast(`Failed to scan models: ${err.message}`);
  }
}

function renderModels() {
  const list = $("modelsList");
  list.innerHTML = "";
  const items = state.modelsData.models.filter(m => {
    if (state.modelFilter === "all") return true;
    if (state.modelFilter === "installed") return m.status === "installed";
    return m.family === state.modelFilter;
  });

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty-stage";
    empty.style.margin = "40px auto";
    empty.innerHTML = `<div class="empty-stage-title">No models in this filter</div><div class="empty-stage-sub">Pull a Hugging Face model above or convert a local checkpoint.</div>`;
    list.appendChild(empty);
    return;
  }

  items.forEach(m => {
    const row = document.createElement("div");
    row.className = "model-row";

    const info = document.createElement("div");
    info.className = "model-info";

    const titleRow = document.createElement("div");
    titleRow.className = "model-title-row";
    const nameEl = document.createElement("span");
    nameEl.className = "model-name";
    nameEl.textContent = m.name;
    const isActiveModel = state.family === m.family && (
      $("modelSelect").value === m.repo ||
      (m.family === "wan" && m.local_path && $("wanModelDir").value.trim() === m.local_path)
    );
    const statusBadge = document.createElement("span");
    statusBadge.className = `badge ${m.status === "installed" ? "green" : ""}`;
    statusBadge.textContent = m.status === "installed" ? "INSTALLED" : "AVAILABLE";
    titleRow.append(nameEl, statusBadge);
    if (m.status === "installed" && isActiveModel) {
      const loadedBadge = document.createElement("span");
      loadedBadge.className = "badge amber";
      loadedBadge.textContent = "LOADED";
      titleRow.appendChild(loadedBadge);
    }

    const repoEl = document.createElement("div");
    repoEl.className = "model-repo mono";
    repoEl.textContent = `${m.repo} · ${m.precision} · ${m.size_gb} GB`;

    const tagsEl = document.createElement("div");
    tagsEl.className = "model-tags";
    (m.tags || []).forEach(t => {
      const b = document.createElement("span");
      b.className = "badge mono";
      b.textContent = t;
      tagsEl.appendChild(b);
    });

    info.append(titleRow, repoEl, tagsEl);

    const actWrap = document.createElement("div");
    actWrap.style.cssText = "display:flex;align-items:center;gap:6px;flex-shrink:0;";
    const btn = document.createElement("button");
    if (m.status === "installed") {
      if (isActiveModel) {
        btn.className = "btn btn-sm";
        btn.textContent = "Unload";
        btn.title = "Unload model from Studio";
        btn.onclick = () => {
          if (m.family === "wan") $("wanModelDir").value = "";
          $("modelSelect").selectedIndex = 0;
          applyModelFamily();
          scheduleSaveUiState();
          renderModels();
          showToast(`Unloaded ${m.name} from Studio`);
        };
      } else {
        btn.className = "btn btn-sm btn-primary";
        btn.textContent = "Load";
        btn.title = "Load model in Studio";
        btn.onclick = () => {
          const sel = $("modelSelect");
          let found = false;
          for (const opt of sel.options) {
            if (opt.value === m.repo) { sel.value = m.repo; found = true; break; }
          }
          if (!found) {
            const opt = document.createElement("option");
            opt.value = m.repo;
            opt.dataset.family = m.family;
            opt.textContent = m.name;
            sel.appendChild(opt);
            sel.value = m.repo;
          }
          if (m.family === "wan" && m.local_path) $("wanModelDir").value = m.local_path;
          applyModelFamily();
          scheduleSaveUiState();
          renderModels();
          showToast(`Loaded ${m.name} in Studio`);
        };
      }
      actWrap.appendChild(btn);

      if (m.local_path) {
        const delBtn = document.createElement("button");
        delBtn.className = "btn btn-sm btn-danger";
        delBtn.textContent = "Delete";
        delBtn.title = `Delete ${m.local_path} from disk`;
        delBtn.onclick = async () => {
          if (!window.confirm(`Delete model "${m.name}" (${m.size_gb} GB) from disk?`)) return;
          try {
            await api("/api/models/delete", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ local_path: m.local_path }),
            });
            if ($("wanModelDir").value.trim() === m.local_path) $("wanModelDir").value = "";
            scheduleSaveUiState();
            await loadModels();
            showToast(`Deleted ${m.name}`);
          } catch (err) {
            showToast(`Delete failed: ${err.message}`);
          }
        };
        actWrap.appendChild(delBtn);
      }
    } else {
      btn.className = "btn btn-sm";
      btn.textContent = "Pull from HF";
      btn.onclick = () => pullModel(m.repo);
      actWrap.appendChild(btn);
    }

    row.append(info, actWrap);
    list.appendChild(row);
  });
}

function setLtxLoraAttached(path) {
  $("ltxLoraPath").value = path || "";
  if (path) {
    state.ltxLoraAttachedName = fileBasename(path);
    $("ltxLoraFileName").textContent = state.ltxLoraAttachedName;
    $("ltxLoraFileName").title = path;
    $("ltxLoraAttachedCard").style.display = "flex";
    $("ltxLoraCustomWrap").style.display = "none";
  } else {
    state.ltxLoraAttachedName = null;
    $("ltxLoraAttachedCard").style.display = "none";
    $("ltxLoraCustomWrap").style.display = "flex";
  }
}

function isLoraAttached(path) {
  if (state.family === "ltx") {
    return $("ltxLoraPath").value.trim() === path;
  }
  return state.wanLoras.some(l => l.path === path);
}

async function deleteLora(item) {
  if (!item) return;
  if (!window.confirm(`Delete "${item.name}" from disk?`)) return;
  try {
    await api(`/api/loras/${encodeURIComponent(item.name)}`, { method: "DELETE" });
    if ($("ltxLoraPath").value.trim() === item.path) {
      setLtxLoraAttached("");
    }
    const before = state.wanLoras.length;
    state.wanLoras = state.wanLoras.filter(l => l.path !== item.path);
    if (state.wanLoras.length !== before) renderWanLoras();
    scheduleSaveUiState();
    await loadModels();
    showToast(`Deleted ${item.name}`);
  } catch (err) {
    showToast(`Delete failed: ${err.message}`);
  }
}

function renderLorasAndUpscalers() {
  const loras = state.modelsData.loras || [];
  const ups = state.modelsData.upscalers || [];
  $("loraCount").textContent = String(loras.length);

  const lWrap = $("loraSidebarList");
  lWrap.innerHTML = "";
  if (!loras.length) {
    const p = document.createElement("div");
    p.style.cssText = "font-size:12px;color:var(--text-muted);";
    p.textContent = "No .safetensors adapters in ~/.cache/mlx-video/loras yet.";
    lWrap.appendChild(p);
  } else {
    loras.forEach(l => {
      const attached = isLoraAttached(l.path);
      const card = document.createElement("div");
      card.className = "lora-sidebar-card";
      const top = document.createElement("div");
      top.className = "lora-card-top";
      const nm = document.createElement("span");
      nm.className = "lora-name mono";
      nm.textContent = l.name.replace(/\.safetensors$/i, "");
      nm.title = l.name;
      const b = document.createElement("span");
      b.className = `badge mono ${l.family === "wan" ? "amber" : ""}`;
      b.textContent = formatSizeMb(l.size_mb);
      top.append(nm, b);
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;gap:6px;";
      const useBtn = document.createElement("button");
      useBtn.className = `btn btn-sm ${attached ? "btn-primary" : ""}`;
      useBtn.style.cssText = "flex:1;height:26px;font-size:11.5px;";
      useBtn.textContent = attached ? "Unload ✓" : "Load";
      useBtn.title = attached ? "Unload LoRA from Studio" : "Load LoRA in Studio";
      useBtn.onclick = () => {
        if (attached) {
          if (state.family === "ltx") {
            setLtxLoraAttached("");
          } else {
            state.wanLoras = state.wanLoras.filter(x => x.path !== l.path);
            renderWanLoras();
          }
          scheduleSaveUiState();
          renderLorasAndUpscalers();
          showToast(`Unloaded ${l.name.replace(/\.safetensors$/i, "")}`);
          return;
        }
        if (state.family === "ltx") {
          setLtxLoraAttached(l.path);
        } else {
          if (!state.wanLoras.some(x => x.path === l.path)) {
            const lower = l.name.toLowerCase();
            const scope = lower.includes("high") || lower.includes("_h.") || lower.includes("_h_")
              ? "high"
              : (lower.includes("low") || lower.includes("_l.") || lower.includes("_l_") ? "low" : "all");
            state.wanLoras.push({ path: l.path, strength: 1.0, scope, custom: false });
            renderWanLoras();
          }
        }
        scheduleSaveUiState();
        renderLorasAndUpscalers();
        showToast(`Attached ${l.name.replace(/\.safetensors$/i, "")}`);
      };
      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-sm btn-danger";
      delBtn.style.cssText = "height:26px;padding:0 9px;font-size:11.5px;";
      delBtn.title = "Delete LoRA file";
      delBtn.textContent = "Delete";
      delBtn.onclick = () => deleteLora(l);
      actions.append(useBtn, delBtn);
      card.append(top, actions);
      lWrap.appendChild(card);
    });
  }

  const uWrap = $("upscalersList");
  uWrap.innerHTML = "";
  if (!ups.length) {
    const row = document.createElement("div");
    row.className = "upscaler-row";
    row.innerHTML = `<span style="display:flex;align-items:center;gap:8px;"><span class="status-dot"></span><span class="mono">x2 Auto-Detected</span></span><span class="mono" style="color:var(--text-muted);">built-in</span>`;
    uWrap.appendChild(row);
  } else {
    ups.forEach(u => {
      const row = document.createElement("div");
      row.className = "upscaler-row";
      const left = document.createElement("span");
      left.style.cssText = "display:flex;align-items:center;gap:8px;min-width:0;";
      left.innerHTML = `<span class="status-dot"></span>`;
      const nm = document.createElement("span");
      nm.className = "mono";
      nm.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      nm.textContent = u.name;
      left.appendChild(nm);
      const right = document.createElement("span");
      right.style.cssText = "display:flex;align-items:center;gap:8px;flex-shrink:0;";
      const sz = document.createElement("span");
      sz.className = "mono";
      sz.style.color = "var(--text-muted)";
      sz.textContent = formatSizeMb(u.size_mb);
      const delBtn = document.createElement("button");
      delBtn.className = "mini-icon-btn";
      delBtn.title = "Delete upscaler file";
      delBtn.textContent = "×";
      delBtn.onclick = () => deleteLora(u);
      right.append(sz, delBtn);
      row.append(left, right);
      uWrap.appendChild(row);
    });
  }
}

async function pullCivitaiLora() {
  const src = $("civitaiInput").value.trim();
  if (!src) { showToast("Paste a civitai.com / civitai.red URL or version ID"); return; }
  try {
    await api("/api/loras/pull-civitai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: src }),
    });
    $("civitaiInput").value = "";
    showToast("Downloading LoRA from Civitai…");
  } catch (err) {
    showToast(err.message);
  }
}

async function pullModel(repoId) {
  try {
    await api("/api/models/pull", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo_id: repoId }),
    });
    showToast(`Pulling ${repoId}…`);
  } catch (err) {
    showToast(err.message);
  }
}

async function loadGallery() {
  try {
    const data = await api("/api/gallery");
    state.clips = data.clips || [];
    if (!state.clips.some(c => c.id === state.selectedClipId)) {
      state.selectedClipId = state.clips.length ? state.clips[0].id : null;
    }
    renderRecentTakes();
    renderGallery();
    renderClipInspector();
    if (!state.activeStudioClipId && !state.stageCleared && state.clips.length) {
      loadClipIntoStudio(state.clips[0]);
    }
  } catch (_) {}
}

function renderRecentTakes() {
  const list = $("recentTakesList");
  list.innerHTML = "";
  $("takesCount").textContent = String(state.clips.length);
  if (!state.clips.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "font-size:11.5px;color:var(--text-muted);padding:12px 4px;text-align:center;";
    empty.textContent = "Generated takes will appear here.";
    list.appendChild(empty);
    return;
  }

  state.clips.slice(0, 12).forEach(c => {
    const card = document.createElement("div");
    card.className = `take-card${c.id === state.activeStudioClipId ? " active" : ""}`;
    const thumb = document.createElement("div");
    thumb.className = "take-thumb";
    if (c.thumb_url) {
      const img = document.createElement("img");
      img.src = c.thumb_url;
      img.alt = c.filename;
      thumb.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "clip-thumb-placeholder mono";
      ph.textContent = "MP4";
      thumb.appendChild(ph);
    }
    const delBtn = document.createElement("button");
    delBtn.className = "card-delete-btn";
    delBtn.type = "button";
    delBtn.title = "Delete video";
    delBtn.textContent = "×";
    delBtn.onclick = e => { e.stopPropagation(); deleteClip(c); };
    thumb.appendChild(delBtn);

    const foot = document.createElement("div");
    foot.className = "take-foot mono";
    const s = document.createElement("span");
    s.style.color = "var(--text-primary)";
    s.textContent = `#${c.seed}`;
    const m = document.createElement("span");
    m.style.color = "var(--text-muted)";
    m.textContent = c.family.toUpperCase();
    foot.append(s, m);
    card.append(thumb, foot);
    card.onclick = () => loadClipIntoStudio(c);
    list.appendChild(card);
  });
}

function renderGallery() {
  const grid = $("galleryGrid");
  const q = ($("gallerySearch").value || "").toLowerCase();
  const fam = $("galleryModelFilter").value;
  grid.innerHTML = "";

  const items = state.clips.filter(c => {
    const matchF = fam === "all" || c.family === fam;
    const matchQ = !q || c.prompt.toLowerCase().includes(q) || c.filename.toLowerCase().includes(q) || String(c.seed).includes(q);
    return matchF && matchQ;
  });

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty-stage";
    empty.style.cssText = "grid-column: 1 / -1; margin: 48px auto;";
    empty.innerHTML = `<div class="empty-stage-title">No rendered clips yet</div><div class="empty-stage-sub">Generate your first video in Studio and it will appear here with full reproducible parameters.</div>`;
    grid.appendChild(empty);
    return;
  }

  items.forEach(c => {
    const card = document.createElement("div");
    card.className = `clip-card${c.id === state.selectedClipId ? " selected" : ""}`;
    const thumb = document.createElement("div");
    thumb.className = "clip-thumb";
    if (c.thumb_url) {
      const img = document.createElement("img");
      img.src = c.thumb_url;
      img.alt = c.filename;
      thumb.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "clip-thumb-placeholder mono";
      ph.textContent = c.filename;
      thumb.appendChild(ph);
    }
    const corner = document.createElement("span");
    corner.className = "clip-corner mono";
    corner.textContent = `${c.width}×${c.height} · ${(c.num_frames / (c.fps || 24)).toFixed(1)}s`;
    thumb.appendChild(corner);

    const delBtn = document.createElement("button");
    delBtn.className = "card-delete-btn";
    delBtn.type = "button";
    delBtn.title = "Delete video";
    delBtn.textContent = "×";
    delBtn.onclick = e => { e.stopPropagation(); deleteClip(c); };
    thumb.appendChild(delBtn);

    const foot = document.createElement("div");
    foot.className = "clip-foot mono";
    const s = document.createElement("span");
    s.style.color = "var(--text-primary)";
    s.textContent = `#${c.seed}`;
    const m = document.createElement("span");
    m.textContent = `${c.family.toUpperCase()} · ${c.size_mb} MB`;
    foot.append(s, m);

    card.append(thumb, foot);
    card.onclick = () => {
      state.selectedClipId = c.id;
      renderGallery();
      renderClipInspector();
    };
    grid.appendChild(card);
  });
}

function renderClipInspector() {
  const clip = state.clips.find(c => c.id === state.selectedClipId);
  const body = $("clipInspectorBody");
  const actions = $("clipInspectorActions");
  if (!clip) {
    $("inspectorSeedTag").textContent = "—";
    actions.style.display = "none";
    return;
  }

  $("inspectorSeedTag").textContent = `#${clip.seed}`;
  actions.style.display = "flex";
  body.innerHTML = "";

  const frame = document.createElement("div");
  frame.className = "frame-card";
  const wrap = document.createElement("div");
  wrap.className = "frame-thumb-wrap";
  const vid = document.createElement("video");
  vid.src = clip.video_url;
  vid.controls = true;
  vid.loop = true;
  vid.playsInline = true;
  vid.style.cssText = "width:100%;height:100%;object-fit:contain;background:#07080A;";
  wrap.appendChild(vid);
  frame.appendChild(wrap);

  const pSec = document.createElement("div");
  pSec.className = "section";
  const pHead = document.createElement("div");
  pHead.className = "section-header";
  pHead.innerHTML = `<span class="section-title">Prompt</span>`;
  const pTxt = document.createElement("div");
  pTxt.style.cssText = "font-size:12px;line-height:1.5;color:var(--text-secondary);";
  pTxt.textContent = clip.prompt;
  pSec.append(pHead, pTxt);

  const mSec = document.createElement("div");
  mSec.className = "section";
  mSec.innerHTML = `<div class="section-header"><span class="section-title">Parameters</span></div>`;
  const kv = document.createElement("div");
  kv.className = "kv-table mono";
  [
    ["Model", clip.model],
    ["Pipeline", clip.pipeline],
    ["Output", `${clip.width}×${clip.height} · ${clip.num_frames}f · ${clip.fps}fps`],
    ["Seed", String(clip.seed)],
    ["CFG", String(clip.cfg_scale)],
    ["Tiling", clip.tiling],
    ["Size", `${clip.size_mb} MB`],
  ].forEach(([k, v]) => {
    const r = document.createElement("div");
    r.className = "kv-row";
    const ke = document.createElement("span"); ke.className = "kv-key"; ke.textContent = k;
    const ve = document.createElement("span"); ve.className = "kv-val"; ve.textContent = v;
    r.append(ke, ve);
    kv.appendChild(r);
  });
  mSec.appendChild(kv);

  body.append(frame, pSec, mSec);
}

// ---------------------------------------------------------------------------
// Live Jobs SSE Stream
// ---------------------------------------------------------------------------

function updateJobsUI() {
  const active = state.jobs.find(j => j.status === "running");
  const pending = state.jobs.filter(j => j.status === "running" || j.status === "queued");
  const genPending = pending
    .filter(j => j.kind === "generate")
    .sort((a, b) => {
      if (a.status === "running" && b.status !== "running") return -1;
      if (b.status === "running" && a.status !== "running") return 1;
      return (a.created_at || 0) - (b.created_at || 0);
    });

  // Update Generate button label so queuing while busy is unmistakable
  const genBtn = $("generateBtn");
  if (genBtn) {
    if (genPending.length > 0) {
      genBtn.textContent = `Add to Queue (${genPending.length})`;
    } else {
      genBtn.textContent = "Generate";
    }
  }

  // Update Studio right-rail Queue list
  const qWrap = $("studioQueueWrap");
  const qList = $("studioQueueList");
  if (qWrap && qList) {
    $("studioQueueCount").textContent = String(genPending.length);
    qWrap.classList.toggle("has-items", genPending.length > 0);
    qList.innerHTML = "";
    genPending.forEach((j, idx) => {
      const card = document.createElement("div");
      card.className = `rail-queue-card${j.status === "running" ? " running" : ""}`;

      const top = document.createElement("div");
      top.className = "rail-queue-top mono";
      const badge = document.createElement("span");
      badge.style.color = j.status === "running" ? "var(--amber)" : "var(--text-secondary)";
      badge.textContent = j.status === "running" ? `RUNNING · ${j.progress}%` : `QUEUED #${idx}`;
      const rm = document.createElement("button");
      rm.className = "neg-clear-btn";
      rm.type = "button";
      rm.title = j.status === "running" ? "Cancel render" : "Remove from queue";
      rm.textContent = "×";
      rm.onclick = () => cancelJob(j.id);
      top.append(badge, rm);

      const promptEl = document.createElement("div");
      promptEl.className = "rail-queue-prompt";
      promptEl.textContent = j.meta?.prompt || j.title;
      promptEl.title = j.meta?.prompt || j.title;

      const stageEl = document.createElement("div");
      stageEl.className = "rail-queue-stage mono";
      stageEl.textContent = j.stage || (j.status === "running" ? "Rendering…" : "Waiting");

      card.append(top, promptEl, stageEl);
      if (j.status === "running") {
        const track = document.createElement("div");
        track.className = "progress-track";
        const fill = document.createElement("div");
        fill.className = "progress-fill";
        fill.style.width = `${Math.max(5, j.progress)}%`;
        track.appendChild(fill);
        card.appendChild(track);
      }
      qList.appendChild(card);
    });
  }

  if (active && active.kind === "generate") {
    $("renderOverlay").classList.add("active");
    $("renderTitle").textContent = active.title;
    $("renderPct").textContent = `${active.progress}%`;
    $("renderBar").style.width = `${Math.max(5, active.progress)}%`;
    $("renderStage").textContent = active.stage;
    $("statusRight").textContent = genPending.length > 1
      ? `${active.stage} (${active.progress}%) · ${genPending.length - 1} queued`
      : `${active.stage} (${active.progress}%)`;
    $("logDrawerTitle").textContent = `Log · ${active.title}`;
    $("logDrawerBody").textContent = active.logs.join("\n") || "Starting process…";
    $("logDrawerBody").scrollTop = $("logDrawerBody").scrollHeight;
  } else {
    $("renderOverlay").classList.remove("active");
    if (active) {
      $("statusRight").textContent = `${active.title} (${active.progress}%)`;
      $("logDrawerTitle").textContent = `Log · ${active.title}`;
      $("logDrawerBody").textContent = active.logs.join("\n") || "Starting process…";
    } else {
      const nextQueued = genPending[0];
      $("statusRight").textContent = nextQueued
        ? `${nextQueued.stage} (${genPending.length} in queue)`
        : (pending.length ? `${pending.length} queued` : "Ready");
      const latest = state.jobs[0];
      if (latest && latest.logs?.length) {
        $("logDrawerTitle").textContent = `Last Log · ${latest.title} (${latest.status})`;
        $("logDrawerBody").textContent = latest.logs.join("\n");
      }
    }
  }

  // Helper to render inline download/convert progress cards on Models & LoRA page
  function renderPullCards(container, jobs) {
    if (!container) return;
    if (!jobs.length) {
      container.style.display = "none";
      container.innerHTML = "";
      return;
    }
    container.style.display = "flex";
    container.innerHTML = "";
    jobs.forEach(j => {
      const isFailed = j.status === "failed";
      const isQueued = j.status === "queued";
      const card = document.createElement("div");
      card.className = "lora-card-compact";
      card.style.borderColor = isFailed ? "rgba(239, 68, 68, 0.55)" : (j.status === "running" ? "var(--amber)" : "var(--border-strong)");

      const top = document.createElement("div");
      top.className = "lora-compact-row";
      top.style.justifyContent = "space-between";
      const title = document.createElement("span");
      title.className = "lora-file-label mono";
      title.textContent = j.title;
      const pct = document.createElement("span");
      pct.className = "mono";
      pct.style.cssText = `font-size:11px;flex-shrink:0;color:${isFailed ? "var(--red)" : (isQueued ? "var(--text-muted)" : "var(--amber)")};`;
      pct.textContent = isFailed ? "ERR" : (isQueued ? "QUEUED" : `${j.progress}%`);
      top.append(title, pct);

      const track = document.createElement("div");
      track.className = "progress-track";
      const fill = document.createElement("div");
      fill.className = "progress-fill";
      fill.style.width = isFailed ? "100%" : (isQueued ? "0%" : `${Math.max(4, j.progress)}%`);
      fill.style.background = isFailed ? "var(--red)" : "var(--amber)";
      track.appendChild(fill);

      const bot = document.createElement("div");
      bot.className = "lora-compact-row";
      bot.style.cssText = "justify-content:space-between;font-size:11px;color:var(--text-secondary);";
      const detail = document.createElement("span");
      detail.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      detail.textContent = isFailed
        ? (j.error || j.stage)
        : (j.logs?.[j.logs.length - 1] || j.stage);
      detail.title = detail.textContent;
      const btn = document.createElement("button");
      btn.className = "neg-clear-btn";
      btn.type = "button";
      btn.title = isFailed ? "Dismiss" : "Cancel";
      btn.textContent = "×";
      btn.onclick = () => {
        if (j.status === "running" || j.status === "queued") cancelJob(j.id);
        else clearOldRuns(false);
      };
      bot.append(detail, btn);

      card.append(top, track, bot);
      container.appendChild(card);
    });
  }

  const loraPullJobs = state.jobs.filter(
    j => j.kind === "pull" && j.meta?.host && ["running", "queued", "failed"].includes(j.status)
  );
  const modelPullJobs = state.jobs.filter(
    j => ((j.kind === "pull" && !j.meta?.host) || j.kind === "convert") && ["running", "queued", "failed"].includes(j.status)
  );
  renderPullCards($("loraPullList"), loraPullJobs);
  renderPullCards($("modelPullList"), modelPullJobs);

  // Update Gallery Active Queue strip
  const strip = $("queueStrip");
  const cont = $("queueCardsContainer");
  if (!pending.length) {
    strip.style.display = "none";
  } else {
    strip.style.display = "grid";
    cont.innerHTML = "";
    pending.slice(0, 2).forEach(j => {
      const card = document.createElement("div");
      card.className = "queue-card";
      const meta = document.createElement("div");
      meta.className = "queue-meta";
      const top = document.createElement("div");
      top.style.cssText = "display:flex;justify-content:space-between;font-size:11.5px;gap:8px;";
      const t = document.createElement("span"); t.textContent = j.title;
      const st = document.createElement("span"); st.className = "mono"; st.style.color = j.status === "running" ? "var(--amber)" : "var(--text-muted)";
      st.textContent = j.status === "running" ? `${j.progress}% · ${j.stage}` : "Queued";
      top.append(t, st);
      const track = document.createElement("div"); track.className = "progress-track";
      const fill = document.createElement("div"); fill.className = "progress-fill"; fill.style.width = `${j.progress}%`;
      track.appendChild(fill);
      meta.append(top, track);
      const cancel = document.createElement("button");
      cancel.className = "icon-btn";
      cancel.textContent = "×";
      cancel.onclick = () => cancelJob(j.id);
      card.append(meta, cancel);
      cont.appendChild(card);
    });
  }
}

async function cancelJob(id) {
  try {
    await api(`/api/jobs/${id}/cancel`, { method: "POST" });
    showToast("Cancellation requested");
  } catch (err) {
    showToast(err.message);
  }
}

function connectJobStream() {
  const es = new EventSource("/api/jobs/stream");
  es.addEventListener("init", e => {
    const payload = JSON.parse(e.data);
    state.jobs = payload.jobs || [];
    updateJobsUI();
  });
  es.addEventListener("jobs_cleared", e => {
    const payload = JSON.parse(e.data);
    state.jobs = payload.jobs || [];
    updateJobsUI();
  });
  es.addEventListener("job_update", e => {
    const job = JSON.parse(e.data);
    const idx = state.jobs.findIndex(j => j.id === job.id);
    const prevStatus = idx >= 0 ? state.jobs[idx].status : null;
    if (idx >= 0) state.jobs[idx] = job;
    else state.jobs.unshift(job);
    updateJobsUI();

    if (prevStatus !== "completed" && job.status === "completed") {
      showToast(`Completed: ${job.title}`);
      if (job.kind === "generate") {
        loadGallery().then(() => {
          if (state.clips.length) loadClipIntoStudio(state.clips[0]);
        });
      } else {
        loadModels();
      }
    } else if (prevStatus !== "failed" && job.status === "failed") {
      showToast(`Job failed: ${job.error || job.stage}`);
      if (job.kind === "generate") $("logDrawer").classList.add("open");
    }
  });
}

// ---------------------------------------------------------------------------
// Wan Dual-LoRA Dynamic Stack
// ---------------------------------------------------------------------------

function renderWanLoras() {
  const wrap = $("wanLoraList");
  wrap.innerHTML = "";
  if (!state.wanLoras.length) {
    const p = document.createElement("div");
    p.style.cssText = "font-size:12px;color:var(--text-muted);";
    p.textContent = "No LoRA attached. Attach from Models & LoRA or click + Add for a custom path.";
    wrap.appendChild(p);
    return;
  }
  state.wanLoras.forEach((item, idx) => {
    const card = document.createElement("div");
    card.className = "lora-card-compact";

    const row1 = document.createElement("div");
    row1.className = "lora-compact-row";
    if (item.custom || !item.path) {
      const pathIn = document.createElement("input");
      pathIn.className = "input mono";
      pathIn.style.cssText = "height:26px;font-size:11px;flex:1;min-width:0;";
      pathIn.placeholder = "/path/to/custom_lora.safetensors";
      pathIn.value = item.path || "";
      pathIn.oninput = () => { state.wanLoras[idx].path = pathIn.value; scheduleSaveUiState(); };
      row1.appendChild(pathIn);
    } else {
      const lbl = document.createElement("span");
      lbl.className = "lora-file-label mono";
      lbl.textContent = fileBasename(item.path).replace(/\.safetensors$/i, "");
      lbl.title = item.path;
      row1.appendChild(lbl);
    }
    const rmBtn = document.createElement("button");
    rmBtn.className = "mini-icon-btn";
    rmBtn.type = "button";
    rmBtn.title = "Remove";
    rmBtn.textContent = "×";
    rmBtn.onclick = () => {
      state.wanLoras.splice(idx, 1);
      renderWanLoras();
      renderLorasAndUpscalers();
      scheduleSaveUiState();
    };
    row1.appendChild(rmBtn);

    const row2 = document.createElement("div");
    row2.className = "lora-compact-row";
    const sel = document.createElement("select");
    sel.className = "select";
    sel.style.cssText = "height:26px;font-size:11px;flex:1;";
    sel.innerHTML = `
      <option value="all" ${item.scope === "all" ? "selected" : ""}>All Models</option>
      <option value="high" ${item.scope === "high" ? "selected" : ""}>High-Noise</option>
      <option value="low" ${item.scope === "low" ? "selected" : ""}>Low-Noise</option>`;
    sel.onchange = () => { state.wanLoras[idx].scope = sel.value; scheduleSaveUiState(); };

    const strIn = document.createElement("input");
    strIn.className = "input mono";
    strIn.style.cssText = "height:26px;width:68px;text-align:right;font-size:11.5px;";
    strIn.type = "number";
    strIn.step = "0.05";
    strIn.min = "0";
    strIn.max = "3";
    strIn.value = String(item.strength ?? 1.0);
    strIn.title = "LoRA strength";
    strIn.oninput = () => { state.wanLoras[idx].strength = Number(strIn.value) || 1.0; scheduleSaveUiState(); };

    row2.append(sel, strIn);
    card.append(row1, row2);
    wrap.appendChild(card);
  });
}

// ---------------------------------------------------------------------------
// Prompt Templates Library
// ---------------------------------------------------------------------------

async function loadPrompts() {
  try {
    const res = await api("/api/prompts");
    state.prompts = res.prompts || [];
    renderPromptsList();
  } catch (_) {}
}

function renderPromptsList() {
  const list = $("templatesList");
  if (!list) return;
  list.innerHTML = "";
  if (!state.prompts.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "padding:14px 8px;text-align:center;font-size:11.5px;color:var(--text-muted);";
    empty.textContent = "No saved templates yet. Write a prompt and click + Save Current.";
    list.appendChild(empty);
    return;
  }
  state.prompts.forEach(p => {
    const item = document.createElement("div");
    item.className = "template-item";
    const info = document.createElement("div");
    info.className = "template-item-info";
    const t = document.createElement("div");
    t.className = "template-item-title";
    t.textContent = p.title;
    const prev = document.createElement("div");
    prev.className = "template-item-preview";
    prev.textContent = p.prompt;
    info.append(t, prev);
    info.onclick = () => {
      $("promptTextarea").value = p.prompt;
      $("charCount").textContent = `${p.prompt.length} chars`;
      if (p.negative_prompt) {
        $("negPromptInput").value = p.negative_prompt;
        $("negPromptRow").classList.add("visible");
        $("negToggleChip").classList.add("active");
      }
      $("templatesPopover").classList.remove("open");
      scheduleSaveUiState();
      showToast(`Loaded "${p.title}"`);
    };
    const del = document.createElement("button");
    del.className = "neg-clear-btn";
    del.type = "button";
    del.title = "Delete template";
    del.textContent = "×";
    del.onclick = async e => {
      e.stopPropagation();
      try {
        await api(`/api/prompts/${encodeURIComponent(p.id)}`, { method: "DELETE" });
        await loadPrompts();
        showToast("Template deleted");
      } catch (err) { showToast(err.message); }
    };
    item.append(info, del);
    list.appendChild(item);
  });
}

// ---------------------------------------------------------------------------
// Convert Modal Helpers
// ---------------------------------------------------------------------------

function updateConvertPreview() {
  const isWan = state.convertFamily === "wan";
  $("convertLtxSection").style.display = isWan ? "none" : "flex";
  $("convertWanSection").style.display = isWan ? "flex" : "none";
  $("convertSourceLabel").textContent = isWan ? "Source Checkpoint Directory" : "HF Repo ID, Local Dir, or .safetensors";

  const src = $("convertSource").value.trim() || (isWan ? "/path/to/Wan2.2" : "Lightricks/LTX-2.3");
  const out = $("convertOutput").value.trim() || "~/.cache/mlx-video/models/output";
  if (isWan) {
    const q = $("quantizeToggle").checked;
    const qOnly = $("quantizeOnlyToggle").checked;
    const parts = [
      "python -m mlx_video.models.wan_2.convert",
      `--checkpoint-dir ${src}`,
      `--output-dir ${out}`,
      `--model-version ${$("convertWanVer").value}`,
      `--dtype ${$("convertDtype").value}`,
      qOnly ? "--quantize-only" : (q ? "--quantize" : ""),
      (q || qOnly) ? `--bits ${state.qBits} --group-size ${state.qGroup}` : "",
    ].filter(Boolean);
    $("convertCliPreview").textContent = parts.join(" ");
  } else {
    $("convertCliPreview").textContent = `python -m mlx_video.models.ltx_2.convert --source ${src} --output ${out} --variant ${state.ltxVariant}`;
  }
}

function openModal(id) { $(id).classList.add("open"); }
function closeModal(id) { $(id).classList.remove("open"); }

// ---------------------------------------------------------------------------
// Studio UI State Persistence (localStorage + ~/.config/mlx-video-studio/ui_state.json)
// ---------------------------------------------------------------------------

const UI_STATE_KEY = "mlx_video_studio_ui_v1";
let uiSaveTimer = null;
let uiRestoring = false;

function collectUiState() {
  return {
    mode: state.mode,
    subtab: state.subtab,
    model: $("modelSelect").value,
    modelFamily: state.family,
    modelLabel: $("modelSelect").selectedOptions[0]?.textContent || "",
    wanModelDir: $("wanModelDir").value,
    pipeline: state.pipeline,
    scheduler: state.scheduler,
    aspect: state.aspect,
    sizeTier: state.sizeTier,
    width: state.width,
    height: state.height,
    customSize: state.customSize,
    frames: state.frames,
    fps: state.fps,
    seed: $("seedInput").value,
    steps: state.steps,
    trim: state.trim,
    audioToggle: $("audioToggle").checked,
    gemmaToggle: $("gemmaToggle").checked,
    cfgScale: $("cfgScale").value,
    audioCfg: $("audioCfg").value,
    cfgRescale: $("cfgRescale").value,
    wanShift: $("wanShift").value,
    wanGuidePair: $("wanGuidePair").value,
    apgToggle: $("apgToggle").checked,
    apgEta: $("apgEta").value,
    apgNorm: $("apgNorm").value,
    stgScale: $("stgScale").value,
    stgBlocks: $("stgBlocks").value,
    modalityScale: $("modalityScale").value,
    gemmaTokens: $("gemmaTokens").value,
    gemmaTemp: $("gemmaTemp").value,
    noNegToggle: $("noNegToggle").checked,
    ltxLoraPath: $("ltxLoraPath").value,
    ltxLoraStrength: $("ltxLoraStrength").value,
    loraS1: $("loraS1").value,
    loraS2: $("loraS2").value,
    wanLoras: state.wanLoras,
    upscaler: $("upscalerSelect").value,
    tiling: $("tilingSelect").value,
    exportWavToggle: $("exportWavToggle").checked,
    streamToggle: $("streamToggle").checked,
    saveFramesToggle: $("saveFramesToggle").checked,
    noCompileLocal: $("noCompileLocal").checked,
    prompt: $("promptTextarea").value,
    negativePrompt: $("negPromptInput").value,
    negVisible: $("negPromptRow").classList.contains("visible"),
    imageStrength: $("imageStrength").value,
    imageFrameIdx: $("imageFrameIdx").value,
    endImageStrength: $("endImageStrength").value,
    audioStartTime: $("audioStartTime").value,
    stageCleared: state.stageCleared,
  };
}

function scheduleSaveUiState() {
  if (uiRestoring) return;
  const snapshot = collectUiState();
  try {
    localStorage.setItem(UI_STATE_KEY, JSON.stringify(snapshot));
  } catch (_) {}
  clearTimeout(uiSaveTimer);
  uiSaveTimer = setTimeout(() => {
    fetch("/api/ui-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    }).catch(() => {});
  }, 300);
}

function syncSliderDisplays() {
  document.querySelectorAll("input[type='range'].slider").forEach(sl => {
    const target = document.querySelector(`[data-display="${sl.id}"]`);
    if (target) {
      if (sl.id === "setMemLimit") target.textContent = `${sl.value} GB`;
      else if (sl.id === "widthSlider" || sl.id === "heightSlider") target.textContent = String(sl.value);
      else target.textContent = Number(sl.value).toFixed(sl.step.includes("05") ? 2 : 1);
    }
  });
}

async function restoreUiState() {
  uiRestoring = true;
  let saved = null;
  try {
    const serverState = await api("/api/ui-state");
    if (serverState && Object.keys(serverState).length) saved = serverState;
  } catch (_) {}
  if (!saved) {
    try {
      const raw = localStorage.getItem(UI_STATE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (_) {}
  }
  if (!saved || typeof saved !== "object") {
    uiRestoring = false;
    return;
  }

  try {
    if (saved.model) {
      const sel = $("modelSelect");
      if (![...sel.options].some(o => o.value === saved.model)) {
        const opt = document.createElement("option");
        opt.value = saved.model;
        opt.dataset.family = saved.modelFamily || (saved.model.toLowerCase().includes("wan") ? "wan" : "ltx");
        opt.textContent = saved.modelLabel || fileBasename(saved.model);
        sel.appendChild(opt);
      }
      sel.value = saved.model;
      applyModelFamily();
    }
    if (saved.mode) switchMode(saved.mode);
    if (saved.subtab) switchSubtab(saved.subtab);
    if (saved.pipeline) {
      state.pipeline = saved.pipeline;
      document.querySelectorAll('[data-segmented="pipeline"] .seg-btn').forEach(b => {
        b.classList.toggle("active", b.dataset.val === saved.pipeline);
      });
    }
    if (saved.scheduler) {
      state.scheduler = saved.scheduler;
      document.querySelectorAll('[data-segmented="scheduler"] .seg-btn').forEach(b => {
        b.classList.toggle("active", b.dataset.val === saved.scheduler);
      });
    }

    const valMap = {
      wanModelDir: saved.wanModelDir,
      seedInput: saved.seed,
      cfgScale: saved.cfgScale,
      audioCfg: saved.audioCfg,
      cfgRescale: saved.cfgRescale,
      wanShift: saved.wanShift,
      wanGuidePair: saved.wanGuidePair,
      apgEta: saved.apgEta,
      apgNorm: saved.apgNorm,
      stgScale: saved.stgScale,
      stgBlocks: saved.stgBlocks,
      modalityScale: saved.modalityScale,
      gemmaTokens: saved.gemmaTokens,
      gemmaTemp: saved.gemmaTemp,
      ltxLoraPath: saved.ltxLoraPath,
      ltxLoraStrength: saved.ltxLoraStrength,
      loraS1: saved.loraS1,
      loraS2: saved.loraS2,
      upscalerSelect: saved.upscaler,
      tilingSelect: saved.tiling,
      promptTextarea: saved.prompt,
      negPromptInput: saved.negativePrompt,
      imageStrength: saved.imageStrength,
      imageFrameIdx: saved.imageFrameIdx,
      endImageStrength: saved.endImageStrength,
      audioStartTime: saved.audioStartTime,
    };
    Object.entries(valMap).forEach(([id, val]) => {
      if (val !== undefined && val !== null && $(id)) $(id).value = val;
    });

    const checkMap = {
      audioToggle: saved.audioToggle,
      gemmaToggle: saved.gemmaToggle,
      apgToggle: saved.apgToggle,
      noNegToggle: saved.noNegToggle,
      exportWavToggle: saved.exportWavToggle,
      streamToggle: saved.streamToggle,
      saveFramesToggle: saved.saveFramesToggle,
      noCompileLocal: saved.noCompileLocal,
    };
    Object.entries(checkMap).forEach(([id, val]) => {
      if (typeof val === "boolean" && $(id)) $(id).checked = val;
    });

    if (saved.aspect && ASPECT_PRESETS[saved.aspect]) state.aspect = saved.aspect;
    if (saved.sizeTier && ["small", "normal", "large"].includes(saved.sizeTier)) state.sizeTier = saved.sizeTier;
    if (typeof saved.width === "number" && typeof saved.height === "number") {
      state.width = saved.width;
      state.height = saved.height;
      state.customSize = Boolean(saved.customSize);
    } else {
      const [w, h] = (ASPECT_PRESETS[state.aspect] || ASPECT_PRESETS["16:9"])[state.sizeTier] || [896, 512];
      state.width = w;
      state.height = h;
      state.customSize = false;
    }
    if (saved.ltxLoraPath) setLtxLoraAttached(saved.ltxLoraPath);
    if (typeof saved.frames === "number") state.frames = saved.frames;
    if (typeof saved.fps === "number") state.fps = saved.fps;
    if (typeof saved.steps === "number") { state.steps = saved.steps; $("stepsVal").textContent = String(state.steps); }
    if (typeof saved.trim === "number") { state.trim = saved.trim; $("trimVal").textContent = state.trim ? `${state.trim} (${state.trim * 4}f)` : "0 (off)"; }
    if (Array.isArray(saved.wanLoras)) { state.wanLoras = saved.wanLoras; renderWanLoras(); }
    if (typeof saved.negVisible === "boolean") {
      $("negPromptRow").classList.toggle("visible", saved.negVisible);
      $("negToggleChip").classList.toggle("active", saved.negVisible);
    }
    if (typeof saved.stageCleared === "boolean") state.stageCleared = saved.stageCleared;

    $("gemmaChip").classList.toggle("active", $("gemmaToggle").checked);
    $("charCount").textContent = `${$("promptTextarea").value.length} chars`;
    syncAspectControls();
    syncSliderDisplays();
    updateFrameLabel();
    updateVideoPill();
  } finally {
    uiRestoring = false;
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  renderWaveform("miniAudioWave", 44, 18);
  renderWanLoras();
  wireVideoPlayer();
  syncAspectControls();
  updateConvertPreview();
  updateFrameLabel();
  updateVideoPill();

  document.querySelectorAll(".top-nav-btn").forEach(btn => { btn.onclick = () => switchView(btn.dataset.view); });
  document.querySelectorAll(".mode-tab").forEach(btn => { btn.onclick = () => switchMode(btn.dataset.mode); });
  document.querySelectorAll(".sub-tab").forEach(btn => { btn.onclick = () => switchSubtab(btn.dataset.subtab); });

  $("modelSelect").onchange = applyModelFamily;
  $("audioToggle").onchange = updateVideoPill;

  document.querySelectorAll("#aspectGrid .aspect-btn").forEach(btn => {
    btn.onclick = () => {
      applyAspectPreset(btn.dataset.aspect, state.sizeTier);
    };
  });

  // Smooth horizontal wheel scrolling on the aspect ratio strip
  $("aspectGrid").addEventListener("wheel", e => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      $("aspectGrid").scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });

  $("widthSlider").addEventListener("input", () => {
    state.width = Number($("widthSlider").value);
    state.customSize = true;
    syncAspectControls();
    updateVideoPill();
  });

  $("heightSlider").addEventListener("input", () => {
    state.height = Number($("heightSlider").value);
    state.customSize = true;
    syncAspectControls();
    updateVideoPill();
  });

  document.querySelectorAll(".segmented").forEach(group => {
    const key = group.dataset.segmented;
    group.querySelectorAll(".seg-btn").forEach(btn => {
      btn.onclick = () => {
        group.querySelectorAll(".seg-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        state[key] = key === "qBits" || key === "qGroup" ? Number(btn.dataset.val) : btn.dataset.val;
        if (key === "sizeTier") {
          applyAspectPreset(state.aspect, state.sizeTier);
        }
        updateConvertPreview();
      };
    });
  });

  document.querySelectorAll(".stepper-btn").forEach(btn => {
    btn.onclick = () => {
      const k = btn.dataset.step;
      const d = Number(btn.dataset.delta);
      if (k === "frames") { state.frames = Math.max(9, Math.min(513, state.frames + d)); updateFrameLabel(); }
      if (k === "fps") { state.fps = Math.max(8, Math.min(60, state.fps + d)); updateFrameLabel(); updateVideoPill(); }
      if (k === "steps") { state.steps = Math.max(1, Math.min(150, state.steps + d)); $("stepsVal").textContent = String(state.steps); }
      if (k === "trim") { state.trim = Math.max(0, Math.min(8, state.trim + d)); $("trimVal").textContent = state.trim ? `${state.trim} (${state.trim * 4}f)` : "0 (off)"; }
    };
  });

  document.querySelectorAll("input[type='range'].slider").forEach(sl => {
    if (sl.id === "widthSlider" || sl.id === "heightSlider") return;
    sl.oninput = () => {
      const target = document.querySelector(`[data-display="${sl.id}"]`);
      if (target) {
        target.textContent = sl.id === "setMemLimit" ? `${sl.value} GB` : Number(sl.value).toFixed(sl.step.includes("05") ? 2 : 1);
      }
    };
  });

  $("randomSeedBtn").onclick = () => { $("seedInput").value = Math.floor(Math.random() * 9999999); };

  $("gemmaChip").onclick = () => {
    $("gemmaToggle").checked = !$("gemmaToggle").checked;
    $("gemmaChip").classList.toggle("active", $("gemmaToggle").checked);
  };
  $("gemmaToggle").onchange = () => { $("gemmaChip").classList.toggle("active", $("gemmaToggle").checked); };

  $("negToggleChip").onclick = () => {
    const v = $("negPromptRow").classList.toggle("visible");
    $("negToggleChip").classList.toggle("active", v);
  };

  $("promptTextarea").oninput = () => {
    $("charCount").textContent = `${$("promptTextarea").value.length} chars`;
  };

  document.querySelectorAll("[data-sample]").forEach(btn => {
    btn.onclick = () => {
      $("promptTextarea").value = btn.dataset.sample;
      $("charCount").textContent = `${btn.dataset.sample.length} chars`;
    };
  });

  // Upload handlers
  $("startFrameUploadBtn").onclick = () => $("startFrameInput").click();
  $("replaceStartFrameBtn").onclick = () => $("startFrameInput").click();
  $("startFrameInput").onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const res = await uploadFile("image", f);
      state.startImagePath = res.path;
      $("startFrameImg").src = res.url;
      $("startFrameName").textContent = res.filename;
      $("startFrameCard").style.display = "block";
      $("startFrameUploadBtn").style.display = "none";
      showToast("Start frame attached");
    } catch (err) { showToast(err.message); }
  };
  $("clearStartFrameBtn").onclick = () => {
    state.startImagePath = null;
    $("startFrameCard").style.display = "none";
    $("startFrameUploadBtn").style.display = "flex";
    $("startFrameInput").value = "";
  };

  $("endFrameUploadBtn").onclick = () => $("endFrameInput").click();
  $("endFrameInput").onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const res = await uploadFile("image", f);
      state.endImagePath = res.path;
      $("endFrameImg").src = res.url;
      $("endFrameName").textContent = res.filename;
      $("endFrameCard").style.display = "block";
      $("endImgStrengthWrap").style.display = "flex";
      $("imgFrameIdxField").style.display = "none";
      $("endFrameUploadBtn").style.display = "none";
      showToast("End frame attached");
    } catch (err) { showToast(err.message); }
  };
  $("clearEndFrameBtn").onclick = () => {
    state.endImagePath = null;
    $("endFrameCard").style.display = "none";
    $("endImgStrengthWrap").style.display = "none";
    $("imgFrameIdxField").style.display = "flex";
    $("endFrameUploadBtn").style.display = "flex";
    $("endFrameInput").value = "";
  };

  $("audioUploadBtn").onclick = () => $("audioFileInput").click();
  $("audioFileInput").onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const res = await uploadFile("audio", f);
      state.audioFilePath = res.path;
      $("audioFileName").textContent = res.filename;
      $("audioCard").style.display = "flex";
      $("audioUploadBtn").style.display = "none";
      showToast("Audio track attached");
    } catch (err) { showToast(err.message); }
  };
  $("clearAudioBtn").onclick = () => {
    state.audioFilePath = null;
    $("audioCard").style.display = "none";
    $("audioUploadBtn").style.display = "flex";
    $("audioFileInput").value = "";
  };

  $("loraDropzone").onclick = () => $("loraUploadInput").click();
  $("loraUploadInput").onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      await uploadFile("lora", f);
      showToast(`Saved ${f.name}`);
      loadModels();
    } catch (err) { showToast(err.message); }
  };

  $("addWanLoraBtn").onclick = () => {
    state.wanLoras.push({ path: "", strength: 1.0, scope: "high", custom: true });
    renderWanLoras();
  };

  $("clearAllLorasBtn").onclick = () => {
    setLtxLoraAttached("");
    state.wanLoras = [];
    renderWanLoras();
    renderLorasAndUpscalers();
    scheduleSaveUiState();
    showToast("All LoRAs unloaded from Studio");
  };

  $("clearLtxLoraBtn").onclick = () => {
    setLtxLoraAttached("");
    renderLorasAndUpscalers();
    scheduleSaveUiState();
  };

  $("clearPromptBtn").onclick = () => {
    $("promptTextarea").value = "";
    $("charCount").textContent = "0 chars";
    scheduleSaveUiState();
  };

  $("clearNegBtn").onclick = () => {
    $("negPromptInput").value = "";
    scheduleSaveUiState();
  };

  $("templatesBtn").onclick = e => {
    e.stopPropagation();
    const open = $("templatesPopover").classList.toggle("open");
    if (open) loadPrompts();
  };

  document.addEventListener("click", e => {
    if (!e.target.closest(".prompt-templates-wrap")) {
      $("templatesPopover").classList.remove("open");
    }
  });

  $("saveTemplateBtn").onclick = async () => {
    const prompt = $("promptTextarea").value.trim();
    if (!prompt) { showToast("Write a prompt first"); return; }
    const defaultTitle = prompt.slice(0, 36) + (prompt.length > 36 ? "…" : "");
    const title = window.prompt("Template name:", defaultTitle);
    if (!title || !title.trim()) return;
    try {
      await api("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          prompt,
          negative_prompt: $("negPromptInput").value.trim(),
        }),
      });
      await loadPrompts();
      showToast(`Saved template "${title.trim()}"`);
    } catch (err) { showToast(err.message); }
  };

  $("pullCivitaiBtn").onclick = pullCivitaiLora;

  $("clearStageBtn").onclick = () => clearOldRuns(true);
  $("clearLogsBtn").onclick = () => clearOldRuns(false);
  $("toggleLogsBtn").onclick = () => $("logDrawer").classList.toggle("open");
  $("closeLogsBtn").onclick = () => $("logDrawer").classList.remove("open");

  $("copyStudioCliBtn").onclick = async () => {
    const payload = buildGeneratePayload();
    if (!payload.prompt) payload.prompt = "A cinematic scene";
    try {
      const res = await api("/api/cli-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      await navigator.clipboard?.writeText(res.command);
      showToast("Copied exact CLI command");
    } catch (err) { showToast(err.message); }
  };

  $("generateBtn").onclick = async () => {
    const payload = buildGeneratePayload();
    if (!payload.prompt) { showToast("Enter a prompt first"); return; }
    const busyCount = state.jobs.filter(j => j.kind === "generate" && (j.status === "running" || j.status === "queued")).length;
    try {
      await api("/api/jobs/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (busyCount === 0) {
        $("logDrawer").classList.add("open");
        showToast("Generation started");
      } else {
        const delay = state.settings?.queue_delay_sec ?? 5;
        showToast(`Added to queue (#${busyCount + 1}) · ${delay}s pause between renders`);
      }
    } catch (err) { showToast(err.message); }
  };

  $("cancelActiveJobBtn").onclick = () => {
    const active = state.jobs.find(j => j.status === "running");
    if (active) cancelJob(active.id);
  };

  // Models & Gallery events
  $("pullModelBtn").onclick = () => pullModel($("hfRepoInput").value.trim());
  $("refreshModelsBtn").onclick = loadModels;
  $("modelFilterTabs").querySelectorAll(".underline-tab").forEach(tab => {
    tab.onclick = () => {
      $("modelFilterTabs").querySelectorAll(".underline-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      state.modelFilter = tab.dataset.filter;
      renderModels();
    };
  });

  $("gallerySearch").oninput = renderGallery;
  $("galleryModelFilter").onchange = renderGallery;
  $("refreshGalleryBtn").onclick = loadGallery;

  $("reuseInStudioBtn").onclick = () => {
    const clip = state.clips.find(c => c.id === state.selectedClipId);
    if (!clip) return;
    $("promptTextarea").value = clip.prompt || "";
    $("negPromptInput").value = clip.negative_prompt || "";
    $("seedInput").value = clip.seed || 42;
    loadClipIntoStudio(clip);
    switchView("studio");
    showToast("Loaded clip parameters into Studio");
  };

  $("galleryCopyCliBtn").onclick = async () => {
    const clip = state.clips.find(c => c.id === state.selectedClipId);
    if (clip?.command) {
      await navigator.clipboard?.writeText(clip.command);
      showToast("Copied CLI command");
    }
  };

  $("revealFinderBtn").onclick = async () => {
    const clip = state.clips.find(c => c.id === state.selectedClipId);
    if (!clip) return;
    try {
      await api("/api/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: clip.path }),
      });
    } catch (err) { showToast(err.message); }
  };

  $("deleteClipBtn").onclick = () => {
    const clip = state.clips.find(c => c.id === state.selectedClipId);
    deleteClip(clip);
  };

  // Modals
  $("openConvertBtn").onclick = () => openModal("convertModal");
  $("openSettingsBtn").onclick = () => { loadSettings(); openModal("settingsModal"); };
  document.querySelectorAll("[data-close-modal]").forEach(b => { b.onclick = () => closeModal(b.dataset.closeModal); });
  document.querySelectorAll(".modal-backdrop").forEach(bd => { bd.onclick = e => { if (e.target === bd) bd.classList.remove("open"); }; });

  $("convertFamilyTabs").querySelectorAll(".underline-tab").forEach(tab => {
    tab.onclick = () => {
      $("convertFamilyTabs").querySelectorAll(".underline-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      state.convertFamily = tab.dataset.cfamily;
      updateConvertPreview();
    };
  });

  ["convertSource", "convertOutput", "convertWanVer", "convertDtype", "quantizeToggle", "quantizeOnlyToggle"].forEach(id => {
    $(id).oninput = updateConvertPreview;
    $(id).onchange = updateConvertPreview;
  });

  $("startConvertBtn").onclick = async () => {
    try {
      await api("/api/jobs/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family: state.convertFamily,
          source: $("convertSource").value.trim(),
          output_dir: $("convertOutput").value.trim(),
          variant: state.ltxVariant,
          model_version: $("convertWanVer").value,
          dtype: $("convertDtype").value,
          quantize: $("quantizeToggle").checked,
          quantize_only: $("quantizeOnlyToggle").checked,
          bits: state.qBits,
          group_size: state.qGroup,
        }),
      });
      closeModal("convertModal");
      showToast("Conversion started");
    } catch (err) { showToast(err.message); }
  };

  $("settingsNav").querySelectorAll(".settings-nav-btn").forEach(btn => {
    btn.onclick = () => {
      $("settingsNav").querySelectorAll(".settings-nav-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".settings-content .inspector-pane").forEach(p => p.classList.toggle("active", p.id === `spane-${btn.dataset.spane}`));
    };
  });

  $("saveSettingsBtn").onclick = async () => {
    try {
      const payload = {
        ...state.settings,
        python_path: $("setPythonPath").value.trim(),
        hf_cache_dir: $("setHfCache").value.trim(),
        output_dir: $("setOutputDir").value.trim(),
        lora_dir: $("setLoraDir").value.trim(),
        civitai_api_key: $("setCivitaiKey").value.trim(),
        text_encoder_repo: $("setTextEncoder").value.trim(),
        default_max_tokens: Number($("setMaxTokens").value) || 512,
        default_temperature: Number($("setTemp").value) || 0.7,
        memory_warning_gb: Number($("setMemLimit").value) || 52,
        queue_delay_sec: Math.max(0, Math.min(60, Number($("setQueueDelay").value) || 0)),
        verbose: $("setVerbose").checked,
        debug_latents: $("setDebugLatents").checked,
        no_compile: $("setNoCompile").checked,
      };
      await api("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      closeModal("settingsModal");
      await loadSettings();
      showToast("Settings saved");
    } catch (err) { showToast(err.message); }
  };

  $("revealOutputsBtn").onclick = async () => {
    if (!state.settings?.output_dir) return;
    try {
      await api("/api/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: state.settings.output_dir }),
      });
    } catch (err) { showToast(err.message); }
  };

  $("shutdownServerBtn").onclick = async () => {
    await api("/api/shutdown", { method: "POST" }).catch(() => {});
    closeModal("settingsModal");
    showToast("Server stopped — you can close this window");
  };

  // Persist Studio controls on any interaction and before window closes
  const studioRoot = $("view-studio");
  studioRoot.addEventListener("input", scheduleSaveUiState);
  studioRoot.addEventListener("change", scheduleSaveUiState);
  studioRoot.addEventListener("click", e => {
    if (e.target.closest("button")) scheduleSaveUiState();
  });
  const flushUiState = () => {
    const data = JSON.stringify(collectUiState());
    try { localStorage.setItem(UI_STATE_KEY, data); } catch (_) {}
    navigator.sendBeacon?.("/api/ui-state", new Blob([data], { type: "application/json" }));
  };
  window.addEventListener("beforeunload", flushUiState);
  window.addEventListener("pagehide", flushUiState);

  await loadSettings();
  await restoreUiState();
  await loadPrompts();
  await pollSystem();
  await loadGallery();
  connectJobStream();
  setInterval(pollSystem, 5000);
}

document.addEventListener("DOMContentLoaded", init);
