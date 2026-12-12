# AnyVDO

Personal video downloader targeting Windows and Android. Keep downloads on the device; no required cloud backend.

## Current implementation

- Windows: dependency-free Node.js 22 local HTTP app. `node server.mjs`; tests: `node --test`.
- Native downloader adapter: yt-dlp, optional FFmpeg; binaries are local and excluded from source archives.
- Windows editor: src/editor.mjs handles local import, previews, single-track trim/split/reorder/speed/volume export via FFmpeg. Browser UI is public/editor.js. Draft and export history live under data/editor; media routes require the session token and support byte ranges. Preview is per clip; ratio/crop is applied at export. Never overwrite source videos.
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
