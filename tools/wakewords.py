#!/usr/bin/env python3
"""Write wakewords/index.json: the wake word list a board shows (Settings > Wake word, http://<board>/wakeword).

Each model is an ESPHome micro_wake_word manifest (<name>.json) with its .tflite file, in wakewords/. The board
takes the numbers of the manifest's "micro" part, the wake word, and checks the file against the sha256 here.
A repository of your own works the same way: the files and this index.json in its wakewords/ folder.

    python3 tools/wakewords.py            # after adding or changing a model
"""
import hashlib
import json
import os
import re
import sys

root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "wakewords")
out = []
for f in sorted(os.listdir(root)):
    if not f.endswith(".json") or f == "index.json":
        continue
    name = f[:-5]
    if not re.fullmatch(r"[a-z0-9_-]{1,31}", name):
        sys.exit(f"{f}: the name must be 1-31 of a-z 0-9 _ - (it becomes the model's id on the board)")
    m = json.load(open(os.path.join(root, f), encoding="utf-8"))
    micro, model = m["micro"], m.get("model", name + ".tflite")
    data = open(os.path.join(root, model), "rb").read()
    if data[4:8] != b"TFL3":
        sys.exit(f"{model}: not a TFLite file")
    if len(data) > 256 * 1024:
        sys.exit(f"{model}: larger than 256 KB, the board's limit")
    out.append({
        "name": name,
        "title": m["wake_word"].title(),
        "wake_word": m["wake_word"],
        "path": f"wakewords/{model}",
        "sha256": hashlib.sha256(data).hexdigest(),
        "size": len(data),
        "probability_cutoff": micro["probability_cutoff"],
        "sliding_window_size": micro["sliding_window_size"],
        "tensor_arena_size": micro["tensor_arena_size"],
        "feature_step_size": micro["feature_step_size"],
        "languages": m.get("trained_languages", []),
        "author": m.get("author", ""),
        "website": m.get("website", ""),
    })
with open(os.path.join(root, "index.json"), "w", encoding="utf-8") as fh:
    json.dump(out, fh, ensure_ascii=False, indent=1)
    fh.write("\n")
print(f"wakewords/index.json: {len(out)} wake words")
