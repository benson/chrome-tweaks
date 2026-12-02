# chrome-tweaks

A single modular Chrome extension bundling everyday browser quality-of-life tweaks. Each tweak can be toggled on or off independently from the toolbar popup.

## Included Tweaks

### 1. Windowed Fullscreen
Makes clicking fullscreen on videos expand inside your **Chrome window** instead of taking over your entire monitor.
- Works on YouTube, Twitch, Vimeo, Reddit (including Shadow DOM players), HTML5 `<video controls>`, and embedded cross-origin iframes.
- Per-site enable/disable toggle and **Videos & players** vs **All fullscreen** scope control.
- Hold **`Shift`** while clicking fullscreen whenever you want real monitor fullscreen.
- Press **`Esc`** (or the player's exit button) to exit.

### 2. TweetClip (X / Twitter)
Right-click any X / Twitter video → **Copy video to clipboard** → paste the `.mp4` directly into Signal Desktop, Discord, Slack, etc.
- Prevents X's custom video menu and right-click play/pause toggle from getting in the way.
- Uses a tiny local Python native messaging host (Windows, stdlib only) that downloads via `api.fxtwitter.com` into `%TEMP%\tweetclip` and copies the file to your clipboard.

---

## Installation

### 1. Load the Extension in Chrome
1. Clone or download this repo:
   ```bash
   git clone https://github.com/benson/chrome-tweaks.git
   ```
2. Open Chrome and navigate to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `extension/` folder.
5. Refresh any open video or X/Twitter tabs.

*(Windowed Fullscreen works immediately with no extra setup!)*

### 2. Optional: Enable TweetClip Native Host (Windows)
Only needed if you use the **TweetClip** right-click video copy feature (requires Python 3):
1. Open `host\tweetclip\` in File Explorer.
2. Double-click `install.bat`. It automatically writes your local path into `com.bensonperry.tweetclip.json` and registers the native messaging host in `HKCU`.
   > **Note:** Run `install.bat` from File Explorer or a regular terminal (not from an MSIX-sandboxed app shell, whose registry writes can be virtualized where Chrome can't see them).

---

## Project Layout

```text
chrome-tweaks/
├── extension/
│   ├── manifest.json
│   ├── background.js
│   ├── icons/
│   ├── popup/
│   └── tweaks/
│       ├── windowed-fullscreen/
│       │   ├── main-world.js
│       │   └── isolated-bridge.js
│       └── tweetclip/
│           └── content.js
└── host/
    └── tweetclip/
        ├── install.bat
        ├── tweetclip.bat
        ├── tweetclip.py
        └── com.bensonperry.tweetclip.json
```

Adding another tweak is as simple as dropping a new folder under `extension/tweaks/`, wiring its toggle in `extension/popup/`, and adding its entry to `extension/manifest.json`.
