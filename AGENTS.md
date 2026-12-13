# AnyVDO

Personal video downloader targeting Windows and Android. Keep downloads on the device; no required cloud backend.

## Current implementation

- Windows: dependency-free Node.js 22 local HTTP app. `node server.mjs`; tests: `node --test`.
- Native downloader adapter: yt-dlp, optional FFmpeg; binaries are local and excluded from source archives.
- Windows editor: src/editor.mjs handles local import, previews, single-track trim/split/reorder/speed/volume export via FFmpeg. Browser UI is public/editor.js. Draft and export history live under data/editor; media routes require the session token and support byte ranges. Preview is per clip; ratio/crop is applied at export. Never overwrite source videos.
- Local YouTube translation: src/translations.mjs orchestrates Whisper, loopback Ollama and ThaiDubbing (JaiTTS by default). Processing must remain local; no cloud translation/dubbing or uploads of private media/text. Whisper is installed; actual local Ollama translation passed with invented test sentences. JaiTTS runtime and public Vocos assets are installed, and the OpenJaiTTS checkpoint/vocabulary are installed. Actual offline CPU load, Thai speech generation and MP4 mux pass using the production pipeline with an upstream demo reference and invented text. User reference settings remain unconfigured/unchanged.
- Android: Flutter/Kotlin templates under mobile/template, generated via mobile/bootstrap.ps1. Not yet compiled or tested in this environment. Do not claim APK readiness without a successful build and device verification.

## Implementation rules

- Never pass user input through a shell. Launch tools with argument arrays and a URL separator where supported.
- Bind the Windows service to loopback only. Keep Host/Origin and anti-CSRF token checks.
- Validate HTTP/HTTPS URLs and quality selections in the backend.
- Do not automatically import cookies, passwords, or private account data.
- Use media owned by the tester or explicitly permitted fixtures for download tests.
- Never claim all websites are supported. Expose missing tools and real errors.
- Do not commit binaries, downloaded videos, history, cookies, SDKs, or generated build outputs.
- Preserve existing work when generating platform scaffolding.
- Before declaring completion, run relevant tests and explicitly report missing SDKs, network access, native runtimes, or unverified integrations.

## Verified installation (0.3.4)

- uv 0.13.15, Python 3.11.18, torch/torchaudio 2.8 CPU, f5-tts 1.2.0; 146 compatible packages. scripts/jaitts-runtime-lock.txt records the environment. Intel i7-7700, 32 GB RAM, GTX 1050 Ti 4 GB; CPU used, CUDA untested.
- User accepted OpenJaiTTS model conditions and completed private CLI login. Official assets at revision e71ed598ff5c8a10c95331c7303e8409fbaf4806 are installed. Checkpoint: 1,348,634,784 bytes, SHA-256 7af61790b868b99e8708308af4827d42907a4dd8b98a901e5947d9b53dc3815f. Vocabulary: 11,415 bytes, SHA-256 5e953a2ff710cfeb473506743cec997fd2cde832ef9ad941301f932932e3e15f.
- Actual offline model load passed. Real scripts/smoke-jaitts.mjs passed in 100 seconds: generated Thai speech, aligned stereo WAV, MP4 with Thai/English audio and Thai subtitle tracks, source hash unchanged. Evidence: tmp/jai-smoke-YDcVOF/report.json. The test reference is a bundled upstream demo; the Thai sentence/video are invented. Voice settings are isolated in the test directory, not user data/jaitts.
- Actual local Ollama translation passed with gemma4:12b-it-qat and invented English sentences. Vocos decoded an invented mel input into finite samples. Real speech quality beyond this short smoke test and long-form performance are not benchmarked.
- ready.json records model installation/load; full app dubbing also requires the user to configure an authorized WAV reference and exact transcript. Do not silently select a speaker or copy demo voice preferences into user settings.
- User explicitly replied: “อนุญาต dc.services.visualstudio.com เฉพาะติดตั้งและทดสอบด้วยข้อมูลตัวอย่าง” after being told its telemetry payload is unknown. This resolves the previous review-context blocker for install/sample tests. Do not ask again for the same authorized scope. It does not authorize cloud translation/dubbing or uploads of private media/text. PowerShell 7.7 startup telemetry is a plausible source, not proved attribution. Continue inheriting opt-out flags.
- The old JaiTTS-Easy JTS-AI/JaiTTS-F5TTS ID returns 401; current official gated model is JTS-AI/OpenJaiTTS-v1.0. Login-HuggingFace.cmd uses official CLI into private bin/jaitts/cache, without Git credentials. Setup-JaiTTS.cmd -UseHuggingFaceLogin explicitly opts into that login; default setup token=False. Never print/export credentials or extract browser cookies.
- Private -I -S runner skips startup hooks/.pth, blocks Python network and shell/toolchain operations, allows only bundled FFmpeg/ffprobe children. This is not an OS-level firewall guarantee.
- Installer uses checksum-pinned portable uv/source and prebuilt dependencies; three reviewed checksum-pinned pure Python sources build offline with child processes denied. New installations create readiness only after an actual model load.
- Source archives exclude all bin assets except bin/README.md, credentials, histories, test media and personal data. Regression tests simulate neural models and use real FFmpeg with generated tones; actual-model smoke tests run only when explicitly invoked.
