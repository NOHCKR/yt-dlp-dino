// YT-DLP DINO — Client Controller

const VIDEO_FORMATS = [
  { id: 'mp4', label: 'MP4', desc: 'Universal H.264 / QuickTime' },
  { id: 'mov', label: 'MOV', desc: 'Apple QuickTime movie' },
  { id: 'mkv', label: 'MKV', desc: 'Lossless Matroska container' },
  { id: 'webm', label: 'WEBM', desc: 'VP9 + Opus web video' },
];

const AUDIO_FORMATS = [
  { id: 'mp3', label: 'MP3', desc: 'Universal compressed audio' },
  { id: 'wav', label: 'WAV', desc: 'Uncompressed studio PCM' },
  { id: 'flac', label: 'FLAC', desc: 'Lossless compressed audio' },
  { id: 'm4a', label: 'M4A', desc: 'Apple AAC audio' },
  { id: 'opus', label: 'OPUS', desc: 'High efficiency modern audio' },
  { id: 'aac', label: 'AAC', desc: 'Raw AAC audio stream' },
];

const VIDEO_QUALITIES = [
  { id: 'best', label: 'BEST', hint: 'Highest available resolution' },
  { id: '2160', label: '4K', sub: '2160p', hint: 'Ultra HD 2160p max' },
  { id: '1440', label: '1440P', sub: '2K', hint: 'Quad HD 1440p max' },
  { id: '1080', label: '1080P', sub: 'HD', hint: 'Full HD 1080p max' },
  { id: '720', label: '720P', hint: 'HD 720p max' },
  { id: '480', label: '480P', hint: 'Standard 480p max' },
  { id: '360', label: '360P', hint: 'Compact 360p max' },
];

const AUDIO_QUALITIES = [
  { id: 'best', label: 'BEST', hint: 'Best source quality (VBR 0)' },
  { id: '320', label: '320K', hint: '320 kbps high bitrate' },
  { id: '256', label: '256K', hint: '256 kbps balanced bitrate' },
  { id: '192', label: '192K', hint: '192 kbps standard bitrate' },
  { id: '128', label: '128K', hint: '128 kbps compact size' },
];

const LOSSLESS_AUDIO = new Set(['wav', 'flac']);

const state = {
  mode: 'video',
  format: 'mp4',
  quality: 'best',
  outputDir: '',
  cookiesBrowser: '',
  preview: null,
  previewLoading: false,
  jobs: new Map(),
  streams: new Map(),
  history: [],
};

// DOM references
const els = {
  headerDino: document.getElementById('header-dino'),
  toolingStatus: document.getElementById('tooling-status'),
  openFolderBtn: document.getElementById('open-folder-btn'),
  headerFolderLabel: document.getElementById('header-folder-label'),
  themeToggle: document.getElementById('theme-toggle'),
  previewForm: document.getElementById('preview-form'),
  urlInput: document.getElementById('url-input'),
  pasteBtn: document.getElementById('paste-btn'),
  clearUrlBtn: document.getElementById('clear-url-btn'),
  fetchBtn: document.getElementById('fetch-btn'),
  feedback: document.getElementById('form-feedback'),
  previewLoading: document.getElementById('preview-loading'),
  previewPanel: document.getElementById('preview-panel'),
  previewThumb: document.getElementById('preview-thumb'),
  previewDuration: document.getElementById('preview-duration'),
  previewSource: document.getElementById('preview-source'),
  previewTitle: document.getElementById('preview-title'),
  previewChannel: document.getElementById('preview-channel'),
  previewTags: document.getElementById('preview-tags'),
  playlistToggleWrap: document.getElementById('playlist-toggle-wrap'),
  playlistCheckbox: document.getElementById('playlist-checkbox'),
  tabVideo: document.getElementById('tab-video'),
  tabAudio: document.getElementById('tab-audio'),
  modeHint: document.getElementById('mode-hint'),
  formatChips: document.getElementById('format-chips'),
  formatHint: document.getElementById('format-hint'),
  qualityLabel: document.getElementById('quality-label'),
  qualityHint: document.getElementById('quality-hint'),
  qualityChips: document.getElementById('quality-chips'),
  drawerPathPreview: document.getElementById('drawer-path-preview'),
  folderInput: document.getElementById('folder-input'),
  browseFolderBtn: document.getElementById('browse-folder-btn'),
  saveFolderBtn: document.getElementById('save-folder-btn'),
  filenameInput: document.getElementById('filename-input'),
  cookiesSelect: document.getElementById('cookies-select'),
  subtitlesRow: document.getElementById('subtitles-row'),
  subtitlesCheckbox: document.getElementById('subtitles-checkbox'),
  downloadBtn: document.getElementById('download-btn'),
  downloadBtnLabel: document.getElementById('download-btn-label'),
  jobsSection: document.getElementById('jobs-section'),
  jobsCount: document.getElementById('jobs-count'),
  jobsList: document.getElementById('jobs-list'),
  historyCount: document.getElementById('history-count'),
  historyList: document.getElementById('history-list'),
  clearHistoryBtn: document.getElementById('clear-history-btn'),
};

