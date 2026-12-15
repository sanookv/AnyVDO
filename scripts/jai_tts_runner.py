"""JaiTTS-Easy adapter. Local assets only; no web UI, ASR or network access.

Upstream API reviewed at c95d6594580d981470ddd278b4e887508cb13a87.
The downloaded upstream code retains its original licenses.
"""
import json
import os
import sys
import platform
import shutil
import time
import wave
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
# The optional CUDA environment contains only the official torch/audio wheels;
# all other dependencies remain in the already reviewed CPU environment.
cpu_libraries = root / 'repo' / '.venv-tts' / 'Lib' / 'site-packages'
if str(cpu_libraries) not in sys.path:
    sys.path.append(str(cpu_libraries))
allowed_tools.update((root.parent / name).resolve() for name in ('ffmpeg.exe', 'ffprobe.exe'))
sys.path.insert(0, str(root / "repo"))
# pydub and its ffprobe subprocess use the bundled FFmpeg.
os.environ["PATH"] = str(root.parent) + os.pathsep + os.environ.get("PATH", "")
os.environ["HF_HOME"] = str(root / "cache")
os.environ["MPLCONFIGDIR"] = str(request_file.parent / "mpl")
os.environ['PYTHAINLP_DATA'] = str(root / 'cache' / 'pythainlp')
os.environ['PYTHAINLP_OFFLINE'] = '1'


def valid_audio(file):
    try:
        with wave.open(str(file), 'rb') as audio:
            frames = audio.getnframes()
            return frames > 0 and len(audio.readframes(frames)) == frames * audio.getnchannels() * audio.getsampwidth()
    except (OSError, EOFError, wave.Error):
        return False


# Report durable work before importing/loading the neural model. A fully cached
# batch can proceed to muxing without loading torch or allocating GPU memory.
cached_prefix = 0
if request.get('resume') and request.get('cues'):
    for index in range(len(request['cues'])):
        if not valid_audio(request_file.parent / f'voice-{index:05d}.wav'):
            break
        cached_prefix = index + 1
        print(json.dumps({'completed': cached_prefix, 'total': len(request['cues']), 'reused': True}), flush=True)
    if cached_prefix == len(request['cues']):
        sys.exit(0)

if request.get('benchmark'):
    print(json.dumps({'stage': 'import_torch'}), flush=True)
import torch
threads = request.get('cpu_threads')
if threads is not None:
    if not isinstance(threads, int) or not 1 <= threads <= 64:
        raise ValueError('cpu_threads must be between 1 and 64')
    torch.set_num_threads(threads)
    torch.set_num_interop_threads(1)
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
if request.get('benchmark'):
    print(json.dumps({'stage': 'load_model', 'device': device, 'threads': torch.get_num_threads()}), flush=True)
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
if request.get('benchmark'):
    print(json.dumps({'stage': 'model_loaded', 'device': device}), flush=True)
if request.get("check_only"):
    print(json.dumps({"loaded": True, "device": device}), flush=True)
else:
    if not request.get("text", "").strip():
        raise RuntimeError("Reference transcript is required; automatic ASR is disabled")
    timed = request.get('timing_mode') in ('subtitle-v1', 'natural-v1')
    if timed:
        import re
        import torchaudio
        from pythainlp.tokenize import syllable_tokenize
        from flowtts.infer.utils_infer import preprocess_ref_audio_text, infer_batch_process
        processed_reference, reference_text = preprocess_ref_audio_text(request['reference'], request['text'], clip_short=False)
        try:
            reference_audio, reference_rate = torchaudio.load(processed_reference)
        finally:
            Path(processed_reference).unlink(missing_ok=True)
        reference_seconds = reference_audio.shape[-1] / reference_rate
    for index, cue in enumerate(request["cues"]):
        if index < cached_prefix:
            continue
        output = request_file.parent / f"voice-{index:05d}.wav"
        if request.get('resume') and valid_audio(output):
            print(json.dumps({'completed': index + 1, 'total': len(request['cues']), 'reused': True}), flush=True)
            continue
        temporary = output.with_suffix('.partial.wav')
        started = time.monotonic()
        with torch.inference_mode():
            if timed:
                slot = float(cue['end']) - float(cue['start'])
                if not 0 < slot <= 120:
                    raise ValueError('Invalid subtitle speech duration')
                syllables = sum(1 for token in syllable_tokenize(cue['text'], engine='dict', keep_whitespace=False) if re.search(r'[\w\u0e00-\u0e7f]', token))
                target = max(0.5, syllables / 4.0 + 0.25)
                if request.get('timing_mode') == 'subtitle-v1':
                    target = min(slot, target)
                torch.manual_seed(42 + index)
                # A single speech group avoids the byte-ratio estimator and
                # avoids applying the requested duration separately to batches.
                generated, _, _ = next(infer_batch_process(
                    (reference_audio, reference_rate), reference_text, [cue['text']],
                    model.ema_model, model.vocoder, mel_spec_type=model.mel_spec_type,
                    progress=None, nfe_step=request.get('nfe', 32), cfg_strength=2.5,
                    sway_sampling_coef=0.0, fix_duration=reference_seconds + target,
                    device=device))
                model.export_wav(generated, str(temporary), False)
            else:
                pipe(text=cue["text"], ref_voice=request["reference"], ref_text=request["text"],
                     output_file=str(temporary), speed=1.0, check_duration=False)
        if not valid_audio(temporary):
            raise RuntimeError(f"JaiTTS did not generate audio for cue {index}")
        temporary.replace(output)
        print(json.dumps({"completed": index + 1, "total": len(request["cues"]), 'seconds': round(time.monotonic() - started, 3), 'device': device, 'threads': torch.get_num_threads()}), flush=True)
