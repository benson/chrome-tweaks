// Video Wall — the tab that tiles every dropped video.
//
// Videos arrive three ways:
//   - window.videoWall.addFiles(files): called directly by bridge.js with
//     File objects dropped on another page
//   - chrome.runtime message VIDEO_WALL_PLAYER_ADD_URLS: file:// URLs of
//     videos Chrome opened itself (drops on the New Tab page or tab strip)
//   - drops / the file picker on this page
//
// file:// URLs are kept in the location hash so a reload restores them.
// Dropped files can't survive a reload.
'use strict';

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv)$/i;

const wall = document.getElementById('wall');
const empty = document.getElementById('empty');
const dropVeil = document.getElementById('dropVeil');
const picker = document.getElementById('picker');
const tileTpl = document.getElementById('tileTpl');

const tiles = [];
// Tiles muted only because Chrome blocked autoplay with sound; they get their
// sound back on the first click or key press in this tab.
const blockedAudio = new Set();
let myTabId = null;

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------
function isVideoFile(file) {
  return (file.type || '').startsWith('video/') || VIDEO_EXT.test(file.name || '');
}

function nameFromFileUrl(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop()) || url;
  } catch (_) {
    return url;
  }
}

function addTile({ src, name, revoke = false, fileUrl = null }) {
  const el = tileTpl.content.firstElementChild.cloneNode(true);
  const video = el.querySelector('video');
  const tile = { el, video, src, name, revoke, fileUrl, aspect: 16 / 9, wheelAcc: 0, volTimer: 0 };

  el.querySelector('.name').textContent = name;
  el.querySelector('.name').title = name;
  el.querySelector('.close').addEventListener('click', () => removeTile(tile));
  el.querySelector('.audio').addEventListener('click', () => {
    blockedAudio.delete(tile);
    video.muted = !video.muted;
    if (!video.muted) playTile(tile);
  });

  video.addEventListener('loadedmetadata', () => {
    if (video.videoWidth && video.videoHeight) {
      tile.aspect = video.videoWidth / video.videoHeight;
      layout();
    }
  });

  video.addEventListener('volumechange', () => renderAudio(tile));
  el.addEventListener('wheel', (event) => onTileWheel(tile, event), { passive: false });

  video.addEventListener('error', () => {
    const box = el.querySelector('.error');
    box.textContent = `Chrome can't play “${name}”. Its format or codec isn't supported.`;
    box.classList.remove('hidden');
  });

  tiles.push(tile);
  wall.appendChild(el);

  video.muted = false;
  video.src = src;
  renderAudio(tile);
  playTile(tile);

  layout();
  saveHash();
  return tile;
}

function removeTile(tile) {
  const i = tiles.indexOf(tile);
  if (i === -1) return;
  tiles.splice(i, 1);
  tile.video.pause();
  tile.video.removeAttribute('src');
  tile.video.load();
  tile.el.remove();
  if (tile.revoke) URL.revokeObjectURL(tile.src);
  blockedAudio.delete(tile);
  clearTimeout(tile.volTimer);
  layout();
  saveHash();
}

function playTile(tile) {
  const video = tile.video;
  video.play().catch((err) => {
    if (err && err.name === 'NotAllowedError' && !video.muted) {
      // Autoplay with sound needs a user gesture on this tab: play muted for
      // now and unmute on the first click or key press.
      blockedAudio.add(tile);
      video.muted = true;
      video.play().catch(() => {});
    }
  });
}

function renderAudio(tile) {
  const btn = tile.el.querySelector('.audio');
  btn.textContent = tile.video.muted ? '🔇' : '🔊';
  btn.title = tile.video.muted ? 'Unmute' : 'Mute';
}

// ---------------------------------------------------------------------------
// Scroll wheel over a tile: volume. Up = louder, down = quieter, 5% per notch.
// Trackpads send many small deltas, so they're summed until a notch's worth.
// Ctrl+wheel is left alone so page zoom still works.
// ---------------------------------------------------------------------------
const VOLUME_STEP = 0.05;
const WHEEL_NOTCH_PX = 100;

function onTileWheel(tile, event) {
  if (event.ctrlKey || !event.deltaY) return;
  event.preventDefault();

  const px = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaMode === 2 ? event.deltaY * 100 : event.deltaY;
  // Reset the running total when the direction flips.
  if (Math.sign(px) !== Math.sign(tile.wheelAcc)) tile.wheelAcc = 0;
  tile.wheelAcc += px;
  const notches = Math.trunc(tile.wheelAcc / WHEEL_NOTCH_PX);
  if (!notches) return;
  tile.wheelAcc -= notches * WHEEL_NOTCH_PX;

  const video = tile.video;
  // A muted tile counts as 0 while you scroll, so scrolling up unmutes it
  // from 5% instead of jumping to its old volume.
  const current = video.muted ? 0 : video.volume;
  const next = Math.round(Math.min(1, Math.max(0, current - notches * VOLUME_STEP)) * 100) / 100;
  video.volume = next;
  // A wheel isn't a user gesture, so unmuting a tile Chrome muted for autoplay
  // would make Chrome pause it. Those wait for the first click as before.
  if (next > 0 && video.muted && !blockedAudio.has(tile)) video.muted = false;
  else if (next === 0) video.muted = true;
  showVolume(tile);
}

