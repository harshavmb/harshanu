# harshanu
A blog built with Hugo static website generator.

## Listen to an article (audio narration)

Every post with prose gets a compact player above the table of contents.

**Narrations are pre-generated MP3 files committed under `static/audio/<lang>/`.**
This is deliberate: the browser's built-in speech synthesis is not available in
many browsers/OS combinations (a Linux Chromium without speech-dispatcher has
zero voices), so relying on it produces a button that does nothing. A plain MP3
plays in every browser, on every phone, with no permissions and no voices.

### Generating narrations

```bash
python3 -m venv /tmp/tts && /tmp/tts/bin/pip install edge-tts   # one-time
/tmp/tts/bin/python scripts/generate_audio.py                   # missing posts only
/tmp/tts/bin/python scripts/generate_audio.py --lang de --force # rebuild German
/tmp/tts/bin/python scripts/generate_audio.py --only achensee   # one post
```

- Writer: `scripts/generate_audio.py` strips front matter, shortcodes, code
  blocks, images, HTML and Markdown, then narrates the prose with a neural voice
  (`en-US-AriaNeural`, `de-DE-KatjaNeural`, `fr-FR-DeniseNeural`), transcoded to
  32 kbps mono MP3 (~240 KB/minute).
- Output path is derived from the content file, so no front matter is needed:
  `content/en/blog/achensee.md` → `static/audio/en/achensee.mp3` → `/audio/en/achensee.mp3`.
- Existing files are skipped, so new posts only need one run.
- Needs `edge-tts` + `ffmpeg` **only on the machine that generates audio**.

To point a post at a different file (your own recording, a CDN URL):

```yaml
---
audio: https://cdn.example.com/my-post.mp3   # or "audio/en/custom.mp3"
---
```

If a post has no MP3, the player falls back to the Web Speech API — and hides
itself entirely when the browser has no voices at all, so there is never a dead
button.

The player is deliberately not theme-owned: `themes/blist` is a git submodule, so
`layouts/_default/single.html` overrides the theme's version (identical apart
from the player and the `data-listen-source` wrapper) and all player code lives
in this repo.

> Note: `fileExists` is evaluated at build time. A running `hugo server` does not
> re-render templates when only a static file is added — restart it after
> generating audio. CI builds are always fresh, so deployments are unaffected.

### Turning it off

```yaml
hideListen: true      # front matter: this page
hideListen: true      # config.toml under [params]: the whole site
```

### Strings

UI labels are translated in `i18n/{en,de,fr}.yaml` (`listenLabel`,
`listenPlaying`, `listenPaused`, `listenPlayAria`, `listenPauseAria`,
`listenProgress`, `listenSpeed`, `listenEstimate`, `listenUnsupported`).

### Notes

- Playback speed cycles `1x -> 1.25x -> 1.5x -> 2x -> 0.75x` and applies to both
  modes (for speech, the current sentence is re-read at the new rate).
- No dependencies, no build step, no third-party service: nothing leaves the
  browser.
- If the browser has no speech voices and no MP3 exists, the player shows a short
  localized message instead of failing silently.
