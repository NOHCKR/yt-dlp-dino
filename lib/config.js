import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

export const DEFAULT_OUTPUT_DIR = path.join(os.homedir(), 'Downloads', 'yt-dlp-dino');
const MAX_HISTORY_ITEMS = 60;

export function expandHomePath(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') {
    return DEFAULT_OUTPUT_DIR;
  }
  const trimmed = inputPath.trim();
  if (!trimmed) return DEFAULT_OUTPUT_DIR;
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  return dirPath;
}

export const ALLOWED_COOKIE_BROWSERS = new Set([
  '',
  'chrome',
  'safari',
  'firefox',
  'arc',
  'brave',
  'edge',
  'chromium',
]);

function defaultState() {
  return {
    outputDir: DEFAULT_OUTPUT_DIR,
    cookiesBrowser: '',
    history: [],
  };
}

export function loadState() {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      return defaultState();
    }
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const cookiesBrowser =
      typeof parsed.cookiesBrowser === 'string' && ALLOWED_COOKIE_BROWSERS.has(parsed.cookiesBrowser)
        ? parsed.cookiesBrowser
        : '';
    return {
      outputDir: typeof parsed.outputDir === 'string' && parsed.outputDir.trim()
        ? parsed.outputDir
        : DEFAULT_OUTPUT_DIR,
      cookiesBrowser,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY_ITEMS) : [],
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  ensureDir(DATA_DIR);
  const cookiesBrowser =
    typeof state.cookiesBrowser === 'string' && ALLOWED_COOKIE_BROWSERS.has(state.cookiesBrowser)
      ? state.cookiesBrowser
      : '';
  const sanitized = {
    outputDir: state.outputDir || DEFAULT_OUTPUT_DIR,
    cookiesBrowser,
    history: Array.isArray(state.history) ? state.history.slice(0, MAX_HISTORY_ITEMS) : [],
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(sanitized, null, 2), 'utf8');
  return sanitized;
}

export function setCookiesBrowser(browser) {
  const normalized = typeof browser === 'string' ? browser.trim().toLowerCase() : '';
  if (!ALLOWED_COOKIE_BROWSERS.has(normalized)) {
    throw new Error(`Unsupported browser for cookies: ${browser}`);
  }
  const state = loadState();
  state.cookiesBrowser = normalized;
  saveState(state);
  return normalized;
}

export function setOutputDir(nextPath) {
  const resolved = expandHomePath(nextPath);
  ensureDir(resolved);
  const state = loadState();
  state.outputDir = resolved;
  saveState(state);
  return resolved;
}

export function addHistoryEntry(entry) {
  const state = loadState();
  state.history = [entry, ...state.history.filter((item) => item.id !== entry.id)].slice(
    0,
    MAX_HISTORY_ITEMS,
  );
  saveState(state);
  return entry;
}

export function removeHistoryEntry(id) {
  const state = loadState();
  state.history = state.history.filter((item) => item.id !== id);
  saveState(state);
  return state.history;
}

export function clearHistory() {
  const state = loadState();
  state.history = [];
  saveState(state);
  return [];
}
