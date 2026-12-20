#!/usr/bin/python3 -I
"""youtubeQS updater: Chrome native messaging host com.youtubeqs.updater.

One request in, one reply out (4-byte little-endian length + UTF-8 JSON).
Commands: {"cmd": "check"} and {"cmd": "update"}; every other field is ignored.
The repository, the asset name pattern and the download hosts are fixed here.
The install root and the allowed caller origin come from config.json next to
this file (written by install.sh), never from the environment or argv.
Contract: docs/delix/contracts/native-host.md.
"""
import datetime
import fcntl
import hashlib
import json
import os
import re
import shutil
import signal
import stat
import struct
import sys
import tempfile
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib
from pathlib import Path

REPO = "tahircengiz/youtubeQS"
API_URL = "https://api.github.com/repos/tahircengiz/youtubeQS/releases/latest"
DOWNLOAD_PREFIX = "https://github.com/tahircengiz/youtubeQS/releases/download/"
ALLOWED_HOSTS = ("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com")
MAX_API_BYTES = 1024 * 1024
MAX_ZIP_BYTES = 10 * 1024 * 1024
MAX_UNPACKED_BYTES = 50 * 1024 * 1024
MAX_ENTRIES = 2000
MAX_REDIRECTS = 5
MAX_MESSAGE_BYTES = 64 * 1024
TIMEOUT_S = 15
EXT_NAME = "youtubeQS"
CONFIG_PATH = Path(__file__).resolve().parent / "config.json"
# The log sits next to the host, inside the install root, so a test install
# (--root in a scratch dir) leaves nothing elsewhere on the machine.
LOG_PATH = Path(__file__).resolve().parent / "updater.log"
LOG_MAX_BYTES = 1024 * 1024

TAG_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")
VERSION_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")
DIGEST_RE = re.compile(r"^sha256:([0-9a-f]{64})$")
ORIGIN_RE = re.compile(r"^chrome-extension://[a-p]{32}/$")
REDIRECT_CODES = (301, 302, 303, 307, 308)

# Manifest fields whose values may only shrink across an automatic update (K55).
SET_FIELDS = ("permissions", "optional_permissions", "host_permissions", "optional_host_permissions")
# K55, deny by default: a top-level manifest field outside this list (and outside SET_FIELDS / content_scripts)
# must stay deep-equal, or the update is refused as permission_change.
FREE_FIELDS = frozenset(("manifest_version", "name", "short_name", "version", "version_name", "description",
                         "icons", "action", "background", "options_page", "options_ui", "default_locale",
                         "minimum_chrome_version", "author", "homepage_url"))


class HostError(Exception):
    def __init__(self, code, detail=""):
        super().__init__(detail or code)
        self.code = code
        self.detail = detail or code


# --------------------------------------------------------------------------- log

def log(event):
    """Append one line (time, command, versions, error code). Never bodies or URLs."""
    try:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        if LOG_PATH.exists() and LOG_PATH.stat().st_size > LOG_MAX_BYTES:
            os.replace(str(LOG_PATH), str(LOG_PATH) + ".1")
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        with open(str(LOG_PATH), "a", encoding="utf-8") as f:
            f.write("%s %s\n" % (stamp, event))
    except OSError:
        pass


# ---------------------------------------------------------------------- protocol

def read_message(stdin):
    head = stdin.read(4)
    if len(head) != 4:
        raise HostError("bad_request", "short length prefix")
    (n,) = struct.unpack("<I", head)
    if n == 0 or n > MAX_MESSAGE_BYTES:
        raise HostError("bad_request", "bad message length")
    body = stdin.read(n)
    if len(body) != n:
        raise HostError("bad_request", "truncated message")
    try:
        msg = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise HostError("bad_request", "invalid json")
    if not isinstance(msg, dict):
        raise HostError("bad_request", "message is not an object")
    return msg


def write_message(stdout, obj):
    data = json.dumps(obj).encode("utf-8")
    try:
        stdout.write(struct.pack("<I", len(data)) + data)
        stdout.flush()
    except (BrokenPipeError, OSError, ValueError):
        log("reply not delivered (stdout closed)")


