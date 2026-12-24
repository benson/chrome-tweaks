import json, os, re, shutil, struct, subprocess, sys, tempfile, time, urllib.request

UA = {'User-Agent': 'Mozilla/5.0'}
OUT = os.path.join(tempfile.gettempdir(), 'tweetclip')
MAC = sys.platform == 'darwin'
MAC_COPY = '''
ObjC.import('AppKit');
function run(argv) {
  const item = %s;
  if (item.isNil()) throw new Error('could not read the file');
  const board = $.NSPasteboard.generalPasteboard;
  board.clearContents;
  if (!board.writeObjects($([item]))) throw new Error('could not write to the clipboard');
}
'''


def read_msg():
    n = struct.unpack('<I', sys.stdin.buffer.read(4))[0]
    return json.loads(sys.stdin.buffer.read(n))


def send_msg(obj):
    data = json.dumps(obj).encode()
    sys.stdout.buffer.write(struct.pack('<I', len(data)) + data)
    sys.stdout.buffer.flush()


def clean_old():
    for f in os.listdir(OUT):
        p = os.path.join(OUT, f)
        if time.time() - os.path.getmtime(p) > 86400:
            try:
                os.remove(p)
            except OSError:
                pass


def powershell(script, sta=False):
    args = ['powershell.exe', '-NoProfile']
    if sta:
        args.append('-STA')
    subprocess.run(
        args + ['-Command', script],
        creationflags=subprocess.CREATE_NO_WINDOW,
        check=True,
    )


def ps_quote(path):
    return "'" + path.replace("'", "''") + "'"


def osascript(script, path):
    res = subprocess.run(
        ['/usr/bin/osascript', '-l', 'JavaScript', '-e', script, path],
        capture_output=True,
        text=True,
        timeout=15,
    )
    if res.returncode:
        raise RuntimeError(res.stderr.strip() or 'could not write to the clipboard')


def copy_file_to_clipboard(path):
    if MAC:
        osascript(MAC_COPY % '$.NSURL.fileURLWithPath(argv[0])', path)
        return
    powershell(f'Set-Clipboard -LiteralPath {ps_quote(path)}')


def copy_image_to_clipboard(path):
    if MAC:
        osascript(MAC_COPY % '$.NSImage.alloc.initWithContentsOfFile(argv[0])', path)
        return
    powershell(
        'Add-Type -AssemblyName System.Windows.Forms, System.Drawing; '
        f'$img = [System.Drawing.Image]::FromFile({ps_quote(path)}); '
        '[System.Windows.Forms.Clipboard]::SetImage($img); $img.Dispose()',
        sta=True,
    )


def safe_name(name, fallback):
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', '_', name or '').strip(' .')[:120]
    return name or fallback


def download(url, name):
    if not url.lower().startswith(('http://', 'https://')):
        raise ValueError('only http(s) links can be downloaded')
    path = os.path.join(OUT, safe_name(name, 'download'))
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r, open(path, 'wb') as f:
        shutil.copyfileobj(r, f)
    return path


def run(msg):
    os.makedirs(OUT, exist_ok=True)
    clean_old()
    # Right-Click Menu (chrome-tweaks media menu)
    if 'filePath' in msg:
        path = msg['filePath']
        if not os.path.isfile(path):
            return {'ok': False, 'error': 'file not found'}
        copy_file_to_clipboard(path)
        return {'ok': True, 'file': path}
    if 'videoUrl' in msg:
        path = download(msg['videoUrl'], msg.get('name') or 'video.mp4')
        copy_file_to_clipboard(path)
        return {'ok': True, 'file': path}
    if 'imageUrl' in msg:
        path = download(msg['imageUrl'], msg.get('name') or 'image')
        copy_image_to_clipboard(path)
        return {'ok': True, 'file': path}
    # TweetClip: a tweet link
    return run_tweet(msg['url'])


def run_tweet(url):
    tweet_id = re.search(r'/status/(\d+)', url).group(1)
    req = urllib.request.Request(f'https://api.fxtwitter.com/status/{tweet_id}', headers=UA)
    tweet = json.load(urllib.request.urlopen(req, timeout=20))['tweet']
    videos = (
        (tweet.get('media') or {}).get('videos')
        or ((tweet.get('quote') or {}).get('media') or {}).get('videos')
        or []
    )
    if not videos:
        return {'ok': False, 'error': 'no video in that tweet'}
    path = os.path.join(OUT, f'{tweet_id}.mp4')
    with urllib.request.urlopen(urllib.request.Request(videos[0]['url'], headers=UA), timeout=60) as r, open(path, 'wb') as f:
        shutil.copyfileobj(r, f)
    copy_file_to_clipboard(path)
    return {'ok': True, 'file': path}


if __name__ == '__main__':
    try:
        send_msg(run(read_msg()))
    except Exception as e:
        send_msg({'ok': False, 'error': str(e)})