// ---------------------------------------------------------------------------
// Theme Management (Obsidian Dark <-> Warm Cream Light)
// ---------------------------------------------------------------------------
const schemeMeta = document.querySelector('meta[name="color-scheme"]');
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function getRenderedScheme() {
  const current = schemeMeta.content;
  if (current === 'dark' || current === 'light') return current;
  return darkQuery.matches ? 'dark' : 'light';
}

function applyScheme(scheme) {
  schemeMeta.content = scheme;
  try {
    localStorage.setItem('color-scheme', scheme);
  } catch {
    // storage blocked; theme still applies for this session
  }
}

els.themeToggle.addEventListener('click', () => {
  const next = getRenderedScheme() === 'dark' ? 'light' : 'dark';
  applyScheme(next);
});

window.addEventListener('storage', (e) => {
  if (e.key === 'color-scheme') {
    const val = e.newValue;
    schemeMeta.content = val === 'light' || val === 'dark' ? val : 'light dark';
  }
});

// ---------------------------------------------------------------------------
// Dino Mood Controller
// ---------------------------------------------------------------------------
function updateDinoMood(overrideMood) {
  if (overrideMood) {
    els.headerDino.dataset.mood = overrideMood;
    return;
  }

  const allJobs = [...state.jobs.values()];
  if (allJobs.some((j) => j.stage === 'converting')) {
    els.headerDino.dataset.mood = 'converting';
  } else if (allJobs.some((j) => j.stage === 'downloading')) {
    els.headerDino.dataset.mood = 'downloading';
  } else if (state.previewLoading) {
    els.headerDino.dataset.mood = 'fetching';
  } else {
    els.headerDino.dataset.mood = 'idle';
  }
}

// ---------------------------------------------------------------------------
// Feedback Helpers
// ---------------------------------------------------------------------------
function showFeedback(message, tone = 'info') {
  const icons = {
    error: '[!]',
    info: '[*]',
    success: '[OK]',
  };
  els.feedback.dataset.tone = tone;
  els.feedback.textContent = `${icons[tone] || '[*]'} ${message}`;
  els.feedback.classList.remove('hidden');
}

function hideFeedback() {
  els.feedback.classList.add('hidden');
  els.feedback.textContent = '';
}

function compactPath(fullPath) {
  if (!fullPath) return '';
  return fullPath.replace(/^\/Users\/[^/]+/, '~');
}

function formatBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatDuration(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

// ---------------------------------------------------------------------------
// Format & Quality Rendering
// ---------------------------------------------------------------------------
function renderFormatControls() {
  const isAudio = state.mode === 'audio';
  els.tabVideo.classList.toggle('active', !isAudio);
  els.tabVideo.setAttribute('aria-selected', String(!isAudio));
  els.tabAudio.classList.toggle('active', isAudio);
  els.tabAudio.setAttribute('aria-selected', String(isAudio));
  els.modeHint.textContent = isAudio ? 'Extract audio track only' : 'Video + Audio stream';
  els.subtitlesRow.classList.toggle('hidden', isAudio);

  const formats = isAudio ? AUDIO_FORMATS : VIDEO_FORMATS;
  if (!formats.some((f) => f.id === state.format)) {
    state.format = formats[0].id;
  }

  const activeFmtObj = formats.find((f) => f.id === state.format);
  els.formatHint.textContent = activeFmtObj ? activeFmtObj.desc : '';

  els.formatChips.replaceChildren();
  for (const fmt of formats) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'radio';
    btn.className = `chip-btn${fmt.id === state.format ? ' active' : ''}`;
    btn.setAttribute('aria-checked', String(fmt.id === state.format));
    btn.textContent = fmt.label;
    btn.addEventListener('click', () => {
      state.format = fmt.id;
      renderFormatControls();
    });
    els.formatChips.appendChild(btn);
  }

  renderQualityControls();
  updateDownloadCta();
}

