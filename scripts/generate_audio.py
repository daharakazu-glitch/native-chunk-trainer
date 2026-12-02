#!/usr/bin/env python3
"""
Generate natural neural TTS MP3 audio files and exact word-boundary timestamps
for all 120 US & UK native English chunks using Microsoft Edge Neural TTS.
"""
import asyncio
import json
import os
import re
import sys
from pathlib import Path
import edge_tts

BASE_DIR = Path(__file__).resolve().parent.parent
CHUNKS_JSON = BASE_DIR / "scripts" / "chunks_export.json"
AUDIO_DIR = BASE_DIR / "audio"
MANIFEST_PATH = AUDIO_DIR / "manifest.json"

US_VOICES = ("en-US-AvaMultilingualNeural", "en-US-AndrewMultilingualNeural")
UK_VOICES = ("en-GB-SoniaNeural", "en-GB-RyanNeural")
JA_VOICE = "ja-JP-NanamiNeural"


def clean_en_for_tts(text: str) -> str:
    # Make conversational punctuation sound completely natural
    s = text.strip()
    s = s.replace(" — ", "... ")
    s = s.replace(" / ", ", ")
    # Trailing ellipsis in chunks like "I'm about to..." -> clean open phrase
    s = re.sub(r"\.\.\.$", "", s).strip()
    return s


def clean_ja_for_tts(text: str) -> str:
    s = text.strip()
    # Read first main meaning cleanly if multiple meanings separated by /
    parts = [p.strip() for p in s.split("/") if p.strip()]
    if len(parts) > 1:
        return "、または、".join(parts[:2])
    return s


async def synth_one(
    sem: asyncio.Semaphore,
    key: str,
    text: str,
    voice: str,
    out_path: Path,
    capture_words: bool,
    existing_timings: dict,
):
    if out_path.exists() and out_path.stat().st_size > 500:
        return key, existing_timings.get(key)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    last_err = None
    fallback_voice = (
        "en-US-JennyNeural" if voice.startswith("en-US")
        else "en-GB-LibbyNeural" if voice.startswith("en-GB")
        else voice
    )
    for attempt in range(5):
        use_voice = voice if attempt < 3 else fallback_voice
        try:
            async with sem:
                comm = edge_tts.Communicate(text=text, voice=use_voice, boundary="WordBoundary")
                audio_bytes = bytearray()
                timings = []
                async for msg in comm.stream():
                    mtype = msg.get("type")
                    if mtype == "audio":
                        audio_bytes.extend(msg["data"])
                    elif mtype == "WordBoundary" and capture_words:
                        # offset is in 100-nanosecond ticks -> convert to ms
                        ms = int(msg["offset"] // 10000)
                        word = msg.get("text", "")
                        timings.append([ms, word])
                if len(audio_bytes) < 200:
                    raise RuntimeError(f"Audio too small for {key}")
                out_path.write_bytes(audio_bytes)
                return key, (timings if capture_words else None)
        except Exception as err:
            last_err = err
            await asyncio.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"Failed {key} ({voice}): {last_err}")


async def main():
    chunks = json.loads(CHUNKS_JSON.read_text(encoding="utf-8"))
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    existing_manifest = {}
    if MANIFEST_PATH.exists():
        try:
            existing_manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            existing_manifest = {}
    existing_timings = existing_manifest.get("timings", {})

    sem = asyncio.Semaphore(4)
    tasks = []

    for c in chunks:
        cid = int(c["id"])
        pad = f"{cid:03d}"
        us_voice = US_VOICES[(cid - 1) % len(US_VOICES)]
        uk_voice = UK_VOICES[(cid - 1) % len(UK_VOICES)]

        en_chunk = clean_en_for_tts(c["chunk"])
        en_sent = clean_en_for_tts(c["sentence"])
        ja_text = clean_ja_for_tts(c["ja"])

        # US chunk & sentence
        tasks.append(synth_one(sem, f"us/{pad}_chunk", en_chunk, us_voice, AUDIO_DIR / "us" / f"{pad}_chunk.mp3", True, existing_timings))
        tasks.append(synth_one(sem, f"us/{pad}_sentence", en_sent, us_voice, AUDIO_DIR / "us" / f"{pad}_sentence.mp3", True, existing_timings))

        # UK chunk & sentence
        tasks.append(synth_one(sem, f"uk/{pad}_chunk", en_chunk, uk_voice, AUDIO_DIR / "uk" / f"{pad}_chunk.mp3", True, existing_timings))
        tasks.append(synth_one(sem, f"uk/{pad}_sentence", en_sent, uk_voice, AUDIO_DIR / "uk" / f"{pad}_sentence.mp3", True, existing_timings))

        # Optional US/UK Alt
        if c.get("usAlt"):
            tasks.append(synth_one(sem, f"us/{pad}_alt", clean_en_for_tts(c["usAlt"]), us_voice, AUDIO_DIR / "us" / f"{pad}_alt.mp3", False, existing_timings))
        if c.get("ukAlt"):
            tasks.append(synth_one(sem, f"uk/{pad}_alt", clean_en_for_tts(c["ukAlt"]), uk_voice, AUDIO_DIR / "uk" / f"{pad}_alt.mp3", False, existing_timings))

        # Japanese prompt
        tasks.append(synth_one(sem, f"ja/{pad}", ja_text, JA_VOICE, AUDIO_DIR / "ja" / f"{pad}.mp3", False, existing_timings))

    total = len(tasks)
    print(f"Generating {total} neural audio clips...", flush=True)

    timings_out = dict(existing_timings)
    done = 0
    for coro in asyncio.as_completed(tasks):
        key, tdata = await coro
        if tdata is not None:
            timings_out[key] = tdata
        done += 1
        if done % 60 == 0 or done == total:
            print(f"Progress: {done}/{total}", flush=True)

    manifest = {
        "version": 1,
        "engine": "edge-tts-neural",
        "voices": {
            "us": list(US_VOICES),
            "uk": list(UK_VOICES),
            "ja": JA_VOICE,
        },
        "timings": timings_out,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Compute total size
    total_bytes = sum(p.stat().st_size for p in AUDIO_DIR.rglob("*.mp3"))
    print(f"DONE! {total} MP3 clips generated. Total audio size: {total_bytes / (1024 * 1024):.2f} MB", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
