(() => {
  'use strict';

  let enabled = true;
  let lastUrl = null;

  function loadEnabled() {
    try {
      chrome.storage.sync.get({ tweetclip: { enabled: true } }, (items) => {
        if (chrome.runtime.lastError) return;
        enabled = !items.tweetclip || items.tweetclip.enabled !== false;
      });
    } catch (_) {}
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' && changes.tweetclip) {
      const next = changes.tweetclip.newValue;
      enabled = !next || next.enabled !== false;
    }
  });

  loadEnabled();

  const videoMedia = (el) => {
    const media = el.closest?.('[data-testid="tweetPhoto"], [data-testid="videoPlayer"]');
    return media && media.querySelector('video') ? media : null;
  };

  window.addEventListener(
    'contextmenu',
    (e) => {
      if (!enabled) return;
      const article = e.target.closest('article');
      const link =
        article &&
        [...article.querySelectorAll('a[href*="/status/"]')].find((a) => a.querySelector('time'));
      lastUrl = link
        ? link.href
        : location.pathname.includes('/status/')
          ? location.href
          : null;
      // Twitter/X swaps in its own menu on videos; stop it so Chrome's menu (with our item) shows
      if (videoMedia(e.target)) e.stopImmediatePropagation();
    },
    true
  );

  // Twitter/X toggles play/pause on right-click; hide right-button presses from it
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick']) {
    window.addEventListener(
      type,
      (e) => {
        if (!enabled || e.button !== 2) return;
        const media = videoMedia(e.target);
        if (!media) return;
        e.stopImmediatePropagation();
        if (type !== 'pointerdown') return;
        // If a paused video starts anyway, put it back
        const video = media.querySelector('video');
        if (!video || !video.paused) return;
        const repause = () => video.pause();
        video.addEventListener('play', repause, { once: true });
        setTimeout(() => video.removeEventListener('play', repause), 1500);
      },
      true
    );
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg === 'getTweetUrl') {
      reply(enabled ? lastUrl : null);
    }
  });
})();
