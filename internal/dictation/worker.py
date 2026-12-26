# Processo do ditado: fica vivo com o modelo do Whisper carregado (carregar
# leva alguns segundos) e transcreve cada arquivo que o app pedir.
# Protocolo: uma linha JSON por pedido na entrada, uma linha JSON na saída.
#   {"op": "load", "model": "medium"}                 -> {"ok": true, "device": "cpu"}
#   {"op": "transcribe", "wav": "...", "model": "medium", "language": "pt"}
#                                                      -> {"text": "...", "seconds": 4.2}
import json, sys, time, wave

import numpy as np
from faster_whisper import WhisperModel

model = None
loaded = ("", "")


def load(name):
    global model, loaded
    if model is not None and loaded[0] == name:
        return loaded[1]
    last = None
    # GPU quando as bibliotecas CUDA existem; senão, processador
    for device, compute in (("cuda", "int8_float16"), ("cpu", "int8")):
        try:
            model = WhisperModel(name, device=device, compute_type=compute)
            # força carregar as bibliotecas agora (o erro de CUDA aparece aqui)
            list(model.transcribe(np.zeros(1600, dtype=np.float32), language="pt")[0])
            loaded = (name, device)
            return device
        except Exception as e:  # noqa: BLE001
            last = e
            model = None
    raise RuntimeError(f"não foi possível carregar o modelo {name}: {last}")


def read_wav(path):
    # o PyAV de algumas instalações não combina com o faster-whisper: lê o WAV aqui
    with wave.open(path) as w:
        rate, ch, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if width != 2:
        raise RuntimeError("o áudio precisa ser PCM de 16 bits")
    a = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    if rate != 16000 and len(a):
        n = int(len(a) * 16000 / rate)
        a = np.interp(np.linspace(0, len(a) - 1, n), np.arange(len(a)), a).astype(np.float32)
    return a


def handle(req):
    if req.get("op") == "load":
        return {"ok": True, "device": load(req.get("model", "medium"))}
    t = time.time()
    device = load(req.get("model", "medium"))
    audio = read_wav(req["wav"])
    if len(audio) < 16000 * 0.3:
        return {"text": "", "seconds": 0, "device": device}
    segs, _ = model.transcribe(
        audio,
        language=req.get("language") or None,
        vad_filter=True,
        beam_size=5,
        initial_prompt=req.get("prompt") or None,
    )
    text = " ".join(s.text.strip() for s in segs).strip()
    return {"text": text, "seconds": round(time.time() - t, 2), "device": device}


for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        out = handle(json.loads(line))
    except Exception as e:  # noqa: BLE001
        out = {"error": str(e)}
    sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
    sys.stdout.flush()
