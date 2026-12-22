import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  DEFAULT_OUTPUT_DIR,
  addHistoryEntry,
  clearHistory,
  ensureDir,
  expandHomePath,
  loadState,
  removeHistoryEntry,
  setCookiesBrowser,
  setOutputDir,
} from './lib/config.js';
import {
  buildDownloadArgs,
  checkTooling,
  fetchPreview,
  formatFriendlyError,
  parseProgressLine,
  safeFileSize,
  spawnDownload,
  validateUrl,
} from './lib/ytdlp.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3847;
const HOST = process.env.HOST || '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// Active and recent in-memory download jobs
const jobs = new Map();

function broadcastJob(job, eventName = 'update') {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(serializeJob(job))}\n\n`;
  for (const res of job.clients) {
    try {
      res.write(payload);
    } catch {
      job.clients.delete(res);
    }
  }
}

function serializeJob(job) {
  return {
    id: job.id,
    url: job.url,
    title: job.title,
    thumbnail: job.thumbnail,
    mode: job.mode,
    format: job.format,
    quality: job.quality,
    outputDir: job.outputDir,
    stage: job.stage, // queued | downloading | converting | done | error | cancelled
    percent: job.percent,
    speed: job.speed,
    eta: job.eta,
    totalSize: job.totalSize,
    downloadedSize: job.downloadedSize,
    detail: job.detail,
    error: job.error,
    files: job.files,
    filePath: job.files[job.files.length - 1] || null,
    fileSize: job.fileSize,
    logs: job.logs,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 256) {
      throw new Error('Request body too large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function serveStatic(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : pathname;
  relPath = path.posix.normalize(relPath);
  if (relPath.includes('..')) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const fullPath = path.join(PUBLIC_DIR, relPath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

function startDownloadJob(params) {
  const safeUrl = validateUrl(params.url);
  if (!safeUrl) {
    throw new Error('Please provide a valid http:// or https:// URL.');
  }

  const state = loadState();
  const targetDir = ensureDir(expandHomePath(params.outputDir || state.outputDir));

  const { args, mode, format } = buildDownloadArgs({
    url: safeUrl,
    mode: params.mode,
    format: params.format,
    quality: params.quality,
    outputDir: targetDir,
    filename: params.filename,
    playlist: params.playlist,
    subtitles: params.subtitles,
    cookiesBrowser:
      typeof params.cookiesBrowser === 'string' ? params.cookiesBrowser : state.cookiesBrowser,
  });

  const jobId = crypto.randomUUID().slice(0, 8);
  const job = {
    id: jobId,
    url: safeUrl,
    title: typeof params.title === 'string' && params.title.trim() ? params.title.trim() : safeUrl,
    thumbnail: typeof params.thumbnail === 'string' ? params.thumbnail : null,
    mode,
    format,
    quality: String(params.quality || 'best'),
    outputDir: targetDir,
    stage: 'downloading',
    percent: 0,
    speed: '',
    eta: '',
    totalSize: '',
    downloadedSize: '',
    detail: 'Starting yt-dlp...',
    error: null,
    files: [],
    fileSize: null,
    logs: [`$ yt-dlp ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`],
    createdAt: new Date().toISOString(),
    finishedAt: null,
    clients: new Set(),
    child: null,
    cancelled: false,
  };

  jobs.set(jobId, job);

  const child = spawnDownload(args);
  job.child = child;

  let stdoutBuf = '';
  let stderrBuf = '';

  const pushLog = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    job.logs.push(trimmed);
    if (job.logs.length > 150) {
      job.logs = job.logs.slice(-150);
    }
  };

  const handleLine = (line) => {
    const parsed = parseProgressLine(line);
    if (parsed.type === 'progress') {
      job.stage = 'downloading';
      if (parsed.percent !== null) job.percent = parsed.percent;
      if (parsed.speed) job.speed = parsed.speed;
      if (parsed.eta) job.eta = parsed.eta;
      if (parsed.totalSize) job.totalSize = parsed.totalSize;
      if (parsed.downloadedSize) job.downloadedSize = parsed.downloadedSize;
      job.detail = parsed.status === 'finished' ? 'Finalizing stream...' : 'Downloading...';
      broadcastJob(job);
    } else if (parsed.type === 'file') {
      if (parsed.filePath) {
        job.files.push(parsed.filePath);
        job.fileSize = safeFileSize(parsed.filePath);
        const base = path.basename(parsed.filePath, path.extname(parsed.filePath));
        if (job.title === job.url && base) {
          job.title = base;
        }
      }
      pushLog(`Saved: ${parsed.filePath}`);
      broadcastJob(job);
    } else if (parsed.type === 'converting') {
      job.stage = 'converting';
      job.percent = 100;
      job.detail = `Converting / muxing to ${format.toUpperCase()}...`;
      pushLog(parsed.detail);
      broadcastJob(job);
    } else if (parsed.text.trim()) {
      pushLog(parsed.text);
      // Capture destination title if not previewed
      const destMatch = parsed.text.match(/^\[download\] Destination:\s+(.+)$/);
      if (destMatch && job.title === job.url) {
        job.title = path.basename(destMatch[1].trim());
      }
      broadcastJob(job);
    }
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk;
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? '';
    for (const line of lines) handleLine(line);
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk;
    const lines = stderrBuf.split(/\r?\n/);
    stderrBuf = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      pushLog(trimmed);
      if (/^ERROR:/i.test(trimmed)) {
        job.error = formatFriendlyError(trimmed.replace(/^ERROR:\s*/i, ''));
      }
      broadcastJob(job);
    }
  });

  child.on('error', (err) => {
    job.stage = 'error';
    job.error = err.message || 'Failed to spawn yt-dlp.';
    job.finishedAt = new Date().toISOString();
    pushLog(`Process error: ${job.error}`);
    broadcastJob(job, 'done');
    closeJobClients(job);
  });

  child.on('close', (code) => {
    if (stdoutBuf.trim()) handleLine(stdoutBuf);
    if (stderrBuf.trim()) pushLog(stderrBuf);

    job.child = null;
    job.finishedAt = new Date().toISOString();

    if (job.cancelled) {
      job.stage = 'cancelled';
      job.detail = 'Cancelled by user';
    } else if (code === 0) {
      job.stage = 'done';
      job.percent = 100;
      job.detail = `Saved as ${format.toUpperCase()}`;
      const finalFile = job.files[job.files.length - 1] || null;
      if (finalFile && !job.fileSize) {
        job.fileSize = safeFileSize(finalFile);
      }

      addHistoryEntry({
        id: job.id,
        url: job.url,
        title: job.title,
        thumbnail: job.thumbnail,
        mode: job.mode,
        format: job.format,
        quality: job.quality,
        outputDir: job.outputDir,
        filePath: finalFile,
        fileSize: job.fileSize,
        createdAt: job.finishedAt,
      });
    } else {
      job.stage = 'error';
      job.error = job.error || `yt-dlp exited with code ${code}`;
      job.detail = 'Download failed';
    }

    broadcastJob(job, 'done');
    closeJobClients(job);
  });

  return job;
}

function closeJobClients(job) {
  for (const res of job.clients) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  job.clients.clear();
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const { pathname } = reqUrl;

  try {
    // GET /api/config
    if (req.method === 'GET' && pathname === '/api/config') {
      const state = loadState();
      const tooling = await checkTooling();
      return sendJson(res, 200, {
        outputDir: state.outputDir,
        defaultOutputDir: DEFAULT_OUTPUT_DIR,
        cookiesBrowser: state.cookiesBrowser,
        platform: process.platform,
        ...tooling,
      });
    }

    // POST /api/config
    if (req.method === 'POST' && pathname === '/api/config') {
      const body = await readJsonBody(req);
      let state = loadState();
      if (typeof body.outputDir === 'string' && body.outputDir.trim()) {
        setOutputDir(body.outputDir);
      }
      if (typeof body.cookiesBrowser === 'string') {
        setCookiesBrowser(body.cookiesBrowser);
      }
      state = loadState();
      return sendJson(res, 200, {
        outputDir: state.outputDir,
        cookiesBrowser: state.cookiesBrowser,
      });
    }

    // POST /api/pick-folder (macOS Finder folder chooser)
    if (req.method === 'POST' && pathname === '/api/pick-folder') {
      if (process.platform !== 'darwin') {
        return sendJson(res, 400, { error: 'Native folder picker is only available on macOS.' });
      }
      try {
        const { stdout } = await execFileAsync('osascript', [
          '-e',
          'POSIX path of (choose folder with prompt "Choose yt-dlp-dino download folder")',
        ]);
        const chosen = stdout.trim().replace(/\/+$/, '');
        if (!chosen) {
          return sendJson(res, 200, { cancelled: true });
        }
        const updated = setOutputDir(chosen);
        return sendJson(res, 200, { outputDir: updated });
      } catch {
        return sendJson(res, 200, { cancelled: true });
      }
    }

    // POST /api/preview
    if (req.method === 'POST' && pathname === '/api/preview') {
      const body = await readJsonBody(req);
      const state = loadState();
      const cookiesBrowser =
        typeof body.cookiesBrowser === 'string' ? body.cookiesBrowser : state.cookiesBrowser;
      const preview = await fetchPreview(body.url, { cookiesBrowser });
      return sendJson(res, 200, preview);
    }

    // POST /api/download
    if (req.method === 'POST' && pathname === '/api/download') {
      const body = await readJsonBody(req);
      const job = startDownloadJob(body);
      return sendJson(res, 201, serializeJob(job));
    }

    // GET /api/jobs
    if (req.method === 'GET' && pathname === '/api/jobs') {
      const state = loadState();
      const activeJobs = [...jobs.values()]
        .map(serializeJob)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      return sendJson(res, 200, {
        jobs: activeJobs,
        history: state.history,
      });
    }

    // GET /api/jobs/:id/events (SSE)
    const sseMatch = pathname.match(/^\/api\/jobs\/([a-zA-Z0-9_-]+)\/events$/);
    if (req.method === 'GET' && sseMatch) {
      const job = jobs.get(sseMatch[1]);
      if (!job) {
        return sendJson(res, 404, { error: 'Job not found.' });
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });

      const isTerminal = ['done', 'error', 'cancelled'].includes(job.stage);
      res.write(`event: ${isTerminal ? 'done' : 'update'}\ndata: ${JSON.stringify(serializeJob(job))}\n\n`);

      if (isTerminal) {
        res.end();
        return;
      }

      job.clients.add(res);
      req.on('close', () => {
        job.clients.delete(res);
      });
      return;
    }

    // POST /api/jobs/:id/cancel
    const cancelMatch = pathname.match(/^\/api\/jobs\/([a-zA-Z0-9_-]+)\/cancel$/);
    if (req.method === 'POST' && cancelMatch) {
      const job = jobs.get(cancelMatch[1]);
      if (!job) {
        return sendJson(res, 404, { error: 'Job not found.' });
      }
      if (job.child) {
        job.cancelled = true;
        job.child.kill('SIGTERM');
      }
      return sendJson(res, 200, serializeJob(job));
    }

    // POST /api/reveal
    if (req.method === 'POST' && pathname === '/api/reveal') {
      const body = await readJsonBody(req);
      const targetPath = expandHomePath(body.path || loadState().outputDir);
      if (!fs.existsSync(targetPath)) {
        // Fallback to parent dir if file was moved
        const parent = path.dirname(targetPath);
        if (fs.existsSync(parent)) {
          await execFileAsync('open', [parent]);
          return sendJson(res, 200, { opened: parent, fallback: true });
        }
        return sendJson(res, 404, { error: 'Path does not exist on disk.' });
      }

      const stat = fs.statSync(targetPath);
      if (process.platform === 'darwin') {
        if (stat.isFile()) {
          await execFileAsync('open', ['-R', targetPath]);
        } else {
          await execFileAsync('open', [targetPath]);
        }
      }
      return sendJson(res, 200, { opened: targetPath });
    }

    // DELETE /api/history or DELETE /api/history/:id
    if (req.method === 'DELETE' && pathname === '/api/history') {
      clearHistory();
      return sendJson(res, 200, { history: [] });
    }
    const delHistMatch = pathname.match(/^\/api\/history\/([a-zA-Z0-9_-]+)$/);
    if (req.method === 'DELETE' && delHistMatch) {
      const history = removeHistoryEntry(delHistMatch[1]);
      return sendJson(res, 200, { history });
    }

    // Static assets
    if (req.method === 'GET') {
      return serveStatic(req, res, pathname);
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 400, { error: err.message || 'Unexpected server error' });
  }
});

try {
  ensureDir(loadState().outputDir);
} catch (err) {
  console.warn(`Warning: could not pre-create output folder (${err.message})`);
}

server.listen(PORT, HOST, () => {
  console.log(`\n  🦖 yt-dlp-dino is running at http://${HOST}:${PORT}\n`);
});