function showVolume(tile) {
  const badge = tile.el.querySelector('.volume');
  const video = tile.video;
  badge.textContent = video.muted ? (blockedAudio.has(tile) ? 'Click to unmute' : 'Muted') : `${Math.round(video.volume * 100)}%`;
  badge.classList.remove('hidden');
  clearTimeout(tile.volTimer);
  tile.volTimer = setTimeout(() => badge.classList.add('hidden'), 900);
}

function unlockAudio() {
  for (const tile of blockedAudio) {
    if (!tiles.includes(tile)) continue;
    tile.video.muted = false;
    playTile(tile);
  }
  blockedAudio.clear();
}
document.addEventListener('pointerdown', unlockAudio, true);
document.addEventListener('keydown', unlockAudio, true);

// ---------------------------------------------------------------------------
// Layout: choose the column count that makes tiles largest
// ---------------------------------------------------------------------------
function layout() {
  const n = tiles.length;
  empty.classList.toggle('hidden', n > 0);
  document.title = n ? `Video Wall (${n})` : 'Video Wall';
  if (!n) return;

  const gap = parseFloat(getComputedStyle(wall).gap) || 0;
  const W = window.innerWidth - 2 * gap;
  const H = window.innerHeight - 2 * gap;
  const aspect = tiles.reduce((sum, t) => sum + t.aspect, 0) / n;

  let best = { cols: 1, rows: n, size: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellW = (W - (cols - 1) * gap) / cols;
    const cellH = (H - (rows - 1) * gap) / rows;
    const videoW = Math.min(cellW, cellH * aspect);
    if (videoW > best.size + 0.5) best = { cols, rows, size: videoW };
  }

  wall.style.setProperty('--cols', best.cols);
  wall.style.setProperty('--rows', best.rows);
}
window.addEventListener('resize', layout);

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
function addFiles(files) {
  for (const file of Array.from(files || [])) {
    if (!isVideoFile(file)) continue;
    addTile({ src: URL.createObjectURL(file), name: file.name || 'video', revoke: true });
  }
}

function addUrls(urls) {
  for (const url of urls || []) {
    if (typeof url !== 'string' || !url.startsWith('file:')) continue;
    if (tiles.some((t) => t.fileUrl === url)) continue;
    addTile({ src: url, name: nameFromFileUrl(url), fileUrl: url });
  }
}

function saveHash() {
  const params = new URLSearchParams();
  for (const t of tiles) if (t.fileUrl) params.append('src', t.fileUrl);
  const hash = params.toString();
  history.replaceState(null, '', hash ? '#' + hash : location.pathname);
}

function loadHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  addUrls(params.getAll('src'));
}

// Drops onto this tab
let veilTimer = 0;
window.addEventListener('dragover', (event) => {
  if (!Array.from(event.dataTransfer.types || []).includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  dropVeil.classList.remove('hidden');
  clearTimeout(veilTimer);
  veilTimer = setTimeout(() => dropVeil.classList.add('hidden'), 200);
});

window.addEventListener('drop', (event) => {
  event.preventDefault();
  dropVeil.classList.add('hidden');
  addFiles(event.dataTransfer.files);
});

document.getElementById('pickBtn').addEventListener('click', () => picker.click());
picker.addEventListener('change', () => {
  addFiles(picker.files);
  picker.value = '';
});

// Space: play/pause everything (unless a video or button has focus and wants it)
document.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.repeat) return;
  const t = event.target;
  if (t instanceof HTMLVideoElement || t instanceof HTMLButtonElement || t instanceof HTMLInputElement) return;
  if (!tiles.length) return;
  event.preventDefault();
  const anyPlaying = tiles.some((tile) => !tile.video.paused);
  for (const tile of tiles) {
    if (anyPlaying) tile.video.pause();
    else playTile(tile);
  }
});

// Messages from the background (file:// handoff)
chrome.runtime.onMessage.addListener((message) => {
  if (!message || message.type !== 'VIDEO_WALL_PLAYER_ADD_URLS') return;
  if (message.tabId !== myTabId) return;
  addUrls(message.urls);
});

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
window.videoWall = { ready: false, addFiles, addUrls };

chrome.tabs.getCurrent((tab) => {
  myTabId = tab ? tab.id : null;
  loadHash();
  layout();
  window.videoWall.ready = true;
});
