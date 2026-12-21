#!/usr/bin/env python3
"""Generate narration MP3s for blog posts.

One-time build step: article text -> static/audio/<lang>/<slug>.mp3.
End users only ever download a plain MP3, so playback does not depend on the
visitor's browser/OS having speech voices installed.

Usage:
    python scripts/generate_audio.py                 # every missing narration
    python scripts/generate_audio.py --lang en       # one language
    python scripts/generate_audio.py --only achensee # one post
    python scripts/generate_audio.py --force         # regenerate everything

Requires: edge-tts (pip install edge-tts), ffmpeg on PATH.
"""

from __future__ import annotations

import argparse
import asyncio
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
OUTPUT = ROOT / "static" / "audio"

VOICES = {
    "en": "en-US-AriaNeural",
    "de": "de-DE-KatjaNeural",
    "fr": "fr-FR-DeniseNeural",
}

# 32 kbps mono MP3: ~240 KB per minute, universally supported.
BITRATE = "32k"
SAMPLE_RATE = "22050"


def strip_front_matter(text: str) -> str:
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end != -1:
            return text[end + 4 :]
    return text


def html_to_text(md: str) -> str:
    text = md

    # Code blocks are not narrated; short inline code (identifiers, flags) is.
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(
        r"`([^`]*)`",
        lambda m: m.group(1).replace("_", " ") if len(m.group(1)) <= 32 else " ",
        text,
    )
    text = re.sub(r"<code[^>]*>[^<]{33,}</code>", " ", text)

    # Hugo shortcodes, HTML comments and raw tags.
    text = re.sub(r"\{\{[<%].*?[>%]\}\}", " ", text, flags=re.S)
    text = re.sub(r"<!--.*?-->", " ", text, flags=re.S)
    text = re.sub(r"<[^>]+>", " ", text)

    # Images, links, reference definitions.
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", text)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"^\s*\[[^\]]+\]:\s*\S+.*$", " ", text, flags=re.M)

    # Tables: keep cell text, drop pipes/separators.
    text = re.sub(r"^\s*\|?[\s:|-]{4,}\|?\s*$", " ", text, flags=re.M)
    text = text.replace("|", " ")

    # Headings, blockquotes, list markers.
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"^\s{0,3}>\s?", "", text, flags=re.M)
    text = re.sub(r"^\s{0,3}[-*+]\s+", "", text, flags=re.M)
    text = re.sub(r"^\s{0,3}\d+[.)]\s+", "", text, flags=re.M)
    text = re.sub(r"^\s*([-*_])\1{2,}\s*$", " ", text, flags=re.M)

    # Inline emphasis / strikethrough.
    text = re.sub(r"(\*\*|__)(.+?)\1", r"\2", text)
    text = re.sub(r"(\*|_)(.+?)\1", r"\2", text)
    text = re.sub(r"~~(.+?)~~", r"\1", text)

    # Entities and stray escapes.
    text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&mdash;", "—")
    text = re.sub(r"\\([\\`*_{}\[\]()#+\-.!])", r"\1", text)

    # Collapse blank lines but keep paragraph breaks (they drive prosody).
    paragraphs = []
    for block in re.split(r"\n\s*\n", text):
        block = re.sub(r"\s+", " ", block).strip()
        if block:
            paragraphs.append(block)
    return "\n\n".join(paragraphs)


def find_posts(lang: str | None) -> list[tuple[str, Path]]:
    posts: list[tuple[str, Path]] = []
    langs = [lang] if lang else sorted(p.name for p in CONTENT.iterdir() if p.is_dir())
    for code in langs:
        for section in ("blog", "tech", "page"):
            for path in sorted((CONTENT / code / section).glob("*.md")):
                if path.name.startswith("_"):
                    continue
                posts.append((code, path))
    return posts


async def synthesize(text: str, voice: str, out: Path) -> None:
    import edge_tts

    tmp = out.with_suffix(".raw.mp3")
    await edge_tts.Communicate(text, voice).save(str(tmp))
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", str(tmp),
            "-ac", "1", "-ar", SAMPLE_RATE, "-b:a", BITRATE,
            str(out),
        ],
        check=True,
    )
    tmp.unlink(missing_ok=True)


async def process(code: str, path: Path, voice: str, force: bool, sem: asyncio.Semaphore) -> tuple[str, str]:
    """Return (status, message) for one post."""
    out = OUTPUT / code / f"{path.stem}.mp3"
    if out.exists() and not force:
        return ("skip", f"{code}/{path.stem}.mp3 exists")

    text = html_to_text(strip_front_matter(path.read_text(encoding="utf-8")))
    words = len(text.split())
    if words < 30:
        return ("skip", f"{path} ({words} words)")

    out.parent.mkdir(parents=True, exist_ok=True)
    async with sem:
        try:
            await synthesize(text, voice, out)
        except Exception as exc:  # network hiccup, rate limit, ...
            return ("fail", f"{path}: {exc}")

    size = out.stat().st_size / 1024
    return ("ok", f"{code}/{path.stem}.mp3  {words:5d} words  {size:7.0f} KB")


async def run(posts: list[tuple[str, Path]], force: bool, jobs: int) -> int:
    sem = asyncio.Semaphore(jobs)
    tasks = []
    for code, path in posts:
        voice = VOICES.get(code)
        if not voice:
            print(f"skip {path}: no voice for '{code}'")
            continue
        tasks.append(asyncio.create_task(process(code, path, voice, force, sem)))

    counts = {"ok": 0, "skip": 0, "fail": 0}
    for task in asyncio.as_completed(tasks):
        status, message = await task
        counts[status] += 1
        print(f"{status:4s} {message}", flush=True)

    print(f"\n{counts['ok']} generated, {counts['skip']} skipped, {counts['fail']} failed")
    return 1 if counts["fail"] else 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lang", help="en, de, fr ...")
    parser.add_argument("--only", help="single post slug")
    parser.add_argument("--force", action="store_true", help="overwrite existing files")
    parser.add_argument("--jobs", type=int, default=4, help="parallel requests (default 4)")
    args = parser.parse_args()

    if not shutil.which("ffmpeg"):
        print("ffmpeg is required", file=sys.stderr)
        return 1

    posts = find_posts(args.lang)
    if args.only:
        posts = [(code, p) for code, p in posts if p.stem == args.only]
    if not posts:
        print("no posts matched", file=sys.stderr)
        return 1

    return asyncio.run(run(posts, args.force, max(1, args.jobs)))


if __name__ == "__main__":
    raise SystemExit(main())
