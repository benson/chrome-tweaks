(() => {
  'use strict';

  if (window.__WF_INITIALIZED__) return;
  Object.defineProperty(window, '__WF_INITIALIZED__', {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });

  // ---------------------------------------------------------------------------
  // 1. Capture native Fullscreen APIs before page scripts run
  // ---------------------------------------------------------------------------
  const origRequestFullscreen = Element.prototype.requestFullscreen;
  const origWebkitRequestFullscreen = Element.prototype.webkitRequestFullscreen;
  const origWebkitRequestFullScreen = Element.prototype.webkitRequestFullScreen;

  const origExitFullscreen = Document.prototype.exitFullscreen;
  const origWebkitExitFullscreen = Document.prototype.webkitExitFullscreen;
  const origWebkitCancelFullScreen = Document.prototype.webkitCancelFullScreen;

  const origVideoEnterFullscreen = HTMLVideoElement.prototype.webkitEnterFullscreen;
  const origVideoEnterFullScreen = HTMLVideoElement.prototype.webkitEnterFullScreen;
  const origVideoExitFullscreen = HTMLVideoElement.prototype.webkitExitFullscreen;
  const origVideoExitFullScreen = HTMLVideoElement.prototype.webkitExitFullScreen;

  const docFsElDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
  const docWebkitFsElDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'webkitFullscreenElement');
  const docWebkitCurFsElDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'webkitCurrentFullScreenElement');
  const docFsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreen');
  const docWebkitIsFsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'webkitIsFullScreen');
  const docFsEnabledDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenEnabled');
  const docWebkitFsEnabledDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'webkitFullscreenEnabled');

  const shadowFsElDesc =
    typeof ShadowRoot !== 'undefined'
      ? Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'fullscreenElement')
      : null;

  const videoDisplayingFsDesc = Object.getOwnPropertyDescriptor(
    HTMLVideoElement.prototype,
    'webkitDisplayingFullscreen'
  );

  function getNativeFullscreenElement(doc = document) {
    try {
      if (docFsElDesc && docFsElDesc.get) return docFsElDesc.get.call(doc);
      if (docWebkitFsElDesc && docWebkitFsElDesc.get) return docWebkitFsElDesc.get.call(doc);
      if (docWebkitCurFsElDesc && docWebkitCurFsElDesc.get) return docWebkitCurFsElDesc.get.call(doc);
    } catch (_) {
      // Ignore illegal invocation on detached documents
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 2. State & Configuration
  // ---------------------------------------------------------------------------
  const config = {
    enabled: true,
    siteDisabled: false,
    videosOnly: true,
  };

  let windowedEl = null;          // Element currently in windowed fullscreen in THIS frame
  let isChildIframeHost = false;  // True when windowedEl is an <iframe> maximized on behalf of a child frame
  let markedAncestors = [];       // Ancestor elements marked with data-wf-ancestor
  let savedScrollX = 0;
  let savedScrollY = 0;
  let disconnectObserver = null;

  let shiftHeld = false;
  let lastShiftPointerTs = 0;
  let allowNativeOnceTs = 0;
  let isDispatchingSynthetic = false;
  let suppressNextNativeExit = false;
  let suppressNativeExitTimer = null;
  let handlingNativeFsTs = 0;

  const STYLE_ATTR = 'data-wf-style';
  // Lock page scroll on <html> only. Adding overflow: hidden to <body> as well
  // stops <body> from passing its overflow up to the viewport, which resets
  // window.scrollY to 0. Virtualized feeds (X's timeline) then unmount the row
  // holding the video, which ends windowed fullscreen and restarts the video.
  const WF_CSS = `
html[data-wf-active="true"] {
  overflow: hidden !important;
  overscroll-behavior: none !important;
}

body[data-wf-active="true"] {
  overscroll-behavior: none !important;
}

[data-wf-ancestor="true"] {
  transform: none !important;
  -webkit-transform: none !important;
  filter: none !important;
  -webkit-filter: none !important;
  perspective: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  contain: none !important;
  will-change: auto !important;
  clip-path: none !important;
  -webkit-clip-path: none !important;
  mask: none !important;
  -webkit-mask: none !important;
  overflow: visible !important;
  z-index: 2147483647 !important;
  isolation: auto !important;
  opacity: 1 !important;
  visibility: visible !important;
}

[data-wf-fullscreen="true"] {
  position: fixed !important;
  inset: 0 !important;
  top: 0 !important;
  left: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  width: 100% !important;
  height: 100% !important;
  min-width: 100% !important;
  min-height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  z-index: 2147483647 !important;
  background-color: #000 !important;
  box-sizing: border-box !important;
  transform: none !important;
  -webkit-transform: none !important;
  filter: none !important;
  -webkit-filter: none !important;
  clip-path: none !important;
  -webkit-clip-path: none !important;
  visibility: visible !important;
  opacity: 1 !important;
}

video[data-wf-fullscreen="true"] {
  object-fit: contain !important;
}

iframe[data-wf-fullscreen="true"] {
  display: block !important;
  border: none !important;
}
`;

  // ---------------------------------------------------------------------------
  // 3. Helpers
  // ---------------------------------------------------------------------------
  function ensureStyleInRoot(root) {
    if (!root) return;
    try {
      const container = root === document ? (document.head || document.documentElement) : root;
      if (!container) return;
      if (container.querySelector && container.querySelector(`style[${STYLE_ATTR}]`)) return;
      const style = document.createElement('style');
      style.setAttribute(STYLE_ATTR, 'true');
      style.textContent = WF_CSS;
      container.appendChild(style);
    } catch (_) {
      // Ignore if root cannot accept styles
    }
  }

  function retargetForRoot(el, root) {
    if (!el) return null;
    let current = el;
    while (current) {
      const nodeRoot = current.getRootNode ? current.getRootNode() : document;
      if (nodeRoot === root) return current;
      if (nodeRoot && nodeRoot.host) {
        current = nodeRoot.host;
      } else {
        return null;
      }
    }
    return null;
  }

  function isShiftBypassActive() {
    return shiftHeld || (Date.now() - lastShiftPointerTs < 650);
  }

  function containsMediaDeep(rootEl, maxNodes = 2500) {
    if (!rootEl) return false;
    try {
      if (rootEl.tagName === 'VIDEO' || rootEl.tagName === 'IFRAME') return true;
      if (rootEl.querySelector && rootEl.querySelector('video, iframe')) return true;

      // Also check inside open Shadow DOMs (e.g. Reddit shreddit-player, web components)
      const stack = [rootEl];
      let visited = 0;
      while (stack.length > 0 && visited < maxNodes) {
        const node = stack.pop();
        visited++;

        if (node.shadowRoot) {
          if (node.shadowRoot.querySelector('video, iframe')) return true;
          const shadowChildren = node.shadowRoot.children;
          for (let i = 0; i < shadowChildren.length; i++) {
            stack.push(shadowChildren[i]);
          }
        }

        const children = node.children;
        if (children) {
          for (let i = 0; i < children.length; i++) {
            stack.push(children[i]);
          }
        }
      }
    } catch (_) {
      // Ignore DOM traversal issues
    }
    return false;
  }

  function overlapsAnyVideo(el) {
    try {
      const videos = document.querySelectorAll('video');
      if (!videos.length) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;

      for (let i = 0; i < videos.length; i++) {
        const vRect = videos[i].getBoundingClientRect();
        if (vRect.width <= 0 || vRect.height <= 0) continue;
        const intersects =
          rect.left < vRect.right &&
          rect.right > vRect.left &&
          rect.top < vRect.bottom &&
          rect.bottom > vRect.top;
        if (intersects) return true;
      }
    } catch (_) {
      // Ignore
    }
    return false;
  }

  function shouldIntercept(el) {
    if (!config.enabled || config.siteDisabled) return false;
    if (isShiftBypassActive()) return false;
    if (!el || !(el instanceof Element)) return false;
    if (!config.videosOnly) return true;

    const tag = el.tagName;
    if (tag === 'VIDEO' || tag === 'IFRAME') return true;
    if (containsMediaDeep(el)) return true;

    if (el === document.documentElement || el === document.body) {
      if (containsMediaDeep(document.documentElement)) return true;
    }

    if (overlapsAnyVideo(el)) return true;

    return false;
  }

  function findIframeForSource(sourceWindow, root = document) {
    if (!sourceWindow || !root) return null;
    try {
      const iframes = root.querySelectorAll('iframe');
      for (let i = 0; i < iframes.length; i++) {
        if (iframes[i].contentWindow === sourceWindow) return iframes[i];
      }

      // Search open shadow roots too
      const all = root.querySelectorAll('*');
      const limit = Math.min(all.length, 3000);
      for (let i = 0; i < limit; i++) {
        if (all[i].shadowRoot) {
          const found = findIframeForSource(sourceWindow, all[i].shadowRoot);
          if (found) return found;
        }
      }
    } catch (_) {
      // Ignore
    }
    return null;
  }

  function postToIsolated(payload) {
    try {
      window.dispatchEvent(
        new CustomEvent('__wf_to_isolated__', {
          detail: JSON.stringify(payload),
        })
      );
    } catch (_) {
      // Ignore
    }
  }

  function dispatchFullscreenEvents(target) {
    isDispatchingSynthetic = true;
    try {
      const eventTarget = target && target.isConnected ? target : document;
      const fsEvent = new Event('fullscreenchange', { bubbles: true, composed: true });
      const webkitFsEvent = new Event('webkitfullscreenchange', { bubbles: true, composed: true });
      eventTarget.dispatchEvent(fsEvent);
      eventTarget.dispatchEvent(webkitFsEvent);
    } finally {
      isDispatchingSynthetic = false;
    }
  }

  function dispatchResizeEvents() {
    try {
      window.dispatchEvent(new Event('resize'));
      requestAnimationFrame(() => {
        try {
          window.dispatchEvent(new Event('resize'));
        } catch (_) {}
      });
      setTimeout(() => {
        try {
          window.dispatchEvent(new Event('resize'));
        } catch (_) {}
      }, 120);
    } catch (_) {
      // Ignore
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Enter / Exit Windowed Fullscreen
  // ---------------------------------------------------------------------------
  function clearDomMarkers() {
    if (disconnectObserver) {
      disconnectObserver.disconnect();
      disconnectObserver = null;
    }

    if (windowedEl) {
      try {
        windowedEl.removeAttribute('data-wf-fullscreen');
        windowedEl.removeAttribute('data-wf-root-fullscreen');
      } catch (_) {}
    }

    for (let i = 0; i < markedAncestors.length; i++) {
      try {
        markedAncestors[i].removeAttribute('data-wf-ancestor');
      } catch (_) {}
    }
    markedAncestors = [];

    try {
      if (document.documentElement) document.documentElement.removeAttribute('data-wf-active');
      if (document.body) document.body.removeAttribute('data-wf-active');
    } catch (_) {}
  }

  function applyDomMarkers(el) {
    ensureStyleInRoot(document);

    const isRootEl = el === document.documentElement || el === document.body;

    if (isRootEl) {
      el.setAttribute('data-wf-root-fullscreen', 'true');
    } else {
      const elRoot = el.getRootNode ? el.getRootNode() : document;
      if (elRoot && elRoot !== document) {
        ensureStyleInRoot(elRoot);
      }

      el.setAttribute('data-wf-fullscreen', 'true');

      if (document.documentElement) document.documentElement.setAttribute('data-wf-active', 'true');
      if (document.body) document.body.setAttribute('data-wf-active', 'true');

      // Walk ancestors (crossing Shadow DOM boundaries) to neutralize clipping/stacking traps
      let cur = el;
      const ancestors = [];
      while (cur) {
        let next = cur.parentElement;
        if (!next) {
          const root = cur.getRootNode ? cur.getRootNode() : null;
          if (root && root.host) {
            ensureStyleInRoot(root);
            next = root.host;
          }
        }
        if (!next || next === document.body || next === document.documentElement) {
          break;
        }
        const nextRoot = next.getRootNode ? next.getRootNode() : document;
        if (nextRoot && nextRoot !== document) {
          ensureStyleInRoot(nextRoot);
        }
        next.setAttribute('data-wf-ancestor', 'true');
        ancestors.push(next);
        cur = next;
      }
      markedAncestors = ancestors;
    }

    // Watch for SPA removal of the fullscreened element so we never leave the page stuck
    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
      disconnectObserver = new MutationObserver(() => {
        if (windowedEl && !windowedEl.isConnected) {
          exitWindowedFullscreen();
        }
      });
      disconnectObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  function enterWindowedFullscreen(el, { asChildIframeHost = false } = {}) {
    if (!el || !el.isConnected) {
      return Promise.reject(new TypeError('Failed to execute requestFullscreen: element is not connected.'));
    }

    // If replacing an existing windowed fullscreen element in this frame, clean up old markers first
    if (windowedEl && windowedEl !== el) {
      clearDomMarkers();
    } else if (!windowedEl) {
      savedScrollX = window.scrollX || 0;
      savedScrollY = window.scrollY || 0;
    }

    windowedEl = el;
    isChildIframeHost = asChildIframeHost;

    applyDomMarkers(el);

    // Notify parent frame if we're inside an iframe so the parent maximizes our <iframe>
    if (window !== window.top && window.parent) {
      try {
        window.parent.postMessage({ __wf: true, type: 'WF_CHILD_ENTER' }, '*');
      } catch (_) {}
    }

    if (window === window.top) {
      postToIsolated({ type: 'STATE', active: true });
    }

    if (!asChildIframeHost) {
      dispatchFullscreenEvents(el);
    }
    dispatchResizeEvents();

    return Promise.resolve();
  }

  function exitWindowedFullscreen({ fromParent = false, fromChild = false } = {}) {
    if (!windowedEl) return Promise.resolve();

    const prevEl = windowedEl;
    const wasChildHost = isChildIframeHost;

    // If exiting from this frame (e.g. Escape key in top frame) while hosting a fullscreen child iframe,
    // tell the child iframe to exit too so its player updates its state.
    if (wasChildHost && !fromChild && prevEl && prevEl.contentWindow) {
      try {
        prevEl.contentWindow.postMessage({ __wf: true, type: 'WF_PARENT_EXIT' }, '*');
      } catch (_) {}
    }

    clearDomMarkers();
    windowedEl = null;
    isChildIframeHost = false;

    try {
      window.scrollTo(savedScrollX, savedScrollY);
    } catch (_) {}

    if (!fromParent && window !== window.top && window.parent) {
      try {
        window.parent.postMessage({ __wf: true, type: 'WF_CHILD_EXIT' }, '*');
      } catch (_) {}
    }

    if (window === window.top) {
      postToIsolated({ type: 'STATE', active: false });
    }

    if (!wasChildHost) {
      dispatchFullscreenEvents(prevEl);
    }
    dispatchResizeEvents();

    return Promise.resolve();
  }

  // ---------------------------------------------------------------------------
  // 5. Patch Fullscreen API Methods & Getters
  // ---------------------------------------------------------------------------
  function patchedRequestFullscreen(origFn, el, args) {
    if (shouldIntercept(el)) {
      return enterWindowedFullscreen(el);
    }
    // User bypassed with Shift or extension is disabled -> allow native fullscreen
    allowNativeOnceTs = Date.now();
    if (typeof origFn === 'function') {
      return origFn.apply(el, args);
    }
    return Promise.resolve();
  }

  Element.prototype.requestFullscreen = function requestFullscreen(...args) {
    return patchedRequestFullscreen(origRequestFullscreen, this, args);
  };

  if (typeof origWebkitRequestFullscreen === 'function') {
    Element.prototype.webkitRequestFullscreen = function webkitRequestFullscreen(...args) {
      return patchedRequestFullscreen(origWebkitRequestFullscreen, this, args);
    };
  }

  if (typeof origWebkitRequestFullScreen === 'function') {
    Element.prototype.webkitRequestFullScreen = function webkitRequestFullScreen(...args) {
      return patchedRequestFullscreen(origWebkitRequestFullScreen, this, args);
    };
  }

  if (typeof origVideoEnterFullscreen === 'function') {
    HTMLVideoElement.prototype.webkitEnterFullscreen = function webkitEnterFullscreen(...args) {
      if (shouldIntercept(this)) {
        enterWindowedFullscreen(this);
        return;
      }
      allowNativeOnceTs = Date.now();
      return origVideoEnterFullscreen.apply(this, args);
    };
  }

  if (typeof origVideoEnterFullScreen === 'function') {
    HTMLVideoElement.prototype.webkitEnterFullScreen = function webkitEnterFullScreen(...args) {
      if (shouldIntercept(this)) {
        enterWindowedFullscreen(this);
        return;
      }
      allowNativeOnceTs = Date.now();
      return origVideoEnterFullScreen.apply(this, args);
    };
  }

  function patchedExitFullscreen(origFn, doc, args) {
    if (windowedEl) {
      return exitWindowedFullscreen();
    }
    if (typeof origFn === 'function') {
      return origFn.apply(doc, args);
    }
    return Promise.resolve();
  }

  Document.prototype.exitFullscreen = function exitFullscreen(...args) {
    return patchedExitFullscreen(origExitFullscreen, this, args);
  };

  if (typeof origWebkitExitFullscreen === 'function') {
    Document.prototype.webkitExitFullscreen = function webkitExitFullscreen(...args) {
      return patchedExitFullscreen(origWebkitExitFullscreen, this, args);
    };
  }

  if (typeof origWebkitCancelFullScreen === 'function') {
    Document.prototype.webkitCancelFullScreen = function webkitCancelFullScreen(...args) {
      return patchedExitFullscreen(origWebkitCancelFullScreen, this, args);
    };
  }

  if (typeof origVideoExitFullscreen === 'function') {
    HTMLVideoElement.prototype.webkitExitFullscreen = function webkitExitFullscreen(...args) {
      if (windowedEl === this) {
        exitWindowedFullscreen();
        return;
      }
      return origVideoExitFullscreen.apply(this, args);
    };
  }

  if (typeof origVideoExitFullScreen === 'function') {
    HTMLVideoElement.prototype.webkitExitFullScreen = function webkitExitFullScreen(...args) {
      if (windowedEl === this) {
        exitWindowedFullscreen();
        return;
      }
      return origVideoExitFullScreen.apply(this, args);
    };
  }

  function defineDocGetter(prop, origDesc, getter) {
    if (!origDesc) return;
    try {
      Object.defineProperty(Document.prototype, prop, {
        configurable: true,
        enumerable: origDesc.enumerable,
        get() {
          return getter.call(this);
        },
      });
    } catch (_) {}
  }

  defineDocGetter('fullscreenElement', docFsElDesc, function () {
    if (this === document && windowedEl) {
      return retargetForRoot(windowedEl, document);
    }
    return docFsElDesc && docFsElDesc.get ? docFsElDesc.get.call(this) : null;
  });

  defineDocGetter('webkitFullscreenElement', docWebkitFsElDesc, function () {
    if (this === document && windowedEl) {
      return retargetForRoot(windowedEl, document);
    }
    return docWebkitFsElDesc && docWebkitFsElDesc.get ? docWebkitFsElDesc.get.call(this) : null;
  });

  defineDocGetter('webkitCurrentFullScreenElement', docWebkitCurFsElDesc, function () {
    if (this === document && windowedEl) {
      return retargetForRoot(windowedEl, document);
    }
    return docWebkitCurFsElDesc && docWebkitCurFsElDesc.get
      ? docWebkitCurFsElDesc.get.call(this)
      : null;
  });

  defineDocGetter('fullscreen', docFsDesc, function () {
    if (this === document && windowedEl) return true;
    return docFsDesc && docFsDesc.get ? docFsDesc.get.call(this) : false;
  });

  defineDocGetter('webkitIsFullScreen', docWebkitIsFsDesc, function () {
    if (this === document && windowedEl) return true;
    return docWebkitIsFsDesc && docWebkitIsFsDesc.get ? docWebkitIsFsDesc.get.call(this) : false;
  });

  defineDocGetter('fullscreenEnabled', docFsEnabledDesc, function () {
    if (config.enabled && !config.siteDisabled) return true;
    return docFsEnabledDesc && docFsEnabledDesc.get ? docFsEnabledDesc.get.call(this) : true;
  });

  defineDocGetter('webkitFullscreenEnabled', docWebkitFsEnabledDesc, function () {
    if (config.enabled && !config.siteDisabled) return true;
    return docWebkitFsEnabledDesc && docWebkitFsEnabledDesc.get
      ? docWebkitFsEnabledDesc.get.call(this)
      : true;
  });

  if (shadowFsElDesc && typeof ShadowRoot !== 'undefined') {
    try {
      Object.defineProperty(ShadowRoot.prototype, 'fullscreenElement', {
        configurable: true,
        enumerable: shadowFsElDesc.enumerable,
        get() {
          if (windowedEl) {
            const retargeted = retargetForRoot(windowedEl, this);
            if (retargeted) return retargeted;
          }
          return shadowFsElDesc.get ? shadowFsElDesc.get.call(this) : null;
        },
      });
    } catch (_) {}
  }

  if (videoDisplayingFsDesc) {
    try {
      Object.defineProperty(HTMLVideoElement.prototype, 'webkitDisplayingFullscreen', {
        configurable: true,
        enumerable: videoDisplayingFsDesc.enumerable,
        get() {
          if (windowedEl === this) return true;
          return videoDisplayingFsDesc.get ? videoDisplayingFsDesc.get.call(this) : false;
        },
      });
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // 6. Native <video controls> Fullscreen Fallback Interception
  // ---------------------------------------------------------------------------
  // Clicking the browser's built-in <video controls> fullscreen icon bypasses
  // JS Element.prototype.requestFullscreen and enters fullscreen directly in C++.
  // Catch it here, immediately exit native fullscreen, and toggle windowed fullscreen.
  function handleNativeFullscreenChange(event) {
    if (isDispatchingSynthetic) return;

    const realFsEl = getNativeFullscreenElement(document);

    if (!realFsEl && suppressNextNativeExit) {
      event.stopImmediatePropagation();
      // Only clear once on standard fullscreenchange (or via timer) so paired webkitfullscreenchange is also suppressed
      if (event.type === 'fullscreenchange') {
        clearTimeout(suppressNativeExitTimer);
        suppressNativeExitTimer = setTimeout(() => {
          suppressNextNativeExit = false;
        }, 50);
      }
      return;
    }

    if (!realFsEl) return;

    // Deduplicate paired fullscreenchange + webkitfullscreenchange for the same native enter
    if (Date.now() - handlingNativeFsTs < 80) {
      event.stopImmediatePropagation();
      return;
    }

    if (Date.now() - allowNativeOnceTs < 2000) return;
    if (!shouldIntercept(realFsEl)) return;

    handlingNativeFsTs = Date.now();
    event.stopImmediatePropagation();

    suppressNextNativeExit = true;
    clearTimeout(suppressNativeExitTimer);
    suppressNativeExitTimer = setTimeout(() => {
      suppressNextNativeExit = false;
    }, 600);

    const exitNative = () => {
      try {
        if (typeof origExitFullscreen === 'function') {
          const p = origExitFullscreen.call(document);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } else if (typeof origWebkitExitFullscreen === 'function') {
          origWebkitExitFullscreen.call(document);
        }
      } catch (_) {}
    };

    if (windowedEl === realFsEl) {
      // User clicked native fullscreen button a second time while already in windowed fullscreen -> EXIT
      exitNative();
      exitWindowedFullscreen();
    } else {
      exitNative();
      enterWindowedFullscreen(realFsEl);
    }
  }

  document.addEventListener('fullscreenchange', handleNativeFullscreenChange, true);
  document.addEventListener('webkitfullscreenchange', handleNativeFullscreenChange, true);

  // ---------------------------------------------------------------------------
  // 7. Keyboard (Escape & Shift tracking) & Pointer Listeners
  // ---------------------------------------------------------------------------
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Shift') shiftHeld = true;

      if (e.key === 'Escape' && windowedEl) {
        e.preventDefault();
        e.stopImmediatePropagation();
        exitWindowedFullscreen();
      }
    },
    true
  );

  window.addEventListener(
    'keyup',
    (e) => {
      if (e.key === 'Shift') shiftHeld = false;
    },
    true
  );

  window.addEventListener(
    'blur',
    () => {
      shiftHeld = false;
    },
    true
  );

  const trackShiftPointer = (e) => {
    if (e.shiftKey) {
      lastShiftPointerTs = Date.now();
    }
  };
  window.addEventListener('pointerdown', trackShiftPointer, true);
  window.addEventListener('mousedown', trackShiftPointer, true);
  window.addEventListener('click', trackShiftPointer, true);

  // ---------------------------------------------------------------------------
  // 8. Cross-Frame Coordination (for embedded video iframes)
  // ---------------------------------------------------------------------------
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.__wf !== true) return;

    if (data.type === 'WF_CHILD_ENTER') {
      const iframeEl = findIframeForSource(event.source, document);
      if (iframeEl) {
        enterWindowedFullscreen(iframeEl, { asChildIframeHost: true });
      }
    } else if (data.type === 'WF_CHILD_EXIT') {
      if (isChildIframeHost && windowedEl) {
        exitWindowedFullscreen({ fromChild: true });
      }
    } else if (data.type === 'WF_PARENT_EXIT') {
      if (windowedEl) {
        exitWindowedFullscreen({ fromParent: true });
      }
    }
  });

  // If an iframe unloads while fullscreen, make sure parent frames clean up
  window.addEventListener('pagehide', () => {
    if (windowedEl && window !== window.top && window.parent) {
      try {
        window.parent.postMessage({ __wf: true, type: 'WF_CHILD_EXIT' }, '*');
      } catch (_) {}
    }
  });

  // ---------------------------------------------------------------------------
  // 9. Bridge Communication with Isolated Content Script
  // ---------------------------------------------------------------------------
  window.addEventListener('__wf_to_main__', (event) => {
    if (!event || typeof event.detail !== 'string') return;
    let msg;
    try {
      msg = JSON.parse(event.detail);
    } catch (_) {
      return;
    }

    if (msg.type === 'CONFIG' && msg.config) {
      config.enabled = Boolean(msg.config.enabled);
      config.siteDisabled = Boolean(msg.config.siteDisabled);
      config.videosOnly = msg.config.videosOnly !== false;

      // If user just disabled the extension while a video is in windowed fullscreen, exit cleanly
      if ((!config.enabled || config.siteDisabled) && windowedEl) {
        exitWindowedFullscreen();
      }
    } else if (msg.type === 'EXIT') {
      if (windowedEl) {
        exitWindowedFullscreen();
      }
    } else if (msg.type === 'QUERY_STATE') {
      if (window === window.top) {
        postToIsolated({ type: 'STATE', active: Boolean(windowedEl) });
      }
    }
  });

  postToIsolated({ type: 'READY' });
})();
