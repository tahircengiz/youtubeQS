#!/usr/bin/env bash
# youtubeQS updater installer (macOS, user level, no sudo).
#
#   install.sh [--from <dir|zip>] [--root <dir>] [--profile <chrome-user-data-dir>]
#   install.sh --uninstall [--root <dir>] [--profile <chrome-user-data-dir>]
#
# Installs the extension into <root>/extension/current (the directory Chrome loads
# with "Load unpacked"), the native host into <root>/updater/ and the host manifest
# into Chrome's NativeMessagingHosts directory (<profile>/NativeMessagingHosts when
# --profile is given). Without --from it fetches and verifies the latest GitHub
# release with the same checks as the host's update command.
# Contract: docs/delix/contracts/native-host.md (K43, K55, K56, K58).
set -euo pipefail

HOST_NAME="com.youtubeqs.updater"
SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

usage() {
  sed -n '4,5p' "$0" | sed 's/^# //' >&2
  exit 2
}

FROM=""
ROOT="$HOME/Library/Application Support/youtubeQS"
PROFILE=""
UNINSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --from) [ $# -ge 2 ] || usage; FROM="$2"; shift 2 ;;
    --root) [ $# -ge 2 ] || usage; ROOT="$2"; shift 2 ;;
    --profile) [ $# -ge 2 ] || usage; PROFILE="$2"; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done

if [ -n "$PROFILE" ]; then
  NMH_DIR="$PROFILE/NativeMessagingHosts"
else
  NMH_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
fi
NMH_FILE="$NMH_DIR/$HOST_NAME.json"

if [ "$UNINSTALL" -eq 1 ]; then
  rm -f "$NMH_FILE"
  rm -rf "$ROOT/updater"
  echo "Removed $NMH_FILE and $ROOT/updater (extension files and data kept)."
  exit 0
fi

# Refuse paths that group or others can write (K56).
writable_by_others() {
  [ -e "$1" ] && [ -n "$(find "$1" -maxdepth 0 \( -perm -020 -o -perm -002 \) -print)" ]
}
for p in "$ROOT" "$ROOT/updater" "$ROOT/updater/host.py" "$NMH_FILE"; do
  if writable_by_others "$p"; then
    echo "refusing: $p is writable by group or others" >&2
    exit 1
  fi
done

if [ -n "$FROM" ] && [ ! -e "$FROM" ]; then
  echo "--from not found: $FROM" >&2
  exit 1
fi

mkdir -p "$ROOT/extension" "$ROOT/updater"
chmod 700 "$ROOT"
ROOT="$(cd -P "$ROOT" && pwd -P)"

# Stage the new version, show a permission increase and ask (K55), then swap.
# stdin stays free for the [y/N] answer, so the Python code goes in via -c.
python3 -I -c '
import json, os, shutil, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import host

root, src = Path(sys.argv[2]), sys.argv[3]
ext = root / "extension"
staging = ext / "staging"
try:
    if src and os.path.isdir(src):
        host._rmtree(staging)
        shutil.copytree(src, str(staging), symlinks=False)
    else:
        zip_path = Path(src) if src else None
        if zip_path is None:
            tag, zip_path = host.fetch_latest_zip(root / "updater")
            print("Fetched and verified %s" % tag)
        host.extract_zip(zip_path, staging)
        if not src:
            zip_path.unlink()
    new = host.read_manifest(staging)
    if not new or new.get("name") != host.EXT_NAME or host.parse_version(new.get("version")) is None:
        raise host.HostError("version_mismatch", "staged manifest.json is not a youtubeQS manifest")
    old = host.read_manifest(ext / "current")
    if old:
        diff = host.permission_diff(old, new)
        if diff:
            print("The new version widens access:")
            for line in diff:
                print("  " + line)
            sys.stdout.write("Install anyway? [y/N] ")
            sys.stdout.flush()
            if sys.stdin.readline().strip().lower() != "y":
                host._rmtree(staging)
                print("Not installed.")
                sys.exit(1)
    host.swap(root)
    print("Installed version %s" % new["version"])
except host.HostError as e:
    host._rmtree(staging)
    print("install failed: %s (%s)" % (e.code, e.detail), file=sys.stderr)
    sys.exit(1)
' "$SCRIPT_DIR" "$ROOT" "$FROM"

CURRENT="$(cd -P "$ROOT/extension/current" && pwd -P)"
EXT_ID="$(python3 -I -c 'import sys; sys.path.insert(0, sys.argv[1]); import host; print(host.extension_id(sys.argv[2]))' "$SCRIPT_DIR" "$CURRENT")"
ORIGIN="chrome-extension://$EXT_ID/"

install -m 0755 "$SCRIPT_DIR/host.py" "$ROOT/updater/host.py"
python3 -I -c '
import json, sys
root, origin, out = sys.argv[1], sys.argv[2], sys.argv[3]
with open(out, "w", encoding="utf-8") as f:
    json.dump({"install_root": root, "allowed_origin": origin}, f, indent=2)
    f.write("\n")
' "$ROOT" "$ORIGIN" "$ROOT/updater/config.json"
chmod 644 "$ROOT/updater/config.json"

mkdir -p "$NMH_DIR"
python3 -I -c '
import json, sys
template, host_path, origin, out = sys.argv[1:5]
text = open(template, encoding="utf-8").read()
text = text.replace("@HOST_PATH@", json.dumps(host_path)[1:-1]).replace("@ORIGIN@", json.dumps(origin)[1:-1])
json.loads(text)
with open(out, "w", encoding="utf-8") as f:
    f.write(text)
' "$SCRIPT_DIR/$HOST_NAME.json.in" "$ROOT/updater/host.py" "$ORIGIN" "$NMH_FILE"
chmod 644 "$NMH_FILE"

for p in "$ROOT" "$ROOT/updater" "$ROOT/updater/host.py" "$NMH_FILE"; do
  if writable_by_others "$p"; then
    echo "refusing: $p is writable by group or others" >&2
    exit 1
  fi
done

echo "Extension ID: $EXT_ID"
echo "Load unpacked: $CURRENT"
echo "Host manifest: $NMH_FILE"
