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
FROM_SET=0
ROOT="$HOME/Library/Application Support/youtubeQS"
PROFILE=""
PROFILE_SET=0
UNINSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --from) [ $# -ge 2 ] || usage; FROM="$2"; FROM_SET=1; shift 2 ;;
    --root) [ $# -ge 2 ] || usage; ROOT="$2"; shift 2 ;;
    --profile) [ $# -ge 2 ] || usage; PROFILE="$2"; PROFILE_SET=1; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done

# An empty --root would turn "$ROOT/updater" into "/updater"; an empty --profile would
# silently fall back to the daily Chrome profile (K58); an empty --from would silently
# fetch the latest release instead.
if [ -z "$ROOT" ]; then echo "--root must not be empty" >&2; usage; fi
if [ "$FROM_SET" -eq 1 ] && [ -z "$FROM" ]; then echo "--from must not be empty" >&2; usage; fi
if [ "$PROFILE_SET" -eq 1 ] && [ -z "$PROFILE" ]; then echo "--profile must not be empty" >&2; usage; fi

if [ -n "$PROFILE" ]; then
  NMH_DIR="$PROFILE/NativeMessagingHosts"
else
  NMH_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
fi
NMH_FILE="$NMH_DIR/$HOST_NAME.json"

if [ "$UNINSTALL" -eq 1 ]; then
  # Delete only a directory this installer wrote (its config.json names this root, or a
  # first install failed early and left only the lock file), and only under the update
  # lock, so a popup update cannot be cut off halfway.
  if [ -d "$ROOT/updater" ]; then
    python3 -I -c '
import json, os, shutil, sys
sys.path.insert(0, sys.argv[1])
import host

root, nmh = sys.argv[2], sys.argv[3]
upd = os.path.join(root, "updater")
if os.path.islink(upd):
    print("refusing: %s is a symlink" % upd, file=sys.stderr)
    sys.exit(1)
try:
    with open(os.path.join(upd, "config.json"), encoding="utf-8") as f:
        ours = json.load(f).get("install_root") == os.path.realpath(root)
except (OSError, ValueError, AttributeError):
    ours = False
if not ours and not set(os.listdir(upd)) <= {".lock"}:
    print("refusing: %s does not look like a youtubeQS updater directory" % upd, file=sys.stderr)
    sys.exit(1)
try:
    with host.Lock(root):
        if os.path.lexists(nmh):
            os.unlink(nmh)
        shutil.rmtree(upd)
except host.HostError as e:
    print("uninstall failed: %s (%s)" % (e.code, e.detail), file=sys.stderr)
    sys.exit(1)
' "$SCRIPT_DIR" "$ROOT" "$NMH_FILE"
  else
    rm -f "$NMH_FILE"
  fi
  echo "Removed $NMH_FILE and $ROOT/updater (extension files and data kept)."
  exit 0
fi

# Refuse paths that group or others can write (K56): by mode bits, by an owner other than
# the current user (who could change mode or ACL back later) or, on macOS, by an ACL entry
# that allows a write-type right to anyone but the current user. The ACL lines are read
# whole by awk (no early-exit pipe) and the user is compared as a plain string.
ACL_WRITE_RIGHTS="write append add_file add_subdirectory delete delete_child writeattr writeextattr writesecurity chown"
writable_by_others() {
  [ -e "$1" ] || return 1
  [ -n "$(find "$1" -maxdepth 0 \( -perm -020 -o -perm -002 \) -print)" ] && return 0
  [ -n "$(find "$1" -maxdepth 0 ! -user "$(id -u)" -print)" ] && return 0
  if [ "$(uname)" = "Darwin" ]; then
    [ -n "$(ls -lde "$1" | awk -v me="user:$(id -un)" -v rights="$ACL_WRITE_RIGHTS" '
      BEGIN { n = split(rights, r, " "); for (i = 1; i <= n; i++) w[r[i]] = 1 }
      NR > 1 {
        # "N: principal [inherited] allow|deny rights": the rights are always the last field
        if (NF < 4 || $(NF - 1) != "allow" || $2 == me) next
        k = split($NF, got, ",")
        for (j = 1; j <= k; j++) if (got[j] in w) { print; break }
      }')" ] && return 0
  fi
  return 1
}
# Chrome reads the host manifest from here; a symlink would send our write elsewhere.
if [ -L "$NMH_FILE" ]; then
  echo "refusing: $NMH_FILE is a symlink" >&2
  exit 1
fi
CHECK_PATHS=("$ROOT" "$ROOT/updater" "$ROOT/updater/host.py" "$ROOT/updater/config.json" "$NMH_DIR" "$NMH_FILE")
for p in "${CHECK_PATHS[@]}"; do
  if writable_by_others "$p"; then
    echo "refusing: $p is writable by group or others, or not owned by you" >&2
    exit 1
  fi
done

if [ -n "$FROM" ] && [ ! -e "$FROM" ]; then
  echo "--from not found: $FROM" >&2
  exit 1
fi

mkdir -p "$ROOT/extension" "$ROOT/updater"
chmod 700 "$ROOT" "$ROOT/updater"
ROOT="$(cd -P "$ROOT" && pwd -P)"

# Under the host's update lock (so a popup update cannot run at the same time): recover a
# half-done swap, stage the new version, show a permission increase and ask (K55), swap.
# A --from directory is packed into a temporary zip first, so it goes through the same
# extract_zip checks as a release (no symlinks or special files, size limits, 0644/0755).
# stdin stays free for the [y/N] answer, so the Python code goes in via -c.
python3 -I -c '
import os, stat, sys, zipfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import host

root, src = Path(sys.argv[2]), sys.argv[3]
ext = root / "extension"
staging = ext / "staging"
tmp_zip = root / "updater" / "from-dir.zip"


def pack_dir(src_dir, out):
    with zipfile.ZipFile(str(out), "w", zipfile.ZIP_DEFLATED) as zf:
        for dirpath, dirnames, filenames in os.walk(src_dir, followlinks=False):
            for name in sorted(dirnames) + sorted(filenames):
                full = os.path.join(dirpath, name)
                rel = os.path.relpath(full, src_dir)
                mode = os.lstat(full).st_mode
                if stat.S_ISDIR(mode):
                    zf.writestr(rel + "/", b"")
                elif stat.S_ISREG(mode):
                    zf.write(full, rel)
                else:
                    raise host.HostError("bad_zip", "not a regular file or directory: %s" % rel)


try:
    with host.Lock(root):
        host.recover(root)
        fetched = None
        try:
            tag = None
            if src and os.path.isdir(src):
                pack_dir(src, tmp_zip)
                zip_path = tmp_zip
            elif src:
                zip_path = Path(src)
            else:
                tag, zip_path = host.fetch_latest_zip(root / "updater")
                fetched = zip_path
                print("Fetched and verified %s" % tag)
            host.extract_zip(zip_path, staging)
            new = host.read_manifest(staging)
            if not new or new.get("name") != host.EXT_NAME or host.parse_version(new.get("version")) is None:
                raise host.HostError("version_mismatch", "staged manifest.json is not a youtubeQS manifest")
            if tag is not None and new.get("version") != tag[1:]:
                raise host.HostError("version_mismatch", "zip manifest %s does not match tag %s" % (new.get("version"), tag))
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
        finally:
            for leftover in (tmp_zip, fetched):
                if leftover is not None and leftover.exists():
                    leftover.unlink()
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

# A new directory gets 0755 whatever the umask, or the check below would refuse it.
if [ ! -d "$NMH_DIR" ]; then
  mkdir -p "$NMH_DIR"
  chmod 755 "$NMH_DIR"
fi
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

for p in "${CHECK_PATHS[@]}"; do
  if writable_by_others "$p"; then
    rm -f "$NMH_FILE"
    echo "refusing: $p is writable by group or others, or not owned by you (host manifest removed)" >&2
    exit 1
  fi
done

echo "Extension ID: $EXT_ID"
echo "Load unpacked: $CURRENT"
echo "Host manifest: $NMH_FILE"
