#!/usr/bin/env python3
"""يحمّل ملفات محرك MediaPipe Selfie Segmentation مرة واحدة ويضعها في assets/mediapipe/
بعدها يعمل التطبيق بالكامل بدون إنترنت.  الاستخدام:  python3 tools/download_mediapipe.py
"""
import os, sys, urllib.request

VERSION = "0.10.14"
BASES = [f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{VERSION}/",
]
FILES = ["vision_bundle.mjs","wasm/vision_wasm_internal.js","wasm/vision_wasm_internal.wasm","wasm/vision_wasm_nosimd_internal.js","wasm/vision_wasm_nosimd_internal.wasm"]
dest = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "src", "main", "assets", "mediapipe")
os.makedirs(os.path.join(dest,"wasm"), exist_ok=True)
failed = []
for f in FILES:
    ok = False
    for base in BASES:
        try:
            data = urllib.request.urlopen(base + f, timeout=60).read()
            if len(data) < 1000: raise ValueError("ملف صغير جداً")
            open(os.path.join(dest, f), "wb").write(data)
            print(f"OK   {f}  ({len(data)//1024} KB)"); ok = True; break
        except Exception as e:
            err = e
    if not ok: print(f"FAIL {f}: {err}"); failed.append(f)
if failed: sys.exit("ناقص: " + ", ".join(failed))
print("تم. أعد بناء التطبيق في Android Studio.")
