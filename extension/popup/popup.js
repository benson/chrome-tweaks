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
  videoWall: {
    enabled: true,
  },
  mediaMenu: {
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

const mmEnabled = document.getElementById('mmEnabled');
const vwEnabled = document.getElementById('vwEnabled');
const vwSubcontrols = document.getElementById('vwSubcontrols');
const vwOpenBtn = document.getElementById('vwOpenBtn');
const vwFileHint = document.getElementById('vwFileHint');
const vwFileAccessLink = document.getElementById('vwFileAccessLink');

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
  const vw = state.videoWall;
  const mm = state.mediaMenu;

  const total = 4;
  const enabledCount = [wf.enabled, tc.enabled, vw.enabled, mm.enabled].filter(Boolean).length;
  activeSummary.textContent =
    enabledCount === 0 ? 'All tweaks paused' : `${enabledCount} of ${total} tweaks enabled`;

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

  // Right-Click Menu
  mmEnabled.checked = mm.enabled;

  // Video Wall
  vwEnabled.checked = vw.enabled;
  vwSubcontrols.classList.toggle('disabled', !vw.enabled);
}

async function saveState() {
  await chrome.storage.sync.set({
    windowedFullscreen: state.windowedFullscreen,
    tweetclip: state.tweetclip,
    videoWall: state.videoWall,
    mediaMenu: state.mediaMenu,
  });
}

async function init() {
  const [stored, tabs] = await Promise.all([
    chrome.storage.sync.get(DEFAULT_SETTINGS),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  const wf = stored.windowedFullscreen || {};
  const tc = stored.tweetclip || {};
  const vw = stored.videoWall || {};
  const mm = stored.mediaMenu || {};
  state = {
    windowedFullscreen: {
      enabled: wf.enabled !== false,
      videosOnly: wf.videosOnly !== false,
      disabledSites: Array.isArray(wf.disabledSites) ? wf.disabledSites : [],
    },
    tweetclip: {
      enabled: tc.enabled !== false,
    },
    videoWall: {
      enabled: vw.enabled !== false,
    },
    mediaMenu: {
      enabled: mm.enabled !== false,
    },
  };

  chrome.extension.isAllowedFileSchemeAccess((allowed) => {
    vwFileHint.classList.toggle('hidden', allowed);
  });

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

mmEnabled.addEventListener('change', async () => {
  state.mediaMenu.enabled = mmEnabled.checked;
  render();
  await saveState();
});

vwEnabled.addEventListener('change', async () => {
  state.videoWall.enabled = vwEnabled.checked;
  render();
  await saveState();
});

vwOpenBtn.addEventListener('click', async () => {
  const url = chrome.runtime.getURL('tweaks/video-wall/player.html');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const existing = contexts.find((c) => (c.documentUrl || '').startsWith(url) && c.tabId >= 0);
  if (existing) {
    await chrome.tabs.update(existing.tabId, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
  window.close();
});

vwFileAccessLink.addEventListener('click', (event) => {
  event.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
  window.close();
});

init();
