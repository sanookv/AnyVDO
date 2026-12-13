"""JaiTTS-Easy adapter. Local assets only; no web UI, ASR or network access.

Upstream API reviewed at c95d6594580d981470ddd278b4e887508cb13a87.
The downloaded upstream code retains its original licenses.
"""
import json
import os
import sys
import platform
import shutil
from pathlib import Path

for key, value in {
    "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_DISABLE_TELEMETRY": "1", "DO_NOT_TRACK": "1",
    "GRADIO_ANALYTICS_ENABLED": "False", "WANDB_MODE": "disabled",
    "PYTHONUTF8": "1",
}.items():
    os.environ[key] = value


allowed_tools = set()


def deny_network(event, args):
    if event in {"socket.connect", "socket.connect_ex", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("AnyVDO JaiTTS: network access disabled during synthesis")
    if event == 'subprocess.Popen':
        executable = str(args[0])
        resolved = shutil.which(executable) or executable
        if Path(resolved).resolve() not in allowed_tools:
            raise RuntimeError('AnyVDO JaiTTS: only bundled FFmpeg/ffprobe may be launched')
    if event in {'os.system', 'os.exec', 'os.posix_spawn', 'os.spawn'}:
        raise RuntimeError('AnyVDO JaiTTS: shell/toolchain execution disabled')


sys.addaudithook(deny_network)
if sys.platform == 'win32':
    version = sys.getwindowsversion()
    platform._uname_cache = platform.uname_result('Windows', '', str(version.major),
                                                 f'{version.major}.{version.minor}.{version.build}', 'AMD64')
# Called with -I -S: skip sitecustomize and .pth startup code. Add only the
# private environment's libraries after installing network/process guards.
sys.path.insert(0, str(Path(sys.executable).parent.parent / 'Lib' / 'site-packages'))
sys.stdout.reconfigure(encoding="utf-8")
request_file = Path(sys.argv[1]).resolve()
request = json.loads(request_file.read_text(encoding="utf-8-sig"))
root = Path(request["root"]).resolve()
allowed_tools.update((root.parent / name).resolve() for name in ('ffmpeg.exe', 'ffprobe.exe'))
sys.path.insert(0, str(root / "repo"))
# pydub and its ffprobe subprocess use the bundled FFmpeg.
os.environ["PATH"] = str(root.parent) + os.pathsep + os.environ.get("PATH", "")
os.environ["HF_HOME"] = str(root / "cache")
os.environ["MPLCONFIGDIR"] = str(request_file.parent / "mpl")

import torch
from flowtts.load_flowtts import FlowTTS
from flowtts.inference import FlowTTSPipeline, ModelConfig, AudioConfig

if request.get('check_imports'):
    print(json.dumps({'imports': True, 'torch': torch.__version__, 'cuda': torch.cuda.is_available()}), flush=True)
    sys.exit(0)
if request.get('check_vocoder'):
    from flowtts.infer.utils_infer import load_vocoder
    vocoder = load_vocoder('vocos', True, str(root / 'models' / 'vocos'), device='cpu')
    with torch.inference_mode():
        generated = vocoder.decode(torch.zeros(1, 100, 32))
    print(json.dumps({'vocoder': True, 'samples': int(generated.numel()),
                      'finite': bool(torch.isfinite(generated).all())}), flush=True)
    sys.exit(0)

device = request.get("device", "auto")
if device == "auto":
    device = "cuda" if torch.cuda.is_available() else "cpu"
if device == "cuda" and not torch.cuda.is_available():
    raise RuntimeError("CUDA is unavailable; choose CPU or install CUDA-enabled PyTorch")
model = FlowTTS(
    device=device, language="th", model_type="F5", vocoder_name="vocos",
    local_path=str(root / "models" / "vocos"),
    checkpoint=str(root / "models" / "model.pt"),
    vocab_file=str(root / "models" / "vocab.txt"), use_ema=True,
)
pipe = FlowTTSPipeline(
    model=model, model_config=ModelConfig(device=device, language="th"),
    audio_config=AudioConfig(nfe_step=request.get("nfe", 32), cfg_strength=2.5),
    temp_dir=str(request_file.parent / "pipeline"),
)
if request.get("check_only"):
    print(json.dumps({"loaded": True, "device": device}), flush=True)
else:
    if not request.get("text", "").strip():
        raise RuntimeError("Reference transcript is required; automatic ASR is disabled")
    for index, cue in enumerate(request["cues"]):
        output = request_file.parent / f"voice-{index:05d}.wav"
        pipe(text=cue["text"], ref_voice=request["reference"], ref_text=request["text"],
             output_file=str(output), speed=1.0, check_duration=False)
        if not output.is_file() or output.stat().st_size < 44:
            raise RuntimeError(f"JaiTTS did not generate audio for cue {index}")
        print(json.dumps({"completed": index + 1, "total": len(request["cues"])}), flush=True)