function renderQualityControls() {
  const isAudio = state.mode === 'audio';
  els.qualityChips.replaceChildren();

  if (isAudio && LOSSLESS_AUDIO.has(state.format)) {
    els.qualityLabel.textContent = 'AUDIO QUALITY';
    els.qualityHint.textContent = 'Uncompressed / lossless output';
    const note = document.createElement('div');
    note.className = 'lossless-note';
    note.textContent =
      state.format === 'wav'
        ? 'WAV outputs full-quality uncompressed PCM audio.'
        : 'FLAC outputs full-quality lossless compressed audio.';
    els.qualityChips.appendChild(note);
    return;
  }

  els.qualityLabel.textContent = isAudio ? 'BITRATE' : 'RESOLUTION';

  let list = isAudio ? AUDIO_QUALITIES : VIDEO_QUALITIES;
  if (!isAudio && state.preview && Array.isArray(state.preview.availableQualities) && state.preview.availableQualities.length > 0) {
    const avail = new Set(state.preview.availableQualities.map(String));
    list = VIDEO_QUALITIES.filter((q) => q.id === 'best' || avail.has(q.id));
  }

  if (!list.some((q) => q.id === state.quality)) {
    state.quality = 'best';
  }

  const activeQ = list.find((q) => q.id === state.quality);
  els.qualityHint.textContent = activeQ ? activeQ.hint : '';

  for (const q of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'radio';
    btn.className = `chip-btn${q.id === state.quality ? ' active' : ''}`;
    btn.setAttribute('aria-checked', String(q.id === state.quality));

    const mainSpan = document.createElement('span');
    mainSpan.textContent = q.label;
    btn.appendChild(mainSpan);

    if (q.sub) {
      const subSpan = document.createElement('span');
      subSpan.className = 'chip-sub';
      subSpan.textContent = q.sub;
      btn.appendChild(subSpan);
    }

    btn.addEventListener('click', () => {
      state.quality = q.id;
      renderQualityControls();
      updateDownloadCta();
    });
    els.qualityChips.appendChild(btn);
  }
}

function updateDownloadCta() {
  const fmt = state.format.toUpperCase();
  let qualifier = '';
  if (state.mode === 'audio') {
    if (LOSSLESS_AUDIO.has(state.format)) {
      qualifier = 'LOSSLESS';
    } else {
      qualifier = state.quality === 'best' ? 'BEST' : `${state.quality}K`;
    }
  } else {
    qualifier = state.quality === 'best' ? 'BEST' : `${state.quality}P`;
  }
  els.downloadBtnLabel.textContent = `DOWNLOAD ${fmt} (${qualifier})`;
}

// ---------------------------------------------------------------------------
// Live Preview
// ---------------------------------------------------------------------------
function clearPreview() {
  state.preview = null;
  els.previewPanel.classList.add('hidden');
  els.playlistToggleWrap.classList.add('hidden');
  els.playlistCheckbox.checked = false;
  renderQualityControls();
}

