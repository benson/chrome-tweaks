'use strict';

const DEFAULT_SETTINGS = {
  windowedFullscreen: {
    enabled: true,
    videosOnly: true,
    disabledSites: [],
  },
  tweetclip: {
    enabled: true,
  },
};

const activeSummary = document.getElementById('activeSummary');
const wfEnabled = document.getElementById('wfEnabled');
const wfSubcontrols = document.getElementById('wfSubcontrols');
const wfSiteRow = document.getElementById('wfSiteRow');
const wfSiteDivider = document.getElementById('wfSiteDivider');
const wfSiteHost = document.getElementById('wfSiteHost');
const wfSiteToggle = document.getElementById('wfSiteToggle');
const wfModeVideos = document.getElementById('wfModeVideos');
const wfModeAll = document.getElementById('wfModeAll');
const wfExitBtn = document.getElementById('wfExitBtn');

const tcEnabled = document.getElementById('tcEnabled');
const tcActivePill = document.getElementById('tcActivePill');

let currentTabId = null;
let currentHost = '';
let state = structuredClone(DEFAULT_SETTINGS);

function extractHostname(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.toLowerCase();
    }
    return '';
  } catch (_) {
    return '';
  }
}

function isTwitterHost(host) {
  return (
    host === 'x.com' ||
    host.endsWith('.x.com') ||
    host === 'twitter.com' ||
    host.endsWith('.twitter.com')
  );
}

function render() {
  const wf = state.windowedFullscreen;
  const tc = state.tweetclip;

  const enabledCount = (wf.enabled ? 1 : 0) + (tc.enabled ? 1 : 0);
  activeSummary.textContent =
    enabledCount === 0
      ? 'All tweaks paused'
      : enabledCount === 1
        ? '1 of 2 tweaks enabled'
        : '2 of 2 tweaks enabled';

  // Windowed Fullscreen
  wfEnabled.checked = wf.enabled;
  wfSubcontrols.classList.toggle('disabled', !wf.enabled);

  if (currentHost) {
    wfSiteRow.classList.remove('hidden');
    wfSiteDivider.classList.remove('hidden');
    wfSiteHost.textContent = currentHost;
    wfSiteToggle.checked = !wf.disabledSites.includes(currentHost);
  } else {
    wfSiteRow.classList.add('hidden');
    wfSiteDivider.classList.add('hidden');
  }

  wfModeVideos.classList.toggle('active', wf.videosOnly);
  wfModeAll.classList.toggle('active', !wf.videosOnly);

  // TweetClip
  tcEnabled.checked = tc.enabled;
  tcActivePill.classList.toggle('hidden', !(tc.enabled && isTwitterHost(currentHost)));
}

async function saveState() {
  await chrome.storage.sync.set({
    windowedFullscreen: state.windowedFullscreen,
    tweetclip: state.tweetclip,
  });
}

async function init() {
  const [stored, tabs] = await Promise.all([
    chrome.storage.sync.get(DEFAULT_SETTINGS),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  const wf = stored.windowedFullscreen || {};
  const tc = stored.tweetclip || {};
  state = {
    windowedFullscreen: {
      enabled: wf.enabled !== false,
      videosOnly: wf.videosOnly !== false,
      disabledSites: Array.isArray(wf.disabledSites) ? wf.disabledSites : [],
    },
    tweetclip: {
      enabled: tc.enabled !== false,
    },
  };

  const tab = tabs && tabs[0];
  if (tab) {
    currentTabId = tab.id;
    currentHost = extractHostname(tab.url || '');

    if (typeof currentTabId === 'number') {
      chrome.tabs.sendMessage(currentTabId, { type: 'GET_WINDOWED_STATE' }, (resp) => {
        if (!chrome.runtime.lastError && resp && resp.active) {
          wfExitBtn.classList.remove('hidden');
        }
      });
    }
  }

  render();
}

wfEnabled.addEventListener('change', async () => {
  state.windowedFullscreen.enabled = wfEnabled.checked;
  render();
  await saveState();
});

wfSiteToggle.addEventListener('change', async () => {
  if (!currentHost) return;
  const set = new Set(state.windowedFullscreen.disabledSites);
  if (wfSiteToggle.checked) {
    set.delete(currentHost);
  } else {
    set.add(currentHost);
  }
  state.windowedFullscreen.disabledSites = Array.from(set);
  render();
  await saveState();
});

wfModeVideos.addEventListener('click', async () => {
  if (state.windowedFullscreen.videosOnly) return;
  state.windowedFullscreen.videosOnly = true;
  render();
  await saveState();
});

wfModeAll.addEventListener('click', async () => {
  if (!state.windowedFullscreen.videosOnly) return;
  state.windowedFullscreen.videosOnly = false;
  render();
  await saveState();
});

wfExitBtn.addEventListener('click', () => {
  if (typeof currentTabId !== 'number') return;
  chrome.tabs.sendMessage(currentTabId, { type: 'EXIT_WINDOWED_FULLSCREEN' }, () => {
    wfExitBtn.classList.add('hidden');
    window.close();
  });
});

tcEnabled.addEventListener('change', async () => {
  state.tweetclip.enabled = tcEnabled.checked;
  render();
  await saveState();
});

init();
