// Video Wall — content script (top frame of every page).
//
// 1. Catches video files dropped onto a page that isn't using the drop itself
//    and sends them to the Video Wall tab via a hidden extension frame
//    (bridge.html), since File objects can't travel through chrome.runtime
//    messaging.
// 2. When Chrome has opened a dropped video as a file:// tab (drops on the New
//    Tab page or the tab strip, where content scripts can't run), hands that
//    file URL to the Video Wall instead. Needs "Allow access to file URLs".
(() => {
  'use strict';

  if (window.top !== window) return;

  const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv)$/i;
  const EXT_ORIGIN = new URL(chrome.runtime.getURL('')).origin;
  const BRIDGE_URL = chrome.runtime.getURL('tweaks/video-wall/bridge.html');

  let enabled = true;

  function readEnabled(items) {
    return !(items && items.videoWall && items.videoWall.enabled === false);
  }

  try {
    chrome.storage.sync.get({ videoWall: { enabled: true } }, (items) => {
      if (chrome.runtime.lastError) return;
      enabled = readEnabled(items);
      maybeHandOffFileTab();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes.videoWall) {
        enabled = readEnabled({ videoWall: changes.videoWall.newValue });
      }
    });
  } catch (_) {
    // Extension context invalidated
  }

  // -------------------------------------------------------------------------
  // file:// video tabs → Video Wall
  // -------------------------------------------------------------------------
  function maybeHandOffFileTab() {
    if (!enabled || location.protocol !== 'file:') return;
    if (!VIDEO_EXT.test(decodeURIComponent(location.pathname))) return;
    try {
      chrome.runtime.sendMessage({ type: 'VIDEO_WALL_ADD_FILE_URL', url: location.href }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {
      // Extension context invalidated
    }
  }

  // -------------------------------------------------------------------------
  // Drag & drop on regular pages
  // -------------------------------------------------------------------------
  function isVideoFile(file) {
    return (file.type || '').startsWith('video/') || VIDEO_EXT.test(file.name || '');
  }

  // During dragover only MIME types are visible, not names or contents.
  function dragHasVideo(dt) {
    if (!dt || !Array.from(dt.types || []).includes('Files')) return false;
    return Array.from(dt.items || []).some(
      (item) => item.kind === 'file' && (item.type || '').startsWith('video/')
    );
  }

  function isFileInput(target) {
    return target instanceof HTMLInputElement && target.type === 'file';
  }

  // ---- Drop hint overlay (pointer-events: none so it never steals the drag)
  let overlayHost = null;
  let hideTimer = 0;

  function showOverlay() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideOverlay, 200);
    if (overlayHost) return;
    overlayHost = document.createElement('div');
    const root = overlayHost.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        .veil {
          position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
          display: flex; align-items: center; justify-content: center;
          background: rgba(10, 12, 18, 0.55);
          box-shadow: inset 0 0 0 4px rgba(59, 130, 246, 0.9);
          font: 600 20px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: #fff;
        }
        .pill { padding: 14px 22px; border-radius: 12px; background: rgba(17, 19, 24, 0.9); }
      </style>
      <div class="veil"><div class="pill">Drop to add to Video Wall</div></div>`;
    (document.body || document.documentElement).appendChild(overlayHost);
  }

  function hideOverlay() {
    clearTimeout(hideTimer);
    if (overlayHost) {
      overlayHost.remove();
      overlayHost = null;
    }
  }

  // Bubble phase on window: runs after the page's own element/document
  // handlers, so a page that accepts the drop (upload zones, chat apps) has
  // already called preventDefault and we leave it alone.
  window.addEventListener('dragover', (event) => {
    if (!enabled || event.defaultPrevented || isFileInput(event.target)) return;
    if (!dragHasVideo(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    showOverlay();
  });

  window.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) hideOverlay();
  });

  window.addEventListener('drop', (event) => {
    hideOverlay();
    if (!enabled || event.defaultPrevented || isFileInput(event.target)) return;
    const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []).filter(isVideoFile);
    if (!files.length) return;
    event.preventDefault();
    sendToWall(files);
  });

  // -------------------------------------------------------------------------
  // Bridge frame
  // -------------------------------------------------------------------------
  let bridgePromise = null;

  function getBridge() {
    if (bridgePromise) return bridgePromise;
    bridgePromise = new Promise((resolve, reject) => {
      const host = document.createElement('div');
      host.style.setProperty('display', 'none', 'important');
      const root = host.attachShadow({ mode: 'closed' });
      const iframe = document.createElement('iframe');
      const timer = setTimeout(() => {
        window.removeEventListener('message', onReady);
        host.remove();
        reject(new Error('Video Wall bridge did not load'));
      }, 8000);
      function onReady(event) {
        if (event.source !== iframe.contentWindow || event.origin !== EXT_ORIGIN) return;
        if (!event.data || event.data.type !== 'VIDEO_WALL_BRIDGE_READY') return;
        clearTimeout(timer);
        window.removeEventListener('message', onReady);
        resolve(iframe);
      }
      window.addEventListener('message', onReady);
      iframe.src = BRIDGE_URL;
      root.appendChild(iframe);
      (document.body || document.documentElement).appendChild(host);
    });
    bridgePromise.catch(() => {
      bridgePromise = null;
    });
    return bridgePromise;
  }

  async function sendToWall(files) {
    try {
      const iframe = await getBridge();
      const result = await new Promise((resolve) => {
        const requestId = Math.random().toString(36).slice(2);
        function onDone(event) {
          if (event.source !== iframe.contentWindow || event.origin !== EXT_ORIGIN) return;
          if (!event.data || event.data.type !== 'VIDEO_WALL_DONE' || event.data.requestId !== requestId) return;
          window.removeEventListener('message', onDone);
          resolve(event.data);
        }
        window.addEventListener('message', onDone);
        iframe.contentWindow.postMessage({ type: 'VIDEO_WALL_ADD', requestId, files }, EXT_ORIGIN);
      });
      if (!result.ok) throw new Error(result.error || 'unknown error');
    } catch (err) {
      showToast('Video Wall: ' + (err && err.message ? err.message : err));
    }
  }

  function showToast(text) {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        div {
          position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
          z-index: 2147483647; padding: 10px 16px; border-radius: 10px;
          background: #1b1f27; color: #f1f5f9; border: 1px solid #ef4444;
          font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
      </style>
      <div></div>`;
    root.querySelector('div').textContent = text;
    (document.body || document.documentElement).appendChild(host);
    setTimeout(() => host.remove(), 4000);
  }
})();