async function fetchMediaPreview(rawUrl) {
  const url = (rawUrl || els.urlInput.value).trim();
  if (!url) {
    showFeedback('Paste a video or audio URL first.', 'error');
    els.urlInput.focus();
    return;
  }

  hideFeedback();
  state.previewLoading = true;
  els.previewPanel.classList.add('hidden');
  els.previewLoading.classList.remove('hidden');
  els.fetchBtn.disabled = true;
  updateDinoMood('fetching');

  try {
    const res = await fetch('/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, cookiesBrowser: state.cookiesBrowser }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Could not inspect this URL.');
    }

    state.preview = data;
    els.previewTitle.textContent = data.title;
    els.previewChannel.textContent = data.uploader;
    els.previewSource.textContent = String(data.extractor || 'WEB').toUpperCase();

    if (data.thumbnail) {
      els.previewThumb.src = data.thumbnail;
      els.previewThumb.alt = `Thumbnail for ${data.title}`;
    } else {
      els.previewThumb.removeAttribute('src');
    }

    const dur = data.durationString || formatDuration(data.duration);
    if (dur) {
      els.previewDuration.textContent = dur;
      els.previewDuration.classList.remove('hidden');
    } else if (data.isLive) {
      els.previewDuration.textContent = 'LIVE';
      els.previewDuration.classList.remove('hidden');
    } else {
      els.previewDuration.classList.add('hidden');
    }

    els.previewTags.replaceChildren();
    if (data.maxHeight) {
      const maxTag = document.createElement('span');
      maxTag.className = 'tag-pill accent';
      maxTag.textContent = `UP TO ${data.maxHeight}P`;
      els.previewTags.appendChild(maxTag);
    }
    if (data.availableQualities && data.availableQualities.length > 0) {
      const qTag = document.createElement('span');
      qTag.className = 'tag-pill';
      qTag.textContent = `${data.availableQualities.length} RESOLUTIONS FOUND`;
      els.previewTags.appendChild(qTag);
    }

    els.playlistToggleWrap.classList.toggle('hidden', !data.hasPlaylistParam);
    els.playlistCheckbox.checked = false;

    els.previewPanel.classList.remove('hidden');
    renderQualityControls();
  } catch (err) {
    clearPreview();
    showFeedback(err.message || 'Preview failed. You can still try downloading directly.', 'error');
    updateDinoMood('error');
    setTimeout(() => updateDinoMood(), 1800);
  } finally {
    state.previewLoading = false;
    els.previewLoading.classList.add('hidden');
    els.fetchBtn.disabled = false;
    updateDinoMood();
  }
}

