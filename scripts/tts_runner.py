"""Synthesize a cue list entirely locally. Inputs are files created by AnyVDO."""
import json
import os
import sys
import wave
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"

def offline_guard(event, args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise RuntimeError("Network access is disabled during local voice synthesis")

sys.addaudithook(offline_guard)
import onnxruntime
onnxruntime.disable_telemetry_events()
from piper_tts import PiperVoice

def main():
    model, request = sys.argv[1:3]
    data = json.loads(Path(request).read_text(encoding="utf-8"))
    directory = Path(request).resolve().parent
    voice = PiperVoice.load(model)
    for index, cue in enumerate(data):
        output = directory / ("voice-%05d.wav" % index)
        with wave.open(str(output), "wb") as handle:
            voice.synthesize_wav(cue["text"], handle)
        print(json.dumps({"completed": index + 1, "total": len(data)}), flush=True)

if __name__ == "__main__":
    main()