# ----------------------------------------------------------------------- network

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


def _open(url, accept="application/octet-stream"):
    """The only network call: one HTTPS request, TLS verified, no redirect following."""
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "youtubeQS-updater"})
    try:
        return _OPENER.open(req, timeout=TIMEOUT_S)
    except urllib.error.HTTPError as e:
        return e


def _status(resp):
    return getattr(resp, "status", None) or getattr(resp, "code", None)


def _host_allowed(url):
    p = urllib.parse.urlsplit(url)
    return p.scheme == "https" and p.hostname in ALLOWED_HOSTS and p.port in (None, 443)


def _read_limited(resp, limit, code):
    chunks, total = [], 0
    while True:
        chunk = resp.read(64 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > limit:
            raise HostError(code, "response over limit")
        chunks.append(chunk)
    return b"".join(chunks)


def _get(url, accept, limit, over_code, follow):
    """GET url; follow redirects only to ALLOWED_HOSTS over https (checked before connecting)."""
    for _ in range(MAX_REDIRECTS + 1):
        try:
            resp = _open(url, accept)
        except HostError:
            raise
        except Exception as e:  # URLError, timeout, ssl errors, OSError
            raise HostError("network", type(e).__name__)
        try:
            status = _status(resp)
            if status in REDIRECT_CODES and follow:
                location = resp.headers.get("Location") if resp.headers else None
                if not location:
                    raise HostError("network", "redirect without location")
                nxt = urllib.parse.urljoin(url, location)
                if not _host_allowed(nxt):
                    raise HostError("bad_redirect", "redirect to a host outside the allowlist")
                url = nxt
                continue
            if status != 200:
                raise HostError("network", "HTTP %s" % status)
            try:
                return _read_limited(resp, limit, over_code)
            except HostError:
                raise
            except Exception as e:
                raise HostError("network", type(e).__name__)
        finally:
            close = getattr(resp, "close", None)
            if close:
                close()
    raise HostError("bad_redirect", "too many redirects")


# ---------------------------------------------------------------------- versions

def parse_version(v):
    m = VERSION_RE.match(v) if isinstance(v, str) else None
    if not m:
        return None
    return tuple(int(x) for x in m.groups())


def fetch_release():
    """Read releases/latest and validate it. Returns dict(tag, version, url, size, sha256)."""
    raw = _get(API_URL, "application/vnd.github+json", MAX_API_BYTES, "network", follow=False)
    try:
        rec = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise HostError("bad_release", "release record is not json")
    if not isinstance(rec, dict):
        raise HostError("bad_release", "release record is not an object")
    tag = rec.get("tag_name")
    if not isinstance(tag, str) or not TAG_RE.match(tag):
        raise HostError("bad_release", "unexpected tag")
    name = "%s-%s.zip" % (EXT_NAME, tag)
    assets = rec.get("assets") if isinstance(rec.get("assets"), list) else []
    asset = next((a for a in assets if isinstance(a, dict) and a.get("name") == name), None)
    if asset is None:
        raise HostError("bad_release", "release asset missing")
    digest = asset.get("digest")
    m = DIGEST_RE.match(digest) if isinstance(digest, str) else None
    if not m:
        raise HostError("bad_release", "asset digest missing")
    url = asset.get("browser_download_url")
    if url != DOWNLOAD_PREFIX + tag + "/" + name:
        raise HostError("bad_release", "unexpected download url")
    size = asset.get("size")
    if not isinstance(size, int) or size < 0:
        raise HostError("bad_release", "bad asset size")
    if size > MAX_ZIP_BYTES:
        raise HostError("too_large", "asset over size limit")
    return {"tag": tag, "version": tag[1:], "url": url, "sha256": m.group(1)}


def download_release(rel, dest_dir):
    """Download and digest-check the release zip into dest_dir. Returns the zip path."""
    data = _get(rel["url"], "application/octet-stream", MAX_ZIP_BYTES, "too_large", follow=True)
    if hashlib.sha256(data).hexdigest() != rel["sha256"]:
        raise HostError("digest_mismatch", "sha256 differs from release digest")
    fd, path = tempfile.mkstemp(prefix="release-", suffix=".zip", dir=str(dest_dir))
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    return Path(path)


def fetch_latest_zip(dest):
    """Fetch and verify the latest release zip into dest (used by install.sh). Returns (tag, path)."""
    rel = fetch_release()
    return rel["tag"], download_release(rel, Path(dest))


# --------------------------------------------------------------------------- zip

def _entry_type(info):
    return (info.external_attr >> 16) & 0o170000


def check_zip(path):
    """Validate every entry before writing anything. Returns [(info, name, is_dir)]."""
    try:
        zf = zipfile.ZipFile(str(path))
    except (zipfile.BadZipFile, OSError, ValueError):
        raise HostError("bad_zip", "not a zip file")
    with zf:
        infos = zf.infolist()
    if len(infos) > MAX_ENTRIES:
        raise HostError("bad_zip", "too many entries")
    seen = set()
    entries = []
    has_manifest = False
    for info in infos:
        name = unicodedata.normalize("NFC", info.filename)
        is_dir = name.endswith("/")
        bare = name[:-1] if is_dir else name
        if not bare or bare.startswith("/") or "\\" in bare:
            raise HostError("bad_zip", "bad entry path")
        if any(ord(c) < 32 or ord(c) == 127 for c in bare):
            raise HostError("bad_zip", "control character in entry path")
        parts = bare.split("/")
        if any(p in ("", ".", "..") for p in parts):
            raise HostError("bad_zip", "bad entry path component")
        ftype = _entry_type(info)
        if ftype not in (0, stat.S_IFREG, stat.S_IFDIR):
            raise HostError("bad_zip", "special file entry")
        if ftype == stat.S_IFDIR:
            is_dir = True
        key = bare.casefold()
        if key in seen:
            raise HostError("bad_zip", "duplicate entry")
        seen.add(key)
        if bare == "manifest.json" and not is_dir:
            has_manifest = True
        entries.append((info, bare, is_dir))
    if not has_manifest:
        raise HostError("bad_zip", "manifest.json missing at root")
    return entries


def _inside(base_real, p):
    real = os.path.realpath(p)
    return real == base_real or real.startswith(base_real + os.sep)


def _mkdirs(base_real, target):
    target = Path(target)
    rel_parts = target.relative_to(base_real).parts if str(target) != base_real else ()
    cur = Path(base_real)
    for part in rel_parts:
        cur = cur / part
        if cur.is_symlink():
            raise HostError("bad_zip", "symlink in staging path")
        if not cur.exists():
            os.mkdir(str(cur), 0o755)
            os.chmod(str(cur), 0o755)
        if not _inside(base_real, str(cur)):
            raise HostError("bad_zip", "path escapes staging")


def extract_zip(path, staging):
    """Write entries one by one into staging (fresh dir). Files 0644, dirs 0755."""
    entries = check_zip(path)
    staging = Path(staging)
    if staging.exists() or staging.is_symlink():
        _rmtree(staging)
    os.mkdir(str(staging), 0o755)
    os.chmod(str(staging), 0o755)
    base_real = os.path.realpath(str(staging))
    total = 0
    with zipfile.ZipFile(str(path)) as zf:
        for info, name, is_dir in entries:
            dest = os.path.join(base_real, *name.split("/"))
            if is_dir:
                _mkdirs(base_real, dest)
                continue
            _mkdirs(base_real, os.path.dirname(dest))
            if not _inside(base_real, os.path.dirname(dest)):
                raise HostError("bad_zip", "path escapes staging")
            flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
            try:
                fd = os.open(dest, flags, 0o644)
            except FileExistsError:
                raise HostError("bad_zip", "duplicate entry")
            with os.fdopen(fd, "wb") as out:
                try:
                    with zf.open(info) as src:
                        while True:
                            chunk = src.read(64 * 1024)
                            if not chunk:
                                break
                            total += len(chunk)
                            if total > MAX_UNPACKED_BYTES:
                                raise HostError("too_large", "unpacked size over limit")
                            out.write(chunk)
                except (zipfile.BadZipFile, EOFError, zlib.error) as e:
                    raise HostError("bad_zip", type(e).__name__)
            os.chmod(dest, 0o644)
    return staging


def read_manifest(d):
    try:
        with open(os.path.join(str(d), "manifest.json"), encoding="utf-8") as f:
            m = json.load(f)
    except (OSError, ValueError):
        return None
    return m if isinstance(m, dict) else None


def _non_string(value):
    # The prefix keeps it from matching a real string item with the same JSON text.
    return "<non-string> " + json.dumps(value, sort_keys=True)


def _string_set(value):
    """Items as a set of strings; a non-string item, or a non-list value, enters tagged so that it
    counts as an addition (K55: deny by default)."""
    if value is None:
        return set()
    if not isinstance(value, list):
        return {_non_string(value)}
    return set(x if isinstance(x, str) else _non_string(x) for x in value)


def _matches(m):
    out = set()
    scripts = m.get("content_scripts")
    if isinstance(scripts, list):
        for cs in scripts:
            if isinstance(cs, dict):
                out |= _string_set(cs.get("matches"))
    return out


def _script_entries(m):
    """content_scripts entries without js/css, as canonical JSON strings (string lists sorted)."""
    out = set()
    scripts = m.get("content_scripts")
    if isinstance(scripts, list):
        for cs in scripts:
            if not isinstance(cs, dict):
                out.add(json.dumps(cs, sort_keys=True))
                continue
            entry = {}
            for k, v in cs.items():
                if k in ("js", "css"):
                    continue
                if isinstance(v, list) and all(isinstance(x, str) for x in v):
                    v = sorted(v)
                entry[k] = v
            out.add(json.dumps(entry, sort_keys=True))
    return out


def permission_diff(old, new):
    """List the ways new widens access compared to old (empty list = allowed)."""
    diff = []
    for field in SET_FIELDS:
        for added in sorted(_string_set(new.get(field)) - _string_set(old.get(field))):
            diff.append("%s: +%s" % (field, added))
    for added in sorted(_matches(new) - _matches(old)):
        diff.append("content_scripts.matches: +%s" % added)
    old_entries = _script_entries(old)
    for entry in sorted(_script_entries(new) - old_entries):
        diff.append("content_scripts: +%s" % entry)
    skip = FREE_FIELDS | set(SET_FIELDS) | {"content_scripts"}
    for field in sorted((set(old) | set(new)) - skip):
        if old.get(field) != new.get(field):
            diff.append("%s: changed" % field)
    return diff


# ----------------------------------------------------------------- install root

def _rmtree(p):
    p = Path(p)
    if p.is_symlink() or p.is_file():
        p.unlink()
    elif p.exists():
        shutil.rmtree(str(p))


def _fsync_dir(d):
    try:
        fd = os.open(str(d), os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def recover(root):
    """current/ missing and previous/ present: put previous back (call only under the lock)."""
    ext = Path(root) / "extension"
    current, previous = ext / "current", ext / "previous"
    if not current.exists() and previous.is_dir():
        os.rename(str(previous), str(current))
        _fsync_dir(ext)
        log("recovered previous/ to current/")


def swap(root):
    """staging/ becomes current/, the old current/ becomes previous/."""
    ext = Path(root) / "extension"
    current, previous, staging = ext / "current", ext / "previous", ext / "staging"
    if previous.exists() or previous.is_symlink():
        _rmtree(previous)
    if current.exists():
        os.rename(str(current), str(previous))
    os.rename(str(staging), str(current))
    _fsync_dir(ext)


def extension_id(path):
    """Chrome's id for an unpacked extension at path (absolute, no trailing slash)."""
    digest = hashlib.sha256(str(path).encode("utf-8")).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in digest)


def load_config():
    try:
        with open(str(CONFIG_PATH), encoding="utf-8") as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        raise HostError("not_installed", "config.json missing or invalid")
    root = cfg.get("install_root") if isinstance(cfg, dict) else None
    origin = cfg.get("allowed_origin") if isinstance(cfg, dict) else None
    if not isinstance(root, str) or not os.path.isabs(root) or not isinstance(origin, str) \
            or not ORIGIN_RE.match(origin):
        raise HostError("not_installed", "config.json incomplete")
    return Path(root), origin


def installed_version(root):
    m = read_manifest(Path(root) / "extension" / "current")
    v = m.get("version") if m else None
    if parse_version(v) is None:
        raise HostError("not_installed", "current manifest missing")
    return v


class Lock:
    def __init__(self, root):
        self.path = Path(root) / "updater" / ".lock"
        self.fd = None

    def __enter__(self):
        try:
            self.fd = os.open(str(self.path), os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
            fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self._close()
            raise HostError("busy", "another update is running")
        except OSError as e:
            self._close()
            raise HostError("io", type(e).__name__)
        return self

    def _close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None

    def __exit__(self, *exc):
        if self.fd is not None:
            try:
                fcntl.flock(self.fd, fcntl.LOCK_UN)
            finally:
                self._close()
        return False


# ---------------------------------------------------------------------- commands

def cmd_check(root):
    installed = installed_version(root)
    rel = fetch_release()
    newer = parse_version(rel["version"]) > parse_version(installed)
    log("check installed=%s latest=%s" % (installed, rel["version"]))
    return {"ok": True, "installed": installed, "latest": rel["version"], "newer": newer}


def cmd_update(root):
    installed = installed_version(root)
    rel = fetch_release()
    if parse_version(rel["version"]) <= parse_version(installed):
        raise HostError("not_newer", "latest is not newer than installed")
    ext = Path(root) / "extension"
    staging = ext / "staging"
    zip_path = None
    try:
        zip_path = download_release(rel, Path(root) / "updater")
        extract_zip(zip_path, staging)
        m = read_manifest(staging)
        if not m or m.get("version") != rel["version"] or m.get("name") != EXT_NAME:
            raise HostError("version_mismatch", "zip manifest does not match the tag")
        old = read_manifest(ext / "current") or {}
        if permission_diff(old, m):
            raise HostError("permission_change", "new version widens permissions")
        swap(root)
    except BaseException:
        if staging.exists() or staging.is_symlink():
            try:
                _rmtree(staging)
            except OSError:
                pass
        raise
    finally:
        if zip_path is not None:
            try:
                zip_path.unlink()
            except OSError:
                pass
    log("update from=%s to=%s" % (installed, rel["version"]))
    return {"ok": True, "from": installed, "to": rel["version"]}


COMMANDS = {"check": cmd_check, "update": cmd_update}


def handle(argv, stdin, ctx):
    msg = read_message(stdin)
    root, origin = load_config()
    caller = argv[1] if len(argv) > 1 else ""
    if caller != origin:
        raise HostError("forbidden_origin", "caller origin not allowed")
    cmd = msg.get("cmd")
    if cmd not in COMMANDS:
        raise HostError("bad_request", "unknown cmd")
    ctx["cmd"] = cmd
    with Lock(root):
        recover(root)
        return COMMANDS[cmd](root)


def main(argv, stdin, stdout):
    ctx = {}  # only a known command name lands here, so the log never carries caller input
    try:
        reply = handle(argv, stdin, ctx)
    except HostError as e:
        log("error %s cmd=%s" % (e.code, ctx.get("cmd", "-")))
        reply = {"ok": False, "error": e.code, "detail": e.detail}
    except OSError as e:
        log("error io cmd=%s %s" % (ctx.get("cmd", "-"), type(e).__name__))
        reply = {"ok": False, "error": "io", "detail": type(e).__name__}
    except Exception as e:  # a bug must still answer; message text may hold paths, so only the type
        log("error internal cmd=%s %s" % (ctx.get("cmd", "-"), type(e).__name__))
        reply = {"ok": False, "error": "internal", "detail": type(e).__name__}
    write_message(stdout, reply)
    return 0 if reply.get("ok") else 1


if __name__ == "__main__":
    # Chrome may close the port (and signal us) mid-update; finish the swap regardless.
    for _sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(_sig, signal.SIG_IGN)
    sys.exit(main(sys.argv, sys.stdin.buffer, sys.stdout.buffer))
