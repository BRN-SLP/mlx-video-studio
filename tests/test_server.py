"""Automated tests for mlx-video Studio FastAPI backend."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

import server

client = TestClient(server.app)


def test_health_and_system():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True

    s = client.get("/api/system")
    assert s.status_code == 200
    body = s.json()
    assert body["memory"]["total_gb"] > 0
    assert "mlx_version" in body


def test_ltx_cli_builder_all_flags():
    settings = server.SettingsModel(python_path="/usr/bin/python3", verbose=True)
    req = server.GenerateRequest(
        family="ltx",
        mode="a2v",
        model_repo="prince-canuma/LTX-2.3-dev",
        pipeline="dev-two-stage-hq",
        prompt="Ocean waves at dusk",
        negative_prompt="blurry",
        width=1024,
        height=768,
        num_frames=97,
        fps=24,
        seed=42,
        steps=30,
        cfg_scale=3.0,
        audio_cfg_scale=7.0,
        cfg_rescale=0.7,
        image="/tmp/start.png",
        end_image="/tmp/end.png",
        audio=True,
        audio_file="/tmp/song.wav",
        audio_start_time=5.5,
        apg=True,
        stg_scale=1.2,
        stg_blocks="28",
        modality_scale=2.5,
        enhance_prompt=True,
        lora_path="/tmp/detailer.safetensors",
        lora_strength_stage_1=0.3,
        lora_strength_stage_2=0.6,
        stream=True,
        save_frames=True,
    )
    cmd = server.build_generate_cmd(req, settings, Path("/tmp/out.mp4"))
    assert cmd[:3] == ["/usr/bin/python3", "-m", "mlx_video.models.ltx_2.generate"]
    assert "--end-image" in cmd
    assert "--audio-file" in cmd
    assert "--audio-start-time" in cmd
    assert "--apg" in cmd
    assert "--stg-blocks" in cmd
    assert "--lora-strength-stage-1" in cmd
    assert "--enhance-prompt" in cmd
    assert "--stream" in cmd
    assert "--verbose" in cmd


def test_wan_cli_builder_dual_lora_and_trim():
    settings = server.SettingsModel(python_path="/usr/bin/python3")
    req = server.GenerateRequest(
        family="wan",
        mode="i2v",
        model_dir="/Volumes/SSD/Wan2.2-I2V-A14B-MLX",
        prompt="Cat playing piano",
        width=1280,
        height=704,
        num_frames=81,
        steps=4,
        scheduler="unipc",
        guide_scale="3.0, 4.0",
        shift=12.0,
        trim_first_frames=1,
        no_negative_prompt=True,
        loras=[
            server.LoraItem(path="/tmp/high.safetensors", strength=1.0, scope="high"),
            server.LoraItem(path="/tmp/low.safetensors", strength=0.8, scope="low"),
        ],
    )
    cmd = server.build_generate_cmd(req, settings, Path("/tmp/wan.mp4"))
    assert cmd[:3] == ["/usr/bin/python3", "-m", "mlx_video.models.wan_2.generate"]
    assert "--no-negative-prompt" in cmd
    assert "--lora-high" in cmd
    assert "--lora-low" in cmd
    assert "--trim-first-frames" in cmd
    assert "3.0,4.0" in cmd


def test_cli_preview_and_security_boundaries():
    r = client.post(
        "/api/cli-preview",
        json={"family": "ltx", "prompt": "Test scene", "width": 768, "height": 512},
    )
    assert r.status_code == 200
    assert "mlx_video.models.ltx_2.generate" in r.json()["command"]

    # Reject non-divisible dimensions
    bad_dim = client.post(
        "/api/cli-preview",
        json={"family": "ltx", "prompt": "Test", "width": 500, "height": 512},
    )
    assert bad_dim.status_code == 422

    # Path traversal blocked on media and reveal
    assert client.get("/api/media/output/..%2F..%2Fetc%2Fpasswd").status_code in (400, 404)
    assert client.post("/api/reveal", json={"path": "/etc/passwd"}).status_code == 403

    # Upload rejects disallowed extensions
    bad_up = client.post(
        "/api/uploads",
        data={"kind": "image"},
        files={"file": ("evil.sh", b"echo hi", "text/plain")},
    )
    assert bad_up.status_code == 400


def test_models_and_gallery_endpoints():
    assert client.get("/api/models").status_code == 200
    assert client.get("/api/gallery").status_code == 200
    s = client.get("/api/settings")
    assert s.status_code == 200
    assert s.json()["queue_delay_sec"] == 5


def test_ui_state_persistence_and_clear_jobs():
    # Save & read UI state roundtrip (preserving any existing user file)
    orig = server.UI_STATE_FILE.read_text(encoding="utf-8") if server.UI_STATE_FILE.exists() else None
    try:
        r_save = client.post("/api/ui-state", json={"mode": "i2v", "seed": "777", "frames": 65})
        assert r_save.status_code == 200 and r_save.json()["saved"] is True
        r_get = client.get("/api/ui-state")
        assert r_get.status_code == 200
        assert r_get.json()["seed"] == "777"
        assert r_get.json()["frames"] == 65
    finally:
        if orig is not None:
            server.UI_STATE_FILE.write_text(orig, encoding="utf-8")
        else:
            server.UI_STATE_FILE.unlink(missing_ok=True)

    # Clear finished jobs
    r_clr = client.post("/api/jobs/clear")
    assert r_clr.status_code == 200
    assert "cleared" in r_clr.json()


def test_gallery_delete_and_traversal_guard():
    # Path traversal blocked (both normalized route miss and explicit .. in clip_id)
    assert client.delete("/api/gallery/..%2Fetc%2Fpasswd").status_code in (400, 404, 405)
    assert client.delete("/api/gallery/..bad").status_code == 400
    assert client.delete("/api/gallery/nonexistent_clip_xyz").status_code == 404

    # Create temporary dummy clip + sidecars inside configured output_dir and delete via API
    settings = server.load_settings()
    out_dir = server._expand(settings.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = "_test_delete_clip_999"
    mp4 = out_dir / f"{stem}.mp4"
    meta = out_dir / f"{stem}.json"
    jpg = out_dir / f"{stem}.jpg"
    mp4.write_bytes(b"fake-mp4")
    meta.write_text('{"seed": 999}', encoding="utf-8")
    jpg.write_bytes(b"fake-jpg")
    try:
        r_del = client.delete(f"/api/gallery/{stem}")
        assert r_del.status_code == 200
        assert set(r_del.json()["removed_files"]) == {f"{stem}.mp4", f"{stem}.json", f"{stem}.jpg"}
        assert not mp4.exists() and not meta.exists() and not jpg.exists()
    finally:
        for p in (mp4, meta, jpg):
            p.unlink(missing_ok=True)


def test_lora_delete_and_security_guard():
    assert client.delete("/api/loras/..bad.safetensors").status_code == 400
    assert client.delete("/api/loras/not_a_lora.txt").status_code == 400
    assert client.delete("/api/loras/nonexistent_999.safetensors").status_code == 404

    settings = server.load_settings()
    lora_dir = server._expand(settings.lora_dir)
    lora_dir.mkdir(parents=True, exist_ok=True)
    fp = lora_dir / "_test_delete_lora.safetensors"
    fp.write_bytes(b"fake-safetensors")
    try:
        r = client.delete(f"/api/loras/{fp.name}")
        assert r.status_code == 200
        assert r.json()["deleted"] == fp.name
        assert not fp.exists()
    finally:
        fp.unlink(missing_ok=True)


def test_civitai_parser_and_prompt_templates():
    # Civitai URL / ID parsing & host allowlist
    assert server._parse_civitai_source("https://civitai.com/models/12345?modelVersionId=98765") == ("civitai.com", "version", "98765")
    assert server._parse_civitai_source("https://civitai.red/models/55555") == ("civitai.red", "model", "55555")
    assert server._parse_civitai_source("https://civitai.red/api/download/models/77777") == ("civitai.red", "version", "77777")
    assert server._parse_civitai_source("44444") == ("civitai.com", "auto", "44444")
    assert client.post("/api/loras/pull-civitai", json={"source": "https://evil.example/models/1"}).status_code == 400

    # Prompt templates CRUD roundtrip (preserving any existing user file)
    orig = server.PROMPTS_FILE.read_text(encoding="utf-8") if server.PROMPTS_FILE.exists() else None
    try:
        r_add = client.post("/api/prompts", json={
            "title": "Golden Hour",
            "prompt": "Warm sunset over ocean waves",
            "negative_prompt": "blurry",
        })
        assert r_add.status_code == 200
        pid = r_add.json()["id"]
        r_list = client.get("/api/prompts")
        assert any(p["id"] == pid for p in r_list.json()["prompts"])
        r_del = client.delete(f"/api/prompts/{pid}")
        assert r_del.status_code == 200
        assert not any(p["id"] == pid for p in client.get("/api/prompts").json()["prompts"])
    finally:
        if orig is not None:
            server.PROMPTS_FILE.write_text(orig, encoding="utf-8")
        else:
            server.PROMPTS_FILE.unlink(missing_ok=True)


def test_model_delete_and_safety_guard():
    # Must block deleting arbitrary paths or root cache directories
    assert client.post("/api/models/delete", json={"local_path": "/etc"}).status_code == 403
    settings = server.load_settings()
    local_dir = server._expand(settings.local_models_dir)
    assert client.post("/api/models/delete", json={"local_path": str(local_dir)}).status_code == 403

    # Direct child directory inside local_models_dir can be deleted safely
    dummy = local_dir / "_test_delete_model_dir"
    dummy.mkdir(parents=True, exist_ok=True)
    (dummy / "config.json").write_text("{}", encoding="utf-8")
    try:
        r = client.post("/api/models/delete", json={"local_path": str(dummy)})
        assert r.status_code == 200
        assert not dummy.exists()
    finally:
        if dummy.exists():
            import shutil
            shutil.rmtree(dummy, ignore_errors=True)
