import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const VIDEO_FORMATS = new Set(['mp4', 'mov', 'mkv', 'webm']);
export const AUDIO_FORMATS = new Set(['mp3', 'wav', 'flac', 'm4a', 'opus', 'aac']);
export const LOSSLESS_AUDIO_FORMATS = new Set(['wav', 'flac']);
export const EMBED_THUMBNAIL_AUDIO_FORMATS = new Set(['mp3', 'm4a', 'flac', 'opus']);

const ALLOWED_VIDEO_QUALITIES = new Set(['best', '2160', '1440', '1080', '720', '480', '360']);
const ALLOWED_AUDIO_QUALITIES = new Set(['best', '320', '256', '192', '128']);

export function validateUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function checkTooling() {
  let ytdlpVersion = null;
  let ffmpegAvailable = false;

  try {
    const { stdout } = await execFileAsync('yt-dlp', ['--version'], { timeout: 5000 });
    ytdlpVersion = stdout.trim();
  } catch {
    ytdlpVersion = null;
  }

  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }

  return { ytdlpVersion, ffmpegAvailable };
}

export function formatFriendlyError(rawMessage) {
  const msg = String(rawMessage || '').trim();
  if (/not available on this app/i.test(msg)) {
    return `${msg} — Tip: yt-dlp may be outdated (run "brew upgrade yt-dlp") or try enabling Browser Cookies in Options.`;
  }
  if (/sign in to confirm|not a bot|age-restricted|login required/i.test(msg)) {
    return `${msg} — Tip: Select your browser under "BROWSER COOKIES" in Options and retry.`;
  }
  return msg || 'Unable to process this URL.';
}

export async function fetchPreview(url, { cookiesBrowser = '' } = {}) {
  const safeUrl = validateUrl(url);
  if (!safeUrl) {
    throw new Error('Please enter a valid http:// or https:// URL.');
  }

  const parsedUrl = new URL(safeUrl);
  const hasPlaylistParam =
    parsedUrl.searchParams.has('list') || /\/playlist\b/i.test(parsedUrl.pathname);

  const args = [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--skip-download',
    '--no-check-formats',
  ];

  if (cookiesBrowser) {
    args.push('--cookies-from-browser', cookiesBrowser);
  }

  args.push('--', safeUrl);

  let stdout = '';
  let stderr = '';

  try {
    const res = await execFileAsync('yt-dlp', args, {
      timeout: 30000,
      maxBuffer: 20 * 1024 * 1024,
    });
    stdout = res.stdout;
    stderr = res.stderr;
  } catch (err) {
    const rawMsg = (err.stderr || err.message || 'Unable to fetch video metadata').trim();
    const firstLine = rawMsg
      .split('\n')
      .map((l) => l.replace(/^ERROR:\s*/i, '').trim())
      .filter(Boolean)
      .pop();
    throw new Error(formatFriendlyError(firstLine || 'Unable to fetch metadata for this URL.'));
  }

  const info = JSON.parse(stdout);
  const formats = Array.isArray(info.formats) ? info.formats : [];

  const heightsSet = new Set();
  for (const f of formats) {
    if (f && f.vcodec && f.vcodec !== 'none' && typeof f.height === 'number' && f.height >= 144) {
      heightsSet.add(f.height);
    }
  }

  const standardTiers = [2160, 1440, 1080, 720, 480, 360];
  const maxHeight = heightsSet.size > 0 ? Math.max(...heightsSet) : null;
  const availableQualities = maxHeight
    ? standardTiers.filter((tier) => tier <= maxHeight || (heightsSet.has(tier)))
    : [];

  // Ensure highest tier is surfaced if video is e.g. 1080p or 2160p
  if (maxHeight && availableQualities.length === 0) {
    const closest = standardTiers.find((t) => t <= maxHeight) || 360;
    availableQualities.push(closest);
  }

  const thumbnail =
    info.thumbnail ||
    (Array.isArray(info.thumbnails) && info.thumbnails.length > 0
      ? info.thumbnails[info.thumbnails.length - 1].url
      : null);

  return {
    id: info.id || null,
    url: safeUrl,
    title: info.title || 'Untitled Media',
    uploader: info.uploader || info.channel || info.extractor_key || 'Unknown Source',
    duration: typeof info.duration === 'number' ? info.duration : null,
    durationString: info.duration_string || null,
    thumbnail,
    extractor: info.extractor_key || info.extractor || 'Web',
    isLive: Boolean(info.is_live),
    maxHeight,
    availableQualities,
    hasPlaylistParam,
    stderr: stderr.trim() || undefined,
  };
}

