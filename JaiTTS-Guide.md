# AnyVDO 0.3.4 — local Thai dubbing

## Verified installation on this PC

- Portable uv 0.13.15, Python 3.11.18, torch/torchaudio 2.8 CPU and f5-tts 1.2.0.
  All 146 installed packages pass uv pip check. The GTX 1050 Ti 4 GB is not used;
  CUDA installation is untested.
- OpenJaiTTS model/vocabulary downloaded after the user accepted the conditions
  and completed the private Hugging Face CLI login. Model revision:
  e71ed598ff5c8a10c95331c7303e8409fbaf4806.
- model.pt: 1,348,634,784 bytes, SHA-256
  7af61790b868b99e8708308af4827d42907a4dd8b98a901e5947d9b53dc3815f.
- vocab.txt: 11,415 bytes, SHA-256
  5e953a2ff710cfeb473506743cec997fd2cde832ef9ad941301f932932e3e15f.
- The guarded -I -S runner successfully loads the actual model on CPU offline.
  ready.json records that load. No user reference voice is configured/changed.
- Vocos weights (54,365,991 bytes), revision
  0feb3fdd929bcd6649e0e7c5a688cf7dd012ef21, loaded offline and decoded an invented
  zero mel input into 7,936 finite samples.
- Actual local Ollama translation passed with gemma4:12b-it-qat and two invented
  English sentences. No private user video, voice reference or transcript was
  used in testing.
- The real production smoke test passed in 100 seconds: generated Thai speech,
  aligned a stereo WAV, created an MP4 with Thai/English audio and Thai subtitles,
  and verified the generated source video hash was unchanged. Peak PCM level was
  15,760. Evidence: tmp/jai-smoke-YDcVOF/report.json.
- Regression tests use simulated neural models and generated audio with real
  FFmpeg. The actual-model smoke test is separate and explicit. This short
  functional test is not a pronunciation, voice quality or long-form benchmark.

## Installation/testing consent

After earlier review-context interruptions, the user explicitly authorized
dc.services.visualstudio.com telemetry for installation and sample-data testing,
with its unknown payload explained. The subsequent real-model smoke test
completed successfully. This resolves that authorization blocker for this scope;
it does not authorize cloud dubbing or private media/text uploads. Known opt-out
variables remain enabled.

PowerShell 7.7 is the command host. Microsoft documents startup telemetry and
requires opt-out before process startup. This is a possible source, not proved
attribution. The CMD launcher sets opt-outs before its child shell starts, but
cannot alter an already-running parent tool host. Documentation:
https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_telemetry

## Configure your reference voice

Close the old AnyVDO window, reopen Start-AnyVDO.cmd and refresh with Ctrl+F5.
In the translation section, expand the JaiTTS voice settings. Supply a clean
local WAV (3–12 seconds, preferably Thai) of your voice or a voice you may use,
plus its exact spoken transcript. Start with Auto/CPU and 32 steps. The app
copies/normalizes it locally and locks changes during pending jobs. Installing
the model does not automatically select a speaker or clone a YouTube speaker.

Whisper transcribes English, Ollama translates it, JaiTTS generates Thai speech,
and FFmpeg aligns speech with cue intervals and exports SRT/VTT, WAV and MP4.
Original audio is retained as a second track when present. Original videos are
preserved. Dense dialogue is accelerated to fit; this is not lip synchronization
or music separation/mixing.

## Reproduce on another PC

The old JaiTTS-Easy model ID JTS-AI/JaiTTS-F5TTS returned 401. The publisher's
currently listed open model is JTS-AI/OpenJaiTTS-v1.0:
https://huggingface.co/JTS-AI/OpenJaiTTS-v1.0

Another PC/account must review and accept that model's conditions, including
sharing Hugging Face account information with the publisher. Run
Login-HuggingFace.cmd to authenticate locally, then
Setup-JaiTTS.cmd -UseHuggingFaceLogin. Never paste passwords/tokens into chat.
Only this explicit setup option reads the private bin/jaitts/cache login;
normal setup uses token=False. No browser cookies or Git credentials are used.

Setup downloads SHA-256-pinned portable uv and the reviewed JaiTTS-Easy source
at c95d6594580d981470ddd278b4e887508cb13a87. No system Git/uv is needed. Node.js
and internet for software/model downloads are required. Runtime versions are
recorded in scripts/jaitts-runtime-lock.txt. Prebuilt wheels are used except
three explicitly reviewed checksum-pinned pure Python archives, built with
network and child processes blocked. No C/C++ compiler is invoked. CUDA setup
is optional for compatible hardware and is not verified on this PC.

