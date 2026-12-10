'use strict';

const TWEETCLIP_HOST = 'com.bensonperry.tweetclip';
const TWEETCLIP_MENU_ID = 'tweetclip-copy-video';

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
};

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

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  const wf = stored.windowedFullscreen || {};
  const tc = stored.tweetclip || {};
  const vw = stored.videoWall || {};
  return {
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
  };
}

async function getWfConfigForUrl(url) {
  const { windowedFullscreen } = await getSettings();
  const hostname = extractHostname(url);
  return {
    enabled: windowedFullscreen.enabled,
    videosOnly: windowedFullscreen.videosOnly,
    siteDisabled: Boolean(hostname && windowedFullscreen.disabledSites.includes(hostname)),
    hostname,
  };
}

// ---------------------------------------------------------------------------
// TweetClip: context menu + native messaging
// ---------------------------------------------------------------------------
async function syncTweetClipMenu() {
  const { tweetclip } = await getSettings();
  await chrome.contextMenus.removeAll().catch(() => {});
  if (!tweetclip.enabled) return;

  chrome.contextMenus.create(
    {
      id: TWEETCLIP_MENU_ID,
      title: 'Copy video to clipboard',
      contexts: ['all'],
      documentUrlPatterns: ['https://x.com/*', 'https://twitter.com/*'],
    },
    () => {
      // Suppress duplicate-id noise if two syncs race on startup
      void chrome.runtime.lastError;
    }
  );
}

function notifyTweetClip(message) {
  chrome.notifications.create('tweetclip', {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: 'TweetClip',
    message,
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== TWEETCLIP_MENU_ID || !tab || typeof tab.id !== 'number') return;

  const url = await chrome.tabs
    .sendMessage(tab.id, 'getTweetUrl', { frameId: 0 })
    .catch(() => null);
  if (!url) return notifyTweetClip('No tweet found under the cursor');

  notifyTweetClip('Downloading…');
  chrome.runtime.sendNativeMessage(TWEETCLIP_HOST, { url }, (res) => {
    if (chrome.runtime.lastError) {
      return notifyTweetClip('Native host error: ' + chrome.runtime.lastError.message);
    }
    notifyTweetClip(res && res.ok ? 'Video copied — ready to paste' : 'Failed: ' + (res?.error || 'unknown error'));
  });
});

// ---------------------------------------------------------------------------
// Video Wall: one tab that tiles every video dropped into Chrome
// ---------------------------------------------------------------------------
const VIDEO_WALL_URL = chrome.runtime.getURL('tweaks/video-wall/player.html');

// A just-created wall tab may not show up in getContexts until its page has
// loaded, so remember it to keep quick back-to-back drops in one wall.
let pendingWallTabId = null;

async function findVideoWallTab() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const ctx = contexts.find((c) => (c.documentUrl || '').startsWith(VIDEO_WALL_URL) && c.tabId >= 0);
  if (ctx) return { tabId: ctx.tabId, windowId: ctx.windowId };
  if (pendingWallTabId !== null) {
    const tab = await chrome.tabs.get(pendingWallTabId).catch(() => null);
    if (tab) return { tabId: tab.id, windowId: tab.windowId };
    pendingWallTabId = null;
  }
  return null;
}

async function focusTab(tabId, windowId) {
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  await chrome.windows.update(windowId, { focused: true }).catch(() => {});
}

async function openVideoWall(senderTab) {
  const existing = await findVideoWallTab();
  if (existing) {
    await focusTab(existing.tabId, existing.windowId);
    return existing.tabId;
  }
  const props = { url: VIDEO_WALL_URL, active: true };
  if (senderTab && typeof senderTab.windowId === 'number') {
    props.windowId = senderTab.windowId;
    props.index = senderTab.index + 1;
  }
  const tab = await chrome.tabs.create(props);
  pendingWallTabId = tab.id;
  return tab.id;
}

// Chrome opened a dropped video as a file:// tab (drop on the New Tab page or
// tab strip). Turn that tab into the wall, or add the video to the open wall
// and put the tab back the way it was.
async function handOffFileTab(fileTab, url) {
  const existing = await findVideoWallTab();
  if (!existing) {
    const hash = new URLSearchParams([['src', url]]).toString();
    await chrome.tabs.update(fileTab.id, { url: VIDEO_WALL_URL + '#' + hash });
    pendingWallTabId = fileTab.id;
    return;
  }
  await chrome.runtime
    .sendMessage({ type: 'VIDEO_WALL_PLAYER_ADD_URLS', tabId: existing.tabId, urls: [url] })
    .catch(() => {});
  await focusTab(existing.tabId, existing.windowId);
  try {
    await chrome.tabs.goBack(fileTab.id);
  } catch (_) {
    await chrome.tabs.remove(fileTab.id).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Lifecycle & Storage Sync
// ---------------------------------------------------------------------------
chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  await chrome.storage.sync.set(settings);
  await syncTweetClipMenu();
});

chrome.runtime.onStartup.addListener(() => {
  syncTweetClipMenu();
});

// "incognito": "split" gives incognito windows their own copy of this worker.
// onInstalled/onStartup never fire there, so set up its menu when it starts.
if (chrome.extension.inIncognitoContext) {
  syncTweetClipMenu();
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'sync' && changes.tweetclip) {
    syncTweetClipMenu();
  }
});

// ---------------------------------------------------------------------------
// Messaging (Windowed Fullscreen)
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return;

  if (message.type === 'VIDEO_WALL_OPEN') {
    // From bridge.html, which only exists inside a page's tab
    openVideoWall(sender && sender.tab)
      .then((tabId) => sendResponse({ tabId }))
      .catch((err) => sendResponse({ error: err && err.message ? err.message : String(err) }));
    return true;
  }

  if (message.type === 'VIDEO_WALL_ADD_FILE_URL') {
    const tab = sender && sender.tab;
    const url = typeof message.url === 'string' ? message.url : '';
    if (tab && typeof tab.id === 'number' && url.startsWith('file:') && sender.frameId === 0) {
      getSettings()
        .then(({ videoWall }) => (videoWall.enabled ? handOffFileTab(tab, url) : null))
        .catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'GET_WF_CONFIG') {
    const tabUrl = (sender && sender.tab && sender.tab.url) || message.url || '';
    getWfConfigForUrl(tabUrl)
      .then((cfg) => sendResponse(cfg))
      .catch(() => sendResponse({ enabled: true, videosOnly: true, siteDisabled: false, hostname: '' }));
    return true;
  }

  if (message.type === 'WF_STATE_CHANGED') {
    const tabId = sender && sender.tab && sender.tab.id;
    if (typeof tabId === 'number') {
      if (message.active) {
        chrome.action.setBadgeText({ tabId, text: 'WIN' }).catch(() => {});
        chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563eb' }).catch(() => {});
        chrome.action.setBadgeTextColor?.({ tabId, color: '#ffffff' }).catch(() => {});
      } else {
        chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
      }
    }
    sendResponse({ ok: true });
    return false;
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
});