function sanitizeCustomFilename(name) {
  if (!name || typeof name !== 'string') return null;
  const cleaned = name
    .trim()
    .replace(/[\/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 140);
  return cleaned || null;
}

export function buildDownloadArgs(options) {
  const mode = options.mode === 'audio' ? 'audio' : 'video';
  const format = String(options.format || (mode === 'audio' ? 'mp3' : 'mp4')).toLowerCase();
  const outputDir = options.outputDir;
  const playlist = Boolean(options.playlist);
  const subtitles = Boolean(options.subtitles);

  if (mode === 'video' && !VIDEO_FORMATS.has(format)) {
    throw new Error(`Unsupported video format: ${format}`);
  }
  if (mode === 'audio' && !AUDIO_FORMATS.has(format)) {
    throw new Error(`Unsupported audio format: ${format}`);
  }

  const customName = sanitizeCustomFilename(options.filename);
  const outputTemplate = customName
    ? path.join(outputDir, `${customName}.%(ext)s`)
    : path.join(outputDir, playlist ? '%(playlist_index)02d - %(title).110B.%(ext)s' : '%(title).120B.%(ext)s');

  const args = [
    '--newline',
    '--no-colors',
    '--progress',
    '--progress-template',
    'download:DINO_PROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress._total_bytes_str)s|%(progress._downloaded_bytes_str)s|%(progress.status)s',
    '--print',
    'after_move:DINO_FILE|%(filepath)s',
    '-o',
    outputTemplate,
  ];

  if (!playlist) {
    args.push('--no-playlist');
  } else {
    args.push('--yes-playlist');
  }

  if (options.cookiesBrowser) {
    args.push('--cookies-from-browser', options.cookiesBrowser);
  }

  if (mode === 'audio') {
    const quality = ALLOWED_AUDIO_QUALITIES.has(String(options.quality))
      ? String(options.quality)
      : 'best';

    args.push('-f', 'bestaudio/best');
    args.push('-x', '--audio-format', format);

    if (LOSSLESS_AUDIO_FORMATS.has(format) || quality === 'best') {
      args.push('--audio-quality', '0');
    } else {
      args.push('--audio-quality', `${quality}K`);
    }

    args.push('--embed-metadata');
    if (EMBED_THUMBNAIL_AUDIO_FORMATS.has(format)) {
      args.push('--embed-thumbnail');
    }
  } else {
    const quality = ALLOWED_VIDEO_QUALITIES.has(String(options.quality))
      ? String(options.quality)
      : 'best';

    if (quality === 'best') {
      args.push('-f', 'bestvideo+bestaudio/best');
    } else {
      args.push(
        '-f',
        `bestvideo[height<=${quality}]+bestaudio/best[height<=${quality}]/best`,
      );
    }

    if (format === 'mp4') {
      args.push('-S', 'vcodec:h264,acodec:aac,ext:mp4:m4a');
      args.push('--merge-output-format', 'mp4');
      args.push('--remux-video', 'mp4');
    } else if (format === 'mov') {
      // Recode ensures QuickTime-playable MOV even when source is VP9/AV1/Opus
      args.push('-S', 'vcodec:h264,acodec:aac,ext:mp4:m4a');
      args.push('--recode-video', 'mov');
    } else if (format === 'mkv') {
      args.push('--merge-output-format', 'mkv');
      args.push('--remux-video', 'mkv');
    } else if (format === 'webm') {
      args.push('-S', 'vcodec:vp9,acodec:opus,ext:webm');
      args.push('--merge-output-format', 'webm');
      args.push('--remux-video', 'webm');
    }

    args.push('--embed-metadata');

    if (subtitles && format !== 'mov') {
      args.push('--write-subs', '--write-auto-subs', '--embed-subs', '--sub-langs', 'en.*,en');
    }
  }

  args.push('--', options.url);
  return { args, mode, format };
}

export function parseProgressLine(line) {
  if (line.startsWith('DINO_PROG|')) {
    const parts = line.split('|');
    const percentRaw = (parts[1] || '').trim();
    const percentNum = parseFloat(percentRaw.replace('%', ''));
    return {
      type: 'progress',
      percent: Number.isFinite(percentNum) ? Math.min(100, Math.max(0, percentNum)) : null,
      speed: cleanStat(parts[2]),
      eta: cleanStat(parts[3]),
      totalSize: cleanStat(parts[4]),
      downloadedSize: cleanStat(parts[5]),
      status: (parts[6] || '').trim(),
    };
  }

  if (line.startsWith('DINO_FILE|')) {
    return {
      type: 'file',
      filePath: line.slice('DINO_FILE|'.length).trim(),
    };
  }

  if (/^\[(ExtractAudio|Merger|VideoRemuxer|VideoConvertor|EmbedThumbnail|Metadata|Fixup)/i.test(line)) {
    return {
      type: 'converting',
      detail: line.trim(),
    };
  }

  return { type: 'log', text: line };
}

function cleanStat(val) {
  if (!val) return '';
  const trimmed = val.trim();
  if (!trimmed || trimmed === 'NA' || trimmed === 'Unknown' || trimmed === 'N/A') {
    return '';
  }
  return trimmed;
}

export function spawnDownload(args) {
  return spawn('yt-dlp', args, {
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function safeFileSize(filePath) {
  try {
    if (!filePath) return null;
    const stat = fs.statSync(filePath);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}
