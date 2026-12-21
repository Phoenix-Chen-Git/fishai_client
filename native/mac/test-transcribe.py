"""Run with python3 native/mac/test-transcribe.py [Mandarin.wav] after build.sh."""

import json
from pathlib import Path
import select
import subprocess
import sys
import tempfile
import time
import wave


HERE = Path(__file__).resolve().parent
BINARY = HERE.parents[1] / "resources/bin/fish-native-mac"


def batch(proc, *requests):
    started, replies = {}, {}
    for request in requests:
        line = (json.dumps(request) + "\n").encode()
        started[request["id"]] = time.perf_counter_ns()
        proc.stdin.write(line)
    while started:
        if not select.select([proc.stdout], [], [], 10)[0]:
            raise TimeoutError(f"No reply for {list(started)}")
        line = proc.stdout.readline()
        end = time.perf_counter_ns()
        reply = json.loads(line)
        if reply.get("event") == "interrupt":
            continue
        key = reply["id"]
        elapsed = end - started.pop(key)
        print(f"{elapsed / 1e6:.6f} ms  {line.decode().strip()}", flush=True)
        replies[key] = reply
    return replies


def smoke(proc, speech, silence):
    doctor = batch(proc, {"id": "doctor", "op": "doctor"})["doctor"]
    assert doctor["ok"]
    request = {"id": "speech", "op": "transcribe", "wavPath": str(speech), "locale": "zh_CN"}
    results = batch(proc, request, {"id": "cursor", "op": "cursor"}, {"id": "cancel_all", "op": "cancel_all"})
    assert results["cursor"]["ok"] and results["cancel_all"]["ok"]
    quiet = batch(proc, {"id": "silence", "op": "transcribe", "wavPath": str(silence)})["silence"]
    spoken = results["speech"]
    if spoken.get("fallback") and quiet.get("fallback"):
        raise SystemExit(f"Live ASR unavailable ({spoken['error']}, {quiet['error']})")
    warm = batch(proc, {**request, "id": "warm", "locale": "zh"})["warm"]
    for reply in (spoken, quiet, warm):
        assert reply["ok"] and reply["engine"] == "apple-speech", reply
        assert reply["locale"].startswith("zh"), reply
    assert spoken["text"].strip() and warm["text"].strip() and quiet["text"] == ""


with tempfile.TemporaryDirectory(dir=HERE) as temp:
    speech, silence = Path(temp) / "speech.wav", Path(temp) / "silence.wav"
    if len(sys.argv) > 1:
        speech = Path(sys.argv[1]).resolve()
    else:
        source = Path(temp) / "speech.aiff"
        subprocess.run(["say", "-v", "Tingting", "-o", source, "你好，今天天气很好。"], check=True)
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", source, speech], check=True)
    with wave.open(str(speech), "rb") as wav:
        assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) == (1, 2, 16000)
        if not any(wav.readframes(wav.getnframes())):
            raise SystemExit("No speech samples in the input WAV")
    with wave.open(str(silence), "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(32000))
    with subprocess.Popen([BINARY], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0) as proc:
        try:
            smoke(proc, speech, silence)
            proc.stdin.close()
            status = proc.wait(timeout=5)
            assert status == 0
        finally:
            if proc.poll() is None:
                proc.kill()
