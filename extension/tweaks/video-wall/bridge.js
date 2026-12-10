// Video Wall — hidden frame injected by drop-catcher.js. It runs with the
// extension's origin, so it can receive the dropped File objects from the page
// (postMessage) and hand them to the Video Wall tab (an extension page in the
// same process) without copying the video data.
'use strict';

const PLAYER_READY_TIMEOUT_MS = 10000;

function findPlayer(tabId) {
  const views = chrome.extension.getViews({ type: 'tab', tabId });
  const view = views.find((v) => v.videoWall && v.videoWall.ready);
  return view ? view.videoWall : null;
}

async function waitForPlayer(tabId) {
  const started = Date.now();
  for (;;) {
    const player = findPlayer(tabId);
    if (player) return player;
    if (Date.now() - started > PLAYER_READY_TIMEOUT_MS) {
      throw new Error('the Video Wall tab did not respond');
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

window.addEventListener('message', async (event) => {
  if (event.source !== window.parent) return;
  const msg = event.data;
  if (!msg || msg.type !== 'VIDEO_WALL_ADD' || !Array.isArray(msg.files)) return;

  const reply = (data) => window.parent.postMessage({ type: 'VIDEO_WALL_DONE', requestId: msg.requestId, ...data }, '*');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'VIDEO_WALL_OPEN' });
    if (!res || typeof res.tabId !== 'number') throw new Error((res && res.error) || 'could not open the Video Wall tab');
    const player = await waitForPlayer(res.tabId);
    player.addFiles(msg.files);
    reply({ ok: true });
  } catch (err) {
    reply({ ok: false, error: err && err.message ? err.message : String(err) });
  }
});

window.parent.postMessage({ type: 'VIDEO_WALL_BRIDGE_READY' }, '*');
