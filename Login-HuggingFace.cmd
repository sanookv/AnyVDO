@echo off
cd /d "%~dp0"
set "POWERSHELL_TELEMETRY_OPTOUT=1"
set "HF_HUB_DISABLE_TELEMETRY=1"
set "HF_HUB_DISABLE_IMPLICIT_TOKEN=1"
set "DO_NOT_TRACK=1"
set "HF_HOME=%~dp0bin\jaitts\cache"
set "SSL_CERT_FILE=%~dp0bin\jaitts\certs.pem"
if not exist "%~dp0bin\jaitts\repo\.venv-tts\Scripts\hf.exe" (
  echo Install the JaiTTS runtime first using Setup-JaiTTS.cmd.
  pause
  exit /b 1
)
echo Sign in to your own Hugging Face account. Do not paste tokens into chat.
echo Access approval: https://huggingface.co/JTS-AI/OpenJaiTTS-v1.0
"%~dp0bin\jaitts\repo\.venv-tts\Scripts\hf.exe" auth login --no-add-to-git-credential
if errorlevel 1 (
  echo Login did not complete. No model access is assumed.
  pause
  exit /b 1
)
echo Login completed. Ask AnyVDO setup to use this login explicitly:
echo Setup-JaiTTS.cmd -UseHuggingFaceLogin
pause
