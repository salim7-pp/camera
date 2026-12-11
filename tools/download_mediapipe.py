#!/usr/bin/env python3
"""يحمّل ملفات محرك MediaPipe Selfie Segmentation مرة واحدة ويضعها في assets/mediapipe/
بعدها يعمل التطبيق بالكامل بدون إنترنت.  الاستخدام:  python3 tools/download_mediapipe.py
"""
import os, sys, urllib.request

VERSION = "0.1.1675465747"
BASES = [f"https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@{VERSION}/",
         "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/"]
FILES = ["selfie_segmentation.js", "selfie_segmentation.binarypb", "selfie_segmentation.tflite",
         "selfie_segmentation_landscape.tflite", "selfie_segmentation_solution_simd_wasm_bin.js",
         "selfie_segmentation_solution_simd_wasm_bin.wasm", "selfie_segmentation_solution_wasm_bin.js",
         "selfie_segmentation_solution_wasm_bin.wasm"]
dest = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "src", "main", "assets", "mediapipe")
os.makedirs(dest, exist_ok=True)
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