// ---------------------------------------------------------------------------
// Downloads & SSE Progress
// ---------------------------------------------------------------------------
async function startDownload() {
  const url = els.urlInput.value.trim();
  if (!url) {
    showFeedback('Paste a media URL to download.', 'error');
    els.urlInput.focus();
    return;
  }

  hideFeedback();
  els.downloadBtn.disabled = true;

  try {
    const payload = {
      url,
      mode: state.mode,
      format: state.format,
      quality: state.quality,
      outputDir: state.outputDir,
      filename: els.filenameInput.value.trim(),
      playlist: els.playlistCheckbox.checked,
      subtitles: state.mode === 'video' && els.subtitlesCheckbox.checked,
      cookiesBrowser: state.cookiesBrowser,
      title: state.preview && state.preview.url === url ? state.preview.title : undefined,
      thumbnail: state.preview && state.preview.url === url ? state.preview.thumbnail : undefined,
    };

    const res = await fetch('/api/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const job = await res.json();
    if (!res.ok) {
      throw new Error(job.error || 'Unable to start download.');
    }

    state.jobs.set(job.id, job);
    renderJobs();
    subscribeToJob(job.id);
    updateDinoMood();

    // Reset custom filename for next item
    els.filenameInput.value = '';
  } catch (err) {
    showFeedback(err.message || 'Failed to start download.', 'error');
    updateDinoMood('error');
    setTimeout(() => updateDinoMood(), 1800);
  } finally {
    els.downloadBtn.disabled = false;
  }
}

function subscribeToJob(jobId) {
  if (state.streams.has(jobId)) return;
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  state.streams.set(jobId, es);

  const onMessage = (event) => {
    try {
      const job = JSON.parse(event.data);
      state.jobs.set(job.id, job);
      renderJobs();

      if (event.type === 'done') {
        es.close();
        state.streams.delete(jobId);
        if (job.stage === 'done') {
          updateDinoMood('done');
          setTimeout(() => updateDinoMood(), 2200);
          refreshHistory();
        } else if (job.stage === 'error') {
          updateDinoMood('error');
          setTimeout(() => updateDinoMood(), 2200);
        } else {
          updateDinoMood();
        }
      } else {
        updateDinoMood();
      }
    } catch {
      // ignore malformed event
    }
  };

  es.addEventListener('update', onMessage);
  es.addEventListener('done', onMessage);
  es.onerror = () => {
    es.close();
    state.streams.delete(jobId);
  };
}

async function cancelJob(jobId) {
  await fetch(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
}

async function revealPath(targetPath) {
  const res = await fetch('/api/reveal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: targetPath }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    showFeedback(data.error || 'Could not open path in Finder.', 'error');
  }
}

function stageLabel(stage) {
  switch (stage) {
    case 'downloading':
      return 'DOWNLOADING';
    case 'converting':
      return 'CONVERTING';
    case 'done':
      return 'COMPLETE';
    case 'cancelled':
      return 'CANCELLED';
    case 'error':
      return 'ERROR';
    default:
      return 'QUEUED';
  }
}

function renderJobs() {
  const items = [...state.jobs.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  els.jobsSection.classList.toggle('hidden', items.length === 0);
  els.jobsCount.textContent = String(items.length);

  // Preserve open log drawers across re-renders
  const openLogs = new Set();
  for (const el of els.jobsList.querySelectorAll('details[data-job-id][open]')) {
    openLogs.add(el.dataset.jobId);
  }

  els.jobsList.replaceChildren();

  for (const job of items) {
    const card = document.createElement('article');
    card.className = 'job-item';
    card.dataset.stage = job.stage;

    const top = document.createElement('div');
    top.className = 'job-top';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'job-title-group';

    const title = document.createElement('div');
    title.className = 'job-title';
    title.textContent = job.title;
    title.title = job.title;

    const sub = document.createElement('div');
    sub.className = 'job-sub';

    const badge = document.createElement('span');
    badge.className = 'status-badge';
    badge.dataset.stage = job.stage;
    badge.textContent = stageLabel(job.stage);

    const fmtInfo = document.createElement('span');
    fmtInfo.textContent = `${job.format.toUpperCase()} · ${job.detail || ''}`;

    sub.append(badge, fmtInfo);
    titleGroup.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'job-actions';

    if (job.stage === 'downloading' || job.stage === 'converting') {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'pixel-btn danger small';
      cancelBtn.textContent = 'CANCEL';
      cancelBtn.addEventListener('click', () => cancelJob(job.id));
      actions.appendChild(cancelBtn);
    } else if (job.stage === 'done') {
      const revealBtn = document.createElement('button');
      revealBtn.type = 'button';
      revealBtn.className = 'pixel-btn secondary small';
      revealBtn.textContent = 'FINDER';
      revealBtn.addEventListener('click', () => revealPath(job.filePath || job.outputDir));
      actions.appendChild(revealBtn);
    }

    if (['done', 'error', 'cancelled'].includes(job.stage)) {
      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'pixel-btn ghost small';
      dismissBtn.textContent = '✕';
      dismissBtn.title = 'Dismiss from active deck';
      dismissBtn.setAttribute('aria-label', 'Dismiss job');
      dismissBtn.addEventListener('click', () => {
        state.jobs.delete(job.id);
        renderJobs();
      });
      actions.appendChild(dismissBtn);
    }

    top.append(titleGroup, actions);

    // 8-bit Progress Bar
    const track = document.createElement('div');
    track.className = 'pixel-progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(Math.round(job.percent || 0)));

    const fill = document.createElement('div');
    fill.className = 'pixel-progress-fill';
    if (job.stage !== 'converting') {
      fill.style.width = `${Math.round(job.percent || 0)}%`;
    }
    track.appendChild(fill);

    // Stats Row
    const stats = document.createElement('div');
    stats.className = 'job-stats';

    const leftStat = document.createElement('span');
    if (job.stage === 'error') {
      leftStat.textContent = job.error || 'Download failed.';
      leftStat.style.color = 'var(--danger)';
    } else if (job.stage === 'done') {
      leftStat.textContent = job.fileSize
        ? `Saved (${formatBytes(job.fileSize)})`
        : 'Saved to output folder';
    } else {
      const bits = [];
      if (job.downloadedSize && job.totalSize) {
        bits.push(`${job.downloadedSize} / ${job.totalSize}`);
      } else if (job.totalSize) {
        bits.push(job.totalSize);
      }
      if (job.speed) bits.push(job.speed);
      if (job.eta) bits.push(`ETA ${job.eta}`);
      leftStat.textContent = bits.join(' · ') || 'Connecting...';
    }

    const rightStat = document.createElement('span');
    rightStat.textContent =
      job.stage === 'converting' ? 'FFMPEG...' : `${Math.round(job.percent || 0)}%`;

    stats.append(leftStat, rightStat);

    // Collapsible Raw Log
    const logDrawer = document.createElement('details');
    logDrawer.className = 'job-log-drawer';
    logDrawer.dataset.jobId = job.id;
    if (openLogs.has(job.id) || job.stage === 'error') {
      logDrawer.open = true;
    }

    const logSum = document.createElement('summary');
    logSum.textContent = `YT-DLP LOG (${job.logs ? job.logs.length : 0} LINES)`;

    const logPre = document.createElement('pre');
    logPre.className = 'job-log-pre';
    logPre.textContent = (job.logs || []).join('\n');

    logDrawer.append(logSum, logPre);

    card.append(top, track, stats, logDrawer);
    els.jobsList.appendChild(card);
  }
}

// ---------------------------------------------------------------------------
// History Rendering
// ---------------------------------------------------------------------------
function renderHistory() {
  const items = state.history || [];
  els.historyCount.textContent = String(items.length);
  els.clearHistoryBtn.classList.toggle('hidden', items.length === 0);
  els.historyList.replaceChildren();

  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'No downloads yet. Drop a link above and let Dino fetch it.';
    els.historyList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'history-row';

    const main = document.createElement('div');
    main.className = 'history-main';

    const pill = document.createElement('span');
    pill.className = 'format-pill';
    pill.dataset.mode = item.mode;
    pill.textContent = String(item.format || '').toUpperCase();

    const info = document.createElement('div');
    info.className = 'history-info';

    const title = document.createElement('div');
    title.className = 'history-title';
    title.textContent = item.title || item.url;
    title.title = item.filePath || item.title || '';

    const metaBits = [];
    if (item.fileSize) metaBits.push(formatBytes(item.fileSize));
    if (item.createdAt) metaBits.push(formatRelativeTime(item.createdAt));
    if (item.outputDir) metaBits.push(compactPath(item.outputDir));

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    meta.textContent = metaBits.join(' · ');

    info.append(title, meta);
    main.append(pill, info);

    const actions = document.createElement('div');
    actions.className = 'history-actions';

    const finderBtn = document.createElement('button');
    finderBtn.type = 'button';
    finderBtn.className = 'pixel-btn ghost small';
    finderBtn.textContent = 'FINDER';
    finderBtn.addEventListener('click', () => revealPath(item.filePath || item.outputDir));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'pixel-btn ghost small';
    delBtn.textContent = '✕';
    delBtn.title = 'Remove from history (keeps file on disk)';
    delBtn.setAttribute('aria-label', 'Remove from history');
    delBtn.addEventListener('click', async () => {
      const res = await fetch(`/api/history/${item.id}`, { method: 'DELETE' });
      if (res.ok) {
        const data = await res.json();
        state.history = data.history;
        renderHistory();
      }
    });

    actions.append(finderBtn, delBtn);
    row.append(main, actions);
    els.historyList.appendChild(row);
  }
}

async function refreshHistory() {
  const res = await fetch('/api/jobs');
  if (!res.ok) return;
  const data = await res.json();
  state.history = data.history || [];
  renderHistory();
}

// ---------------------------------------------------------------------------
// Config & Folder Picker
// ---------------------------------------------------------------------------
function updateFolderDisplays(dirPath) {
  state.outputDir = dirPath;
  const short = compactPath(dirPath);
  els.headerFolderLabel.textContent = short;
  els.drawerPathPreview.textContent = short;
  els.folderInput.value = dirPath;
}

async function saveOutputFolder(nextPath) {
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ outputDir: nextPath }),
  });
  const data = await res.json();
  if (!res.ok) {
    showFeedback(data.error || 'Invalid folder path.', 'error');
    return;
  }
  updateFolderDisplays(data.outputDir);
  showFeedback(`Save folder updated to ${compactPath(data.outputDir)}`, 'success');
}

