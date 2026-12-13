"""Explicit download phase. No user media/transcripts are read.

The original JaiTTS-F5TTS ID is unavailable. Use the publisher's current
OpenJaiTTS model; its gated files require the user's own approved HF login.
"""
import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
os.environ['DO_NOT_TRACK'] = '1'
os.environ['HF_HUB_DISABLE_XET'] = '1'
os.environ['HF_HUB_DISABLE_IMPLICIT_TOKEN'] = '1'
os.environ['HF_HUB_DOWNLOAD_TIMEOUT'] = '300'
sys.path.insert(0, str(Path(sys.executable).parent.parent / 'Lib' / 'site-packages'))
parser = argparse.ArgumentParser()
parser.add_argument('root', type=Path)
parser.add_argument('--vocoder-only', action='store_true')
parser.add_argument('--use-hf-login', action='store_true')
args = parser.parse_args()
root = args.root.resolve()
os.environ['HF_HOME'] = str(root / 'cache')
from huggingface_hub import HfApi, hf_hub_download
from huggingface_hub.errors import GatedRepoError, HfHubHTTPError, LocalTokenNotFoundError

model_id = 'JTS-AI/OpenJaiTTS-v1.0'
state_file = root / 'setup-state.json'
manifest_file = root / 'model-sources.json'
manifest = json.loads(manifest_file.read_text(encoding='utf-8')) if manifest_file.exists() else []
assets = [('charactr/vocos-mel-24khz', [('config.yaml', 'vocos/config.yaml'),
                                     ('pytorch_model.bin', 'vocos/pytorch_model.bin')])]
if not args.vocoder_only:
    assets.append((model_id, [('model.pt', 'model.pt'), ('vocab.txt', 'vocab.txt')]))
try:
    for repo, files in assets:
        # Login use is opt-in and restricted to the private HF_HOME. Never read
        # browser cookies, other applications' tokens, or Git credentials.
        token = True if args.use_hf_login and repo == model_id else False
        revision = HfApi().model_info(repo, token=token).sha
        for filename, target in files:
            print(f'Downloading {repo}/{filename} at {revision}', flush=True)
            cached = hf_hub_download(repo_id=repo, filename=filename, revision=revision, token=token)
            destination = root / 'models' / target
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(cached, destination)
            with destination.open('rb') as stream:
                digest = hashlib.file_digest(stream, 'sha256').hexdigest()
            manifest = [item for item in manifest if not (item['repo'] == repo and item['file'] == filename)]
            manifest.append({'repo': repo, 'revision': revision, 'file': filename,
                             'sha256': digest, 'size': destination.stat().st_size})
            manifest_file.write_text(json.dumps(manifest, indent=2), encoding='utf-8')
            print(f'Prepared {target}: {destination.stat().st_size} bytes, SHA-256 {digest}', flush=True)
    if not args.vocoder_only:
        state_file.write_text(json.dumps({'phase': 'downloaded', 'model': model_id}), encoding='utf-8')
except (GatedRepoError, LocalTokenNotFoundError, HfHubHTTPError) as error:
    code = getattr(getattr(error, 'response', None), 'status_code', None)
    if isinstance(error, (GatedRepoError, LocalTokenNotFoundError)) or code in (401, 403):
        state_file.write_text(json.dumps({'phase': 'access_required', 'model': model_id}), encoding='utf-8')
        print('Model access required: https://huggingface.co/' + model_id, file=sys.stderr)
        print('Accept the model conditions using your own Hugging Face account. Then run Login-HuggingFace.cmd and Setup-JaiTTS.cmd -UseHuggingFaceLogin. Never paste your token into chat.', file=sys.stderr)
        sys.exit(2)
    raise
