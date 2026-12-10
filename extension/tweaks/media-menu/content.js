// Right-Click Menu — replaces Chrome's context menu on images and videos with
// four actions: copy, save, open in new tab, copy link. Everywhere else
// (text, links, inputs) Chrome's own menu is left alone, and Shift + right-click
// always gives Chrome's menu.
(() => {
  'use strict';

  if (window.top !== window) return;

  const IS_X = /(^|\.)(x|twitter)\.com$/i.test(location.hostname);

  let enabled = true;
  try {
    chrome.storage.sync.get({ mediaMenu: { enabled: true } }, (items) => {
      if (chrome.runtime.lastError) return;
      enabled = !(items.mediaMenu && items.mediaMenu.enabled === false);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes.mediaMenu) {
        const next = changes.mediaMenu.newValue;
        enabled = !(next && next.enabled === false);
        if (!enabled) closeMenu();
      }
    });
  } catch (_) {
    // Extension context invalidated
  }

  // -------------------------------------------------------------------------
  // Finding the image or video under the cursor
  // -------------------------------------------------------------------------
  function isEditable(el) {
    return Boolean(
      el &&
        (el.isContentEditable ||
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement)
    );
  }

  function hasOwnText(el) {
    if (!(el instanceof Element)) return false;
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) return true;
    }
    return false;
  }

  // elementsFromPoint, not event.target: sites like Instagram cover images
  // with transparent layers.
  function findMedia(event) {
    const target = event.target;
    if (isEditable(target)) return null;
    for (const el of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (el === document.body || el === document.documentElement) break;
      const isImg = el instanceof HTMLImageElement && (el.currentSrc || el.src);
      const isVideo = el instanceof HTMLVideoElement;
      if (!isImg && !isVideo) continue;
      // Text sitting on top of a picture (a caption over a banner) keeps Chrome's menu
      if (target !== el && !(target instanceof Node && target.contains(el)) && hasOwnText(target)) return null;
      return el;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // What can be done with it
  // -------------------------------------------------------------------------
  function schemeOf(url) {
    try {
      return new URL(url).protocol.replace(':', '');
    } catch (_) {
      return '';
    }
  }

  function fileNameFrom(url, fallbackBase, fallbackExt) {
    let name = '';
    let ext = '';
    try {
      const u = new URL(url);
      name = decodeURIComponent(u.pathname.split('/').pop() || '');
      ext = u.searchParams.get('format') || '';
    } catch (_) {
      // data:/blob: or junk
    }
    name = name.replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '').slice(0, 120);
    if (!name) name = fallbackBase;
    if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += '.' + (ext || fallbackExt);
    return name;
  }

  // X serves small renditions in the timeline; ask for the original.
  function upgradeTwitterImage(url) {
    try {
      const u = new URL(url);
      if (u.hostname === 'pbs.twimg.com' && u.pathname.startsWith('/media/')) {
        u.searchParams.set('name', 'orig');
        return u.href;
      }
    } catch (_) {}
    return url;
  }

  function tweetUrlFor(el) {
    const article = el.closest('article');
    const link =
      article && [...article.querySelectorAll('a[href*="/status/"]')].find((a) => a.querySelector('time'));
    if (link) return link.href;
    return location.pathname.includes('/status/') ? location.href : null;
  }

  function videoIndexInArticle(el) {
    const article = el.closest('article');
    if (!article) return 0;
    return Math.max(0, [...article.querySelectorAll('video')].indexOf(el));
  }

  function describe(el) {
    if (el instanceof HTMLImageElement) {
      const url = upgradeTwitterImage(el.currentSrc || el.src);
      const scheme = schemeOf(url);
      return {
        kind: 'image',
        url,
        scheme,
        name: fileNameFrom(url, 'image', 'png'),
        canLink: scheme === 'http' || scheme === 'https' || scheme === 'file',
      };
    }
    const src = el.currentSrc || el.src || '';
    const scheme = schemeOf(src);
    if (src && scheme !== 'blob' && scheme !== 'data') {
      return { kind: 'video', url: src, scheme, name: fileNameFrom(src, 'video', 'mp4'), canLink: true };
    }
    if (IS_X) {
      const tweetUrl = tweetUrlFor(el);
      if (tweetUrl) {
        return { kind: 'video', url: null, scheme: '', tweetUrl, index: videoIndexInArticle(el), pending: true, canLink: true };
      }
    }
    return {
      kind: 'video',
      url: null,
      unavailable: "This site streams its video in pieces, so there's no single file to copy, save or open.",
    };
  }

  // -------------------------------------------------------------------------
  // Talking to the background
  // -------------------------------------------------------------------------
  function bg(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(res || { ok: false, error: 'no response' });
        });
      } catch (err) {
        resolve({ ok: false, error: 'extension was reloaded; refresh this page' });
      }
    });
  }

  async function getImageBlob(info) {
    if (info.scheme === 'blob' || info.scheme === 'data') {
      return (await fetch(info.url)).blob();
    }
    // Cross-origin: the background can fetch it without CORS limits
    const res = await bg({ type: 'MEDIA_FETCH', url: info.url });
    if (!res.ok) throw new Error(res.error || 'could not load the image');
    return (await fetch(res.dataUrl)).blob();
  }

  async function toPng(blob) {
    if (blob.type === 'image/png') return blob;
    let source;
    try {
      source = await createImageBitmap(blob);
    } catch (_) {
      // SVG and a few others only decode through <img>
      const url = URL.createObjectURL(blob);
      try {
        source = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error("couldn't decode the image"));
          img.src = url;
        });
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(source, 0, 0, w, h);
    return canvas.convertToBlob({ type: 'image/png' });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
    }
    return legacyCopy(text);
  }

  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.documentElement.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy was blocked'));
  }

  function downloadInPage(info) {
    const a = document.createElement('a');
    a.href = info.url;
    a.download = info.name;
    document.documentElement.appendChild(a);
    a.click();
    a.remove();
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------
  async function doCopy(info) {
    if (info.kind === 'image') {
      const png = getImageBlob(info).then(toPng);
      try {
        // ClipboardItem takes the promise right away, inside the click's user gesture
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        return toast('Image copied');
      } catch (err) {
        if (info.scheme !== 'http' && info.scheme !== 'https') throw err;
        // Page blocks clipboard access: let the native helper do it
        toast('Copying image…', { sticky: true });
        const res = await bg({ type: 'MEDIA_COPY_NATIVE', kind: 'image', url: info.url, name: info.name });
        if (!res.ok) throw new Error(res.error);
        return toast('Image copied');
      }
    }
    toast('Copying video…', { sticky: true });
    const res = await bg({
      type: 'MEDIA_COPY_NATIVE',
      kind: 'video',
      url: info.url,
      tweetUrl: info.tweetUrl,
      index: info.index,
      name: info.name,
    });
    if (!res.ok) throw new Error(res.error);
    toast('Video copied — ready to paste');
  }

  async function doSave(info) {
    if (info.scheme === 'blob' || info.scheme === 'data') {
      downloadInPage(info);
      return toast('Saving…');
    }
    const res = await bg({ type: 'MEDIA_SAVE', url: info.url, tweetUrl: info.tweetUrl, index: info.index, name: info.name });
    if (!res.ok) throw new Error(res.error);
    toast('Saving to Downloads');
  }

  async function doOpen(info) {
    const res = await bg({ type: 'MEDIA_OPEN', url: info.url, tweetUrl: info.tweetUrl, index: info.index });
    if (!res.ok) throw new Error(res.error);
  }

  async function doCopyLink(info) {
    await copyText(info.url);
    toast('Link copied');
  }

  // -------------------------------------------------------------------------
  // Menu UI
  // -------------------------------------------------------------------------
  const STYLE = `
    :host { all: initial; }
    .menu {
      position: fixed; z-index: 2147483647; min-width: 210px; max-width: 280px;
      padding: 5px; border-radius: 10px;
      background: #1b1f27; border: 1px solid #2a303d; color: #f1f5f9;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
      font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      user-select: none; -webkit-user-select: none;
    }
    .item {
      display: block; width: 100%; padding: 7px 10px; border: 0; border-radius: 6px;
      background: none; color: inherit; font: inherit; text-align: left; cursor: default;
    }
    .item:not(:disabled):hover, .item:not(:disabled):focus-visible { background: #2563eb; outline: none; }
    .item:disabled { opacity: 0.4; }
    .note { padding: 6px 10px 4px; font-size: 11.5px; color: #94a3b8; }
    .toast {
      position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
      z-index: 2147483647; padding: 9px 15px; border-radius: 10px;
      background: #1b1f27; border: 1px solid #2a303d; color: #f1f5f9;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.4);
      font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .toast.error { border-color: #ef4444; }
  `;

  let host = null;
  let root = null;

  function ensureHost() {
    if (host && host.isConnected) return;
    host = document.createElement('chrome-tweaks-media-menu');
    root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.appendChild(style);
    (document.body || document.documentElement).appendChild(host);
  }

  let menuEl = null;

  function closeMenu() {
    if (menuEl) {
      menuEl.remove();
      menuEl = null;
    }
  }

  function openMenu(info, x, y) {
    closeMenu();
    ensureHost();
    const noun = info.kind === 'image' ? 'image' : 'video';
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.setAttribute('role', 'menu');

    const items = [
      { id: 'copy', label: `Copy ${noun}`, run: doCopy },
      { id: 'save', label: `Save ${noun}`, run: doSave },
      { id: 'open', label: `Open ${noun} in new tab`, run: doOpen },
      { id: 'link', label: `Copy link to ${noun}`, run: doCopyLink },
    ];

    const buttons = {};
    for (const item of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'item';
      b.setAttribute('role', 'menuitem');
      b.dataset.action = item.id;
      b.textContent = item.label;
      b.addEventListener('click', (event) => {
        if (!event.isTrusted) return;
        closeMenu();
        item.run(info).catch((err) => toast(`Couldn't ${item.label.toLowerCase()}: ${err && err.message ? err.message : err}`, { error: true }));
      });
      buttons[item.id] = b;
      menu.appendChild(b);
    }

    const note = document.createElement('div');
    note.className = 'note';

    function refresh() {
      const none = Boolean(info.unavailable);
      buttons.copy.disabled = none;
      buttons.save.disabled = none || info.scheme === 'file';
      buttons.open.disabled = none || (!info.pending && !info.canLink);
      buttons.link.disabled = none || info.pending || !info.canLink;
      buttons.save.title = info.scheme === 'file' ? 'Already a file on your computer' : '';
      note.textContent = info.unavailable || (info.pending ? 'Finding the video file…' : '');
      note.hidden = !note.textContent;
    }
    refresh();
    menu.appendChild(note);

    root.appendChild(menu);
    menuEl = menu;

    // Keep it on screen
    const r = menu.getBoundingClientRect();
    const left = x + r.width > window.innerWidth - 4 ? Math.max(4, x - r.width) : x;
    const top = y + r.height > window.innerHeight - 4 ? Math.max(4, y - r.height) : y;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    const first = menu.querySelector('.item:not(:disabled)');
    if (first) first.focus({ preventScroll: true });

    // X videos: look up the real MP4 now, so "Copy link" can write it during the click
    if (info.pending) {
      bg({ type: 'MEDIA_RESOLVE_X', tweetUrl: info.tweetUrl, index: info.index }).then((res) => {
        info.pending = false;
        if (res.ok) {
          info.url = res.url;
          info.scheme = 'https';
          info.name = fileNameFrom(res.url, 'video', 'mp4');
        } else {
          info.unavailable = "Couldn't find this video's file (" + (res.error || 'unknown error') + ').';
        }
        if (menuEl === menu) refresh();
      });
    }
  }

  let toastEl = null;
  let toastTimer = 0;

  function toast(text, { error = false, sticky = false } = {}) {
    ensureHost();
    clearTimeout(toastTimer);
    if (!toastEl || !toastEl.isConnected) {
      toastEl = document.createElement('div');
      root.appendChild(toastEl);
    }
    toastEl.className = 'toast' + (error ? ' error' : '');
    toastEl.textContent = text;
    if (!sticky) {
      toastTimer = setTimeout(() => {
        if (toastEl) toastEl.remove();
        toastEl = null;
      }, error ? 5000 : 2200);
    }
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------
  window.addEventListener(
    'contextmenu',
    (event) => {
      closeMenu();
      if (!enabled || event.shiftKey) return;
      const el = findMedia(event);
      if (!el) return;
      event.preventDefault();
      event.stopImmediatePropagation(); // keep site menus (X's video menu) out of the way
      openMenu(describe(el), event.clientX, event.clientY);
    },
    true
  );

  // Some players (X) toggle play/pause on a right-button press; hide those
  // presses from the page when our menu will be the one showing.
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick']) {
    window.addEventListener(
      type,
      (event) => {
        if (!enabled || event.button !== 2 || event.shiftKey) return;
        const el = findMedia(event);
        if (el instanceof HTMLVideoElement) event.stopImmediatePropagation();
      },
      true
    );
  }

  // Close on outside click, Esc, scroll, resize, tab switch
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (menuEl && !event.composedPath().includes(menuEl)) closeMenu();
    },
    true
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (!menuEl) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeMenu();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const list = [...menuEl.querySelectorAll('.item:not(:disabled)')];
        const i = list.indexOf(root.activeElement);
        const next = list[(i + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length];
        if (next) next.focus();
      }
    },
    true
  );
  window.addEventListener('scroll', closeMenu, true);
  window.addEventListener('resize', closeMenu);
  window.addEventListener('blur', closeMenu);
})();
