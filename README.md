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
- Uses a tiny local Python native messaging host (Windows and macOS, stdlib only) that downloads via `api.fxtwitter.com` into a `tweetclip` folder in your temp directory and copies the file to your clipboard.

### 3. Right-Click Menu
Right-click an image or video and you get just four options: **Copy**, **Save**, **Open in new tab**, and **Copy link**. Right-clicking anything else (text, links, text boxes) still shows Chrome's menu, and **Shift + right-click** always does.
- Finds images under invisible overlays (Instagram-style), and saves/copies X images at original size.
- **Copy video** uses the TweetClip native helper (set it up below): it downloads the video and puts the *file* on your clipboard, so you can paste it into Discord, Signal, Slack, File Explorer or Finder.
- Videos work when there's a real file: plain `.mp4`/`.webm` videos, local files, and X/Twitter (via fxtwitter). Streaming sites (YouTube, Instagram, Reddit, Twitch…) split video into pieces, so those items are grayed out there.

### 4. Video Wall
Drag a video file into Chrome and it plays in a **Video Wall** tab. Drop more and they're tiled into that same tab, sized so each one is as large as possible.
- Drop on almost any page. Pages that take file drops themselves (upload areas, Gmail, Slack, etc.) keep them.
- Drop several at once, or drop straight onto the Video Wall tab, or use **Choose videos…**.
- Every tile plays with sound. Click 🔊 on a tile to mute just that one. Scroll the mouse wheel over a tile to change that tile's volume (up is louder, down is quieter, 5% per notch). If Chrome blocks autoplay with sound, the sound starts on your first click or key press in the tab.
- Works in incognito (if "Allow in Incognito" is on). Incognito windows get their own Video Wall, separate from your regular windows.
- Hover a tile for its name and ✕ to remove it. **Space** plays/pauses everything. Videos loop.
- **Drops on the New Tab page or the tab strip:** Chrome opens those itself as a `file:///` tab. To have them go to the wall, turn on **Allow access to file URLs** in the extension's details on `chrome://extensions`. Those videos also survive a reload of the wall. Videos dropped onto pages don't (Chrome doesn't give pages the file's location).
- Plays whatever Chrome can play: MP4 (H.264), WebM, MOV (H.264), and most MKV. AVI and some codecs (e.g. HEVC without hardware support) show a "can't play" message instead.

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

### 2. Optional: Enable TweetClip Native Host
Only needed for copying videos to the clipboard (**TweetClip** and the Right-Click Menu's **Copy video**). Requires Python 3.

**Windows**
1. Open `host\tweetclip\` in File Explorer.
2. Double-click `install.bat`. It automatically writes your local path into `com.bensonperry.tweetclip.json` and registers the native messaging host in `HKCU`.
   > **Note:** Run `install.bat` from File Explorer or a regular terminal (not from an MSIX-sandboxed app shell, whose registry writes can be virtualized where Chrome can't see them).

**macOS**

```bash
./host/tweetclip/install.sh
```
If you move the repo folder, run it again.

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
│       ├── media-menu/
│       │   └── content.js        (right-click menu on images & videos)
│       ├── tweetclip/
│       │   └── content.js
│       └── video-wall/
│           ├── drop-catcher.js   (content script: catches drops, file:// handoff)
│           ├── bridge.html/.js   (hidden frame that passes dropped files to the wall)
│           └── player.html/.js/.css
└── host/
    └── tweetclip/
        ├── install.bat / install.sh
        ├── tweetclip.bat / tweetclip.sh
        ├── tweetclip.py
        └── com.bensonperry.tweetclip.json
```

Adding another tweak is as simple as dropping a new folder under `extension/tweaks/`, wiring its toggle in `extension/popup/`, and adding its entry to `extension/manifest.json`.
