# Local, compiler-free JaiTTS setup. No user media or transcripts are read.
[CmdletBinding()]
param([switch]$Cuda,[switch]$UseHuggingFaceLogin)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$destination = Join-Path $projectRoot 'bin\jaitts'
$repo = Join-Path $destination 'repo'
$revision = 'c95d6594580d981470ddd278b4e887508cb13a87'
function Check-Exit { if ($LASTEXITCODE -ne 0) { throw "Command failed ($LASTEXITCODE)" } }
try {
    $env:VSCMD_SKIP_SENDTELEMETRY='1'
    $env:DOTNET_CLI_TELEMETRY_OPTOUT='1'
    $env:POWERSHELL_TELEMETRY_OPTOUT='1'
    $env:HF_HUB_DISABLE_TELEMETRY='1'
    $env:HF_HUB_DISABLE_IMPLICIT_TOKEN='1'
    $env:HF_HUB_DISABLE_XET='1'
    $env:HF_HUB_DOWNLOAD_TIMEOUT='300'
    $env:DO_NOT_TRACK='1'
    $env:GRADIO_ANALYTICS_ENABLED='False'
    $env:WANDB_MODE='disabled'
    $env:HF_HOME=Join-Path $destination 'cache'
    $env:UV_CACHE_DIR=Join-Path $destination 'uv-cache'
    $env:UV_PYTHON_INSTALL_DIR=Join-Path $destination 'python'
    $env:UV_SYSTEM_CERTS='true'
    $env:UV_NO_BUILD='true'
    $env:PATH=(Join-Path $projectRoot 'bin')+[IO.Path]::PathSeparator+$env:PATH
    & node (Join-Path $PSScriptRoot 'bootstrap-jaitts.mjs')
    Check-Exit
    $actual = Get-Content -LiteralPath (Join-Path $destination 'source-revision.txt') -Raw
    if ($actual.Trim() -ne $revision) { throw 'Existing source revision differs; preserve it and inspect it first.' }
    $env:SSL_CERT_FILE=Join-Path $destination 'certs.pem'
    $uv=Join-Path $destination 'tools\uv.exe'
    $readyFile = Join-Path $destination 'ready.json'
    if (Test-Path -LiteralPath $readyFile) { Remove-Item -LiteralPath $readyFile }
    $venv = Join-Path $repo '.venv-tts'
    if (-not (Test-Path -LiteralPath $venv)) { & $uv venv --python 3.11 $venv; Check-Exit }
    $python = Join-Path $venv 'Scripts\python.exe'
    & $uv pip install --only-binary :all: --python $python 'setuptools==84.2.1' 'wheel==0.48.0'
    Check-Exit
    & node (Join-Path $PSScriptRoot 'prepare-jaitts-wheels.mjs')
    Check-Exit
    foreach ($name in @('encodec-0.1.1','antlr4-python3-runtime-4.9.3','transformers-stream-generator-0.0.5')) {
        & $python -I -S (Join-Path $PSScriptRoot 'build-reviewed-wheel.py') (Join-Path $destination ("sources\"+$name+'.tar.gz')) (Join-Path $destination 'wheels')
        Check-Exit
    }
    if ($Cuda) {
        & $uv pip install --only-binary :all: --python $python 'torch==2.8.0' 'torchaudio==2.8.0' --index-url https://download.pytorch.org/whl/cu128
        Check-Exit
    }
    & $uv pip install --only-binary :all: --find-links (Join-Path $destination 'wheels') --python $python -r (Join-Path $repo 'requirements-tts.txt') -c (Join-Path $PSScriptRoot 'jaitts-constraints.txt') -c (Join-Path $PSScriptRoot 'jaitts-runtime-lock.txt') 'httpx[socks]'
    Check-Exit
    $downloadOptions=@()
    if($UseHuggingFaceLogin){$downloadOptions+='--use-hf-login'}
    & $python -I -S (Join-Path $PSScriptRoot 'prepare_jaitts_models.py') $destination @downloadOptions
    Check-Exit
    $checkFile = Join-Path $destination 'check.json'
    @{ root=$destination; check_only=$true; device='auto' } | ConvertTo-Json | Set-Content -LiteralPath $checkFile -Encoding UTF8
    & $python -I -S (Join-Path $PSScriptRoot 'jai_tts_runner.py') $checkFile
    Check-Exit
    & $uv pip check --python $python
    Check-Exit
    & $uv pip freeze --python $python | Set-Content -LiteralPath (Join-Path $destination 'installed-requirements.txt') -Encoding UTF8
    @{ revision=$revision; checked_at=[DateTime]::UtcNow.ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath $readyFile -Encoding UTF8
    Write-Host 'JaiTTS model loaded offline. Open AnyVDO and save your reference WAV and exact transcript.'
} catch { Write-Error $_; exit 1 }
