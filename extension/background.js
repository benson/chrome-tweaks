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
  return {
    windowedFullscreen: {
      enabled: wf.enabled !== false,
      videosOnly: wf.videosOnly !== false,
      disabledSites: Array.isArray(wf.disabledSites) ? wf.disabledSites : [],
    },
    tweetclip: {
      enabled: tc.enabled !== false,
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
