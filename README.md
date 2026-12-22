# yt-dlp-dino

A lightweight, zero-dependency local web UI for `yt-dlp` and `ffmpeg` with a refined 8-bit Obsidian Dark & Warm Cream Light theme.

## Requirements

- **Node.js** 20+
- **yt-dlp** (`brew install yt-dlp`)
- **ffmpeg** (`brew install ffmpeg`)

## Run Locally

**Option 1 — Double-click launcher (macOS):**
Double-click `Launch yt-dlp-dino.command` in Finder. It starts the local server (if not already running) and opens your browser automatically.

**Option 2 — Terminal:**
```bash
npm start
```

Then open [http://127.0.0.1:3847](http://127.0.0.1:3847) in your browser.

To run on a different port:

```bash
PORT=4000 npm start
```

## Features

- **Live Preview** — Paste any supported URL to inspect thumbnail, title, uploader, duration, and detected video resolutions before downloading.
- **Video & Audio Formats**
  - Video: `MP4`, `MOV` (QuickTime), `MKV`, `WEBM` with resolution picker (`BEST`, `4K`, `1440p`, `1080p`, `720p`, `480p`, `360p`)
  - Audio: `MP3`, `WAV` (lossless PCM), `FLAC` (lossless), `M4A`, `OPUS`, `AAC` with bitrate picker
- **Theme Switcher** — Switch between **Obsidian Dark** and **Warm Cream Light** anytime (persisted across sessions).
- **Live 8-Bit Progress** — Real-time download progress, speed, ETA, conversion state, cancel control, and expandable `yt-dlp` logs.
- **Custom Save Folder & Finder Integration** — Saves to `~/Downloads/yt-dlp-dino` by default, changeable via Finder folder picker or custom path, with one-click **Reveal in Finder** for downloaded files.