// ---------------------------------------------------------------------------
// Event Wiring & Bootstrap
// ---------------------------------------------------------------------------
els.tabVideo.addEventListener('click', () => {
  state.mode = 'video';
  renderFormatControls();
});

els.tabAudio.addEventListener('click', () => {
  state.mode = 'audio';
  renderFormatControls();
});

els.previewForm.addEventListener('submit', (e) => {
  e.preventDefault();
  fetchMediaPreview();
});

els.urlInput.addEventListener('input', () => {
  const hasVal = els.urlInput.value.trim().length > 0;
  els.clearUrlBtn.classList.toggle('hidden', !hasVal);
  if (!hasVal) {
    clearPreview();
    hideFeedback();
  }
});

// Auto-preview shortly after pasting a valid URL
els.urlInput.addEventListener('paste', () => {
  setTimeout(() => {
    const val = els.urlInput.value.trim();
    els.clearUrlBtn.classList.toggle('hidden', !val);
    if (/^https?:\/\/\S+/i.test(val)) {
      fetchMediaPreview(val);
    }
  }, 40);
});

els.pasteBtn.addEventListener('click', async () => {
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) return;
    els.urlInput.value = text;
    els.clearUrlBtn.classList.remove('hidden');
    if (/^https?:\/\/\S+/i.test(text)) {
      fetchMediaPreview(text);
    }
  } catch {
    showFeedback('Clipboard access blocked — press Cmd+V inside the URL box.', 'info');
    els.urlInput.focus();
  }
});

