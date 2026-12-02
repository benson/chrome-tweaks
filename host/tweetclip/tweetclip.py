import json, os, re, shutil, struct, subprocess, sys, tempfile, time, urllib.request

UA = {'User-Agent': 'Mozilla/5.0'}
OUT = os.path.join(tempfile.gettempdir(), 'tweetclip')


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


def run(url):
    os.makedirs(OUT, exist_ok=True)
    clean_old()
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
    subprocess.run(
        ['powershell.exe', '-NoProfile', '-Command', f"Set-Clipboard -LiteralPath '{path}'"],
        creationflags=subprocess.CREATE_NO_WINDOW,
        check=True,
    )
    return {'ok': True, 'file': path}


if __name__ == '__main__':
    try:
        send_msg(run(read_msg()['url']))
    except Exception as e:
        send_msg({'ok': False, 'error': str(e)})
