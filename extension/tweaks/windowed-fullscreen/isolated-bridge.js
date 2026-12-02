(() => {
  'use strict';

  const DEFAULT_WF_CONFIG = {
    enabled: true,
    siteDisabled: false,
    videosOnly: true,
  };

  let lastConfig = { ...DEFAULT_WF_CONFIG };
  let isActiveFullscreen = false;

  function sendToMain(payload) {
    try {
      window.dispatchEvent(
        new CustomEvent('__wf_to_main__', {
          detail: JSON.stringify(payload),
        })
      );
    } catch (_) {
      // Ignore
    }
  }

  function computeLocalFallbackConfig(items) {
    const wf = (items && items.windowedFullscreen) || {};
    const enabled = wf.enabled !== false;
    const videosOnly = wf.videosOnly !== false;
    const disabledSites = Array.isArray(wf.disabledSites) ? wf.disabledSites : [];
    const host = (window.location.hostname || '').toLowerCase();
    const siteDisabled = Boolean(host && disabledSites.includes(host));
    return { enabled, videosOnly, siteDisabled };
  }

  function refreshConfig() {
    // Ask background service worker so cross-origin iframes inherit the top-level tab's hostname rule
    try {
      chrome.runtime.sendMessage({ type: 'GET_WF_CONFIG' }, (response) => {
        if (chrome.runtime.lastError || !response) {
          chrome.storage.sync.get(
            { windowedFullscreen: { enabled: true, videosOnly: true, disabledSites: [] } },
            (items) => {
              if (chrome.runtime.lastError) return;
              lastConfig = computeLocalFallbackConfig(items);
              sendToMain({ type: 'CONFIG', config: lastConfig });
            }
          );
          return;
        }
        lastConfig = {
          enabled: response.enabled !== false,
          videosOnly: response.videosOnly !== false,
          siteDisabled: Boolean(response.siteDisabled),
        };
        sendToMain({ type: 'CONFIG', config: lastConfig });
      });
    } catch (_) {
      // Extension context invalidated after reload
    }
  }

  window.addEventListener('__wf_to_isolated__', (event) => {
    if (!event || typeof event.detail !== 'string') return;
    let msg;
    try {
      msg = JSON.parse(event.detail);
    } catch (_) {
      return;
    }

    if (msg.type === 'READY') {
      sendToMain({ type: 'CONFIG', config: lastConfig });
      refreshConfig();
    } else if (msg.type === 'STATE') {
      isActiveFullscreen = Boolean(msg.active);
      if (window === window.top) {
        try {
          chrome.runtime.sendMessage({
            type: 'WF_STATE_CHANGED',
            active: isActiveFullscreen,
          });
        } catch (_) {}
      }
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' && changes.windowedFullscreen) {
      refreshConfig();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || window !== window.top) return;

    if (message.type === 'EXIT_WINDOWED_FULLSCREEN') {
      sendToMain({ type: 'EXIT' });
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === 'GET_WINDOWED_STATE') {
      sendResponse({ active: isActiveFullscreen });
      return true;
    }
  });

  refreshConfig();
})();