els.clearUrlBtn.addEventListener('click', () => {
  els.urlInput.value = '';
  els.clearUrlBtn.classList.add('hidden');
  clearPreview();
  hideFeedback();
  els.urlInput.focus();
});

els.downloadBtn.addEventListener('click', startDownload);

els.openFolderBtn.addEventListener('click', () => {
  revealPath(state.outputDir);
});

els.saveFolderBtn.addEventListener('click', () => {
  saveOutputFolder(els.folderInput.value);
});

els.cookiesSelect.addEventListener('change', async () => {
  const nextBrowser = els.cookiesSelect.value;
  state.cookiesBrowser = nextBrowser;
  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookiesBrowser: nextBrowser }),
  });
  showFeedback(
    nextBrowser
      ? `Browser cookies enabled (${nextBrowser.toUpperCase()})`
      : 'Browser cookies disabled',
    'info',
  );
});

els.browseFolderBtn.addEventListener('click', async () => {
  els.browseFolderBtn.disabled = true;
  try {
    const res = await fetch('/api/pick-folder', { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.outputDir) {
      updateFolderDisplays(data.outputDir);
      showFeedback(`Save folder set to ${compactPath(data.outputDir)}`, 'success');
    }
  } finally {
    els.browseFolderBtn.disabled = false;
  }
});

els.clearHistoryBtn.addEventListener('click', async () => {
  const res = await fetch('/api/history', { method: 'DELETE' });
  if (res.ok) {
    state.history = [];
    renderHistory();
  }
});

async function init() {
  renderFormatControls();

  try {
    const [cfgRes, jobsRes] = await Promise.all([fetch('/api/config'), fetch('/api/jobs')]);
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      updateFolderDisplays(cfg.outputDir);
      state.cookiesBrowser = cfg.cookiesBrowser || '';
      els.cookiesSelect.value = state.cookiesBrowser;
      if (cfg.platform !== 'darwin') {
        els.browseFolderBtn.classList.add('hidden');
      }
      const statusParts = [];
      if (cfg.ytdlpVersion) statusParts.push(`YT-DLP ${cfg.ytdlpVersion}`);
      statusParts.push(cfg.ffmpegAvailable ? 'FFMPEG READY' : 'FFMPEG MISSING');
      els.toolingStatus.textContent = statusParts.join(' · ');

      if (!cfg.ytdlpVersion) {
        showFeedback('yt-dlp was not found in PATH. Install it with: brew install yt-dlp', 'error');
      } else if (!cfg.ffmpegAvailable) {
        showFeedback('ffmpeg not found — audio conversion (MP3/WAV) and HD merging require ffmpeg.', 'info');
      }
    }

    if (jobsRes.ok) {
      const data = await jobsRes.json();
      state.history = data.history || [];
      for (const job of data.jobs || []) {
        state.jobs.set(job.id, job);
        if (job.stage === 'downloading' || job.stage === 'converting') {
          subscribeToJob(job.id);
        }
      }
      renderJobs();
      renderHistory();
      updateDinoMood();
    }
  } catch {
    showFeedback('Could not reach local yt-dlp-dino server.', 'error');
  }
}

init();
