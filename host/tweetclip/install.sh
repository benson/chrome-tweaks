#!/bin/sh
# Registers the TweetClip native host with Chrome on macOS.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="${1:-$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts}"
if ! /usr/bin/python3 --version >/dev/null 2>&1; then
  echo "Python 3 is missing. Run: xcode-select --install" >&2
  exit 1
fi
chmod +x "$HERE/tweetclip.sh"
mkdir -p "$DIR"
cat > "$DIR/com.bensonperry.tweetclip.json" <<EOF
{
  "name": "com.bensonperry.tweetclip",
  "description": "tweetclip native host",
  "path": "$HERE/tweetclip.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://lamoahdhghmkgfeobjpgoblaoedpahjh/"]
}
EOF
echo "TweetClip native host registered: $DIR/com.bensonperry.tweetclip.json"