Downloads never read private media/transcripts. Model sources/hashes are in
bin/jaitts/model-sources.json. Setup creates ready.json only after an actual
offline model load and dependency check succeed. No binaries, weights, voice
recordings, histories or credentials are included in source archives.

## Explicit real-model smoke test

node scripts/smoke-jaitts.mjs uses a bundled upstream demo reference, invented
Thai text and a generated video. Its private reference settings are isolated
under tmp/jai-smoke-*; user settings/history are never changed. A successful run
writes report.json with speech and output-track checks. The completed run is
recorded under tmp/jai-smoke-YDcVOF. On the Intel i7-7700 CPU, its short Thai
sentence plus model startup and 18-second video export took about 100 seconds.
Expect longer videos to require substantial time; no GPU acceleration was used.

## Performance and resumable dubbing

NFE 16 is available for faster synthesis; compare its pronunciation with NFE 32
before choosing it for important output. The local `bin/jaitts/performance.json`
profile selects a measured CPU thread count and, after a successful CUDA test,
the separate `repo/.venv-tts-cuda` runtime. The original CPU environment remains
available for fallback. CUDA memory/availability errors retry on CPU using the
completed clips rather than discarding the batch.

Interrupted dubbing keeps its translations and finished WAV clips. Use
**ทำต่อจากที่บันทึกไว้** to continue without running Whisper/Ollama again.
Checkpoints validate the reference audio, transcript, translated cues and model
manifest; changing those inputs requires a new job. Changing NFE/device can
reuse completed clips. New clips are published atomically after WAV validation.

For explicit sample-only measurements run
`node scripts/benchmark-jaitts.mjs cpu` or
`node scripts/benchmark-jaitts.mjs cuda` with no competing synthesis jobs.
The script uses the bundled reference and invented Thai sentences, writes its
reports under `tmp/`, and leaves user voice settings/history unchanged. CUDA
measurements include a longer cue to check memory capacity, not just startup.

Verified locally on 2026-12-15 with an Intel i5-14500 and NVIDIA MX570 A 4 GB:
eight threads and NFE 16 took 59.094 seconds on CPU versus 5.562 seconds on CUDA
for the same short sentence, excluding model startup. CUDA also generated a
49.29-second sample in 23.578 seconds. These sample timings do not predict an
entire video's speed. The GPU production smoke test passed Thai/English audio,
Thai subtitles, non-silent speech and unchanged source checks in 50 seconds
including startup/export (`tmp/jai-smoke-zFSdae/report.json`). Reports are in
`tmp/jai-benchmark-cpu-Ywp2BI/` and `tmp/jai-benchmark-cuda-FBFYjk/`.
After CUDA has been verified, `node scripts/smoke-jaitts.mjs --cuda` repeats the
isolated GPU pipeline check and fails if synthesis falls back to CPU.

## Speech timing and quality

Subtitle dubbing groups adjacent cues into phrases of up to 16 seconds, while
retaining the original SRT/VTT timings. The runner uses a single inference batch
with a subtitle-bounded duration and a local Thai syllable estimate, avoiding the
English-reference/Thai UTF-8 byte-ratio duration heuristic. Post-processing will
not accelerate speech beyond 1.15x; oversized speech fails instead of producing
an unintelligibly compressed track. Quality-oriented settings use NFE 32.

**สร้างเสียงใหม่** creates fresh output files using the saved translation, without
running speech recognition/translation again or overwriting earlier results.
Old synthesis checkpoints are incompatible with the new timing mode. Passing
waveform/track checks alone does not establish pronunciation or intelligibility;
audition representative phrases, especially when changing the reference voice.

## Runtime privacy and attribution

Python starts with -I -S to skip startup hooks/.pth files. The runner requires
local model/vocabulary/vocoder paths, sets HF/Transformers offline modes, denies
Python network operations and allows only bundled FFmpeg/ffprobe subprocesses.
Shells/compiler toolchains are denied. Reference text is mandatory, preventing
reference-ASR fallback downloads. These are application safeguards, not an OS
firewall guarantee.

Upstream code: https://github.com/aiunlocked1412/JaiTTS-Easy
Current model: https://huggingface.co/JTS-AI/OpenJaiTTS-v1.0
The source keeps upstream LICENSE/THIRD_PARTY_NOTICES. The current model card
lists CC BY-NC 4.0. OpenJaiTTS is the open member of this family; do not attribute
the flagship JaiTTS paper's benchmark results to this smoke test or model.
