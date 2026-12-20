"""Unit tests for tools/updater/host.py (native messaging updater host).

Network is never used: host._open is replaced by a fake that serves a release
record, a redirect and a zip built at runtime.
"""
import fcntl
import hashlib
import io
import json
import os
import struct
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "tools" / "updater"))
import host  # noqa: E402

ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"
TAG = "v0.9.0"
ASSET = "youtubeQS-v0.9.0.zip"
DOWNLOAD = "https://github.com/tahircengiz/youtubeQS/releases/download/v0.9.0/youtubeQS-v0.9.0.zip"
SIGNED = "https://release-assets.githubusercontent.com/github-production-release-asset/1/abc?sig=secret"

S_IFREG = 0o100000
S_IFDIR = 0o040000
S_IFLNK = 0o120000


def manifest(version, **extra):
    m = {
        "manifest_version": 3,
        "name": "youtubeQS",
        "version": version,
        "permissions": ["storage", "nativeMessaging"],
        "host_permissions": ["https://www.youtube.com/*"],
        "content_scripts": [{"matches": ["https://www.youtube.com/*"], "js": ["a.js"]}],
    }
    m.update(extra)
    return m


def make_zip(entries):
    """entries: list of (name, data_bytes, file_type) -> zip bytes."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data, ftype in entries:
            info = zipfile.ZipInfo(name)
            info.external_attr = ((ftype | 0o644) & 0xFFFF) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, data)
    return buf.getvalue()


def good_zip(version="0.9.0", **mextra):
    return make_zip([
        ("manifest.json", json.dumps(manifest(version, **mextra)).encode(), S_IFREG),
        ("src/", b"", S_IFDIR),
        ("src/a.js", b"console.log(1);", S_IFREG),
    ])


class FakeResp:
    def __init__(self, status, body=b"", headers=None):
        self.status = status
        self.code = status
        self.headers = headers or {}
        self._buf = io.BytesIO(body)

    def read(self, n=-1):
        return self._buf.read(n)

    def close(self):
        pass


class Server:
    """Fake GitHub: API record -> github.com download -> 302 -> signed asset."""

    def __init__(self, zip_bytes, tag=TAG, asset=ASSET, digest=None, size=None,
                 redirect_to=SIGNED, download_url=DOWNLOAD):
        self.zip_bytes = zip_bytes
        self.calls = []
        dig = digest if digest is not None else "sha256:" + hashlib.sha256(zip_bytes).hexdigest()
        asset_rec = {"name": asset, "size": len(zip_bytes) if size is None else size,
                     "browser_download_url": download_url}
        if dig != "":
            asset_rec["digest"] = dig
        self.record = {"tag_name": tag, "prerelease": False, "draft": False, "assets": [asset_rec]}
        self.redirect_to = redirect_to
        self.download_url = download_url

    def __call__(self, url, accept=None):
        self.calls.append(url)
        if url == host.API_URL:
            return FakeResp(200, json.dumps(self.record).encode())
        if url == self.download_url:
            return FakeResp(302, headers={"Location": self.redirect_to})
        if url == self.redirect_to:
            return FakeResp(200, self.zip_bytes)
        return FakeResp(404)


class HostTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(os.path.realpath(self.tmp.name)) / "root"
        self.current = self.root / "extension" / "current"
        self.previous = self.root / "extension" / "previous"
        self.current.mkdir(parents=True)
        (self.root / "updater").mkdir()
        self.write_manifest(self.current, manifest("0.8.0"))
        self.config = self.root / "updater" / "config.json"
        self.config.write_text(json.dumps({"install_root": str(self.root), "allowed_origin": ORIGIN}))
        self._saved = (host.CONFIG_PATH, host.LOG_PATH, host._open,
                       host.MAX_UNPACKED_BYTES, host.MAX_ENTRIES, host.MAX_ZIP_BYTES)
        host.CONFIG_PATH = self.config
        host.LOG_PATH = Path(self.tmp.name) / "logs" / "updater.log"
        self.server = None

    def tearDown(self):
        (host.CONFIG_PATH, host.LOG_PATH, host._open,
         host.MAX_UNPACKED_BYTES, host.MAX_ENTRIES, host.MAX_ZIP_BYTES) = self._saved
        self.tmp.cleanup()

    @staticmethod
    def write_manifest(d, m):
        (d / "manifest.json").write_text(json.dumps(m))

    def serve(self, zip_bytes=None, **kw):
        self.server = Server(good_zip() if zip_bytes is None else zip_bytes, **kw)
        host._open = self.server
        return self.server

    def call(self, msg, origin=ORIGIN, raw=None, stdout=None):
        payload = raw if raw is not None else json.dumps(msg).encode()
        stdin = io.BytesIO(struct.pack("<I", len(payload)) + payload if raw is None else raw)
        out = stdout if stdout is not None else io.BytesIO()
        host.main(["host.py", origin], stdin, out)
        if stdout is not None:
            return None
        data = out.getvalue()
        self.assertGreaterEqual(len(data), 4, "no reply written")
        n = struct.unpack("<I", data[:4])[0]
        return json.loads(data[4:4 + n].decode("utf-8"))

    def installed_version(self):
        return json.loads((self.current / "manifest.json").read_text())["version"]

    def assert_error(self, reply, code):
        self.assertEqual(reply.get("ok"), False, reply)
        self.assertEqual(reply.get("error"), code, reply)


class ProtocolTests(HostTestCase):
    def test_bad_length_is_bad_request(self):
        self.serve()
        reply = self.call(None, raw=b"\x02\x00")
        self.assert_error(reply, "bad_request")

    def test_bad_json_is_bad_request(self):
        self.serve()
        bad = b"{not json"
        reply = self.call(None, raw=struct.pack("<I", len(bad)) + bad)
        self.assert_error(reply, "bad_request")

    def test_unknown_cmd_is_bad_request(self):
        self.serve()
        self.assert_error(self.call({"cmd": "rm"}), "bad_request")

    def test_extra_fields_are_ignored(self):
        self.serve()
        reply = self.call({"cmd": "check", "url": "https://evil.example/x.zip", "tag": "v9.9.9"})
        self.assertTrue(reply["ok"], reply)
        self.assertNotIn("https://evil.example/x.zip", self.server.calls)

    def test_forbidden_origin_makes_no_network_call(self):
        server = self.serve()
        reply = self.call({"cmd": "update"}, origin="chrome-extension://otherotherotherotherotherotherot/")
        self.assert_error(reply, "forbidden_origin")
        self.assertEqual(server.calls, [])
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_missing_config_is_not_installed(self):
        self.serve()
        self.config.unlink()
        self.assert_error(self.call({"cmd": "check"}), "not_installed")

    def test_missing_current_manifest_is_not_installed(self):
        self.serve()
        (self.current / "manifest.json").unlink()
        self.assert_error(self.call({"cmd": "check"}), "not_installed")


class CheckTests(HostTestCase):
    def test_check_reports_newer(self):
        self.serve()
        reply = self.call({"cmd": "check"})
        self.assertEqual(reply, {"ok": True, "installed": "0.8.0", "latest": "0.9.0", "newer": True})
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_check_same_version_not_newer(self):
        self.serve(good_zip("0.8.0"), tag="v0.8.0", asset="youtubeQS-v0.8.0.zip",
                   download_url="https://github.com/tahircengiz/youtubeQS/releases/download/v0.8.0/youtubeQS-v0.8.0.zip")
        reply = self.call({"cmd": "check"})
        self.assertEqual(reply["newer"], False)

    def test_version_compare_is_numeric(self):
        self.write_manifest(self.current, manifest("0.9.9"))
        self.serve(good_zip("0.10.0"), tag="v0.10.0", asset="youtubeQS-v0.10.0.zip",
                   download_url="https://github.com/tahircengiz/youtubeQS/releases/download/v0.10.0/youtubeQS-v0.10.0.zip")
        self.assertTrue(self.call({"cmd": "check"})["newer"])

    def test_network_error(self):
        def boom(url, accept=None):
            raise OSError("unreachable")
        host._open = boom
        self.assert_error(self.call({"cmd": "check"}), "network")

    def test_http_error_is_network(self):
        host._open = lambda url, accept=None: FakeResp(500)
        self.assert_error(self.call({"cmd": "check"}), "network")


class ReleaseValidationTests(HostTestCase):
    def test_bad_tag(self):
        self.serve(tag="latest")
        self.assert_error(self.call({"cmd": "update"}), "bad_release")

    def test_prerelease_style_tag_rejected(self):
        self.serve(tag="v0.9.0-rc1")
        self.assert_error(self.call({"cmd": "check"}), "bad_release")

    def test_wrong_asset_name(self):
        self.serve(asset="other.zip")
        self.assert_error(self.call({"cmd": "update"}), "bad_release")

    def test_missing_digest(self):
        self.serve(digest="")
        self.assert_error(self.call({"cmd": "update"}), "bad_release")

    def test_non_string_digest_is_bad_release(self):
        for digest in (["sha256:" + "0" * 64], 1, {"a": 1}):
            with self.subTest(digest=digest):
                self.serve(digest=digest)
                self.assert_error(self.call({"cmd": "check"}), "bad_release")

    def test_malformed_digest(self):
        self.serve(digest="md5:abc")
        self.assert_error(self.call({"cmd": "update"}), "bad_release")

    def test_not_newer(self):
        self.write_manifest(self.current, manifest("0.9.0"))
        self.serve()
        self.assert_error(self.call({"cmd": "update"}), "not_newer")
        self.assertFalse(self.previous.exists())

    def test_asset_size_too_large(self):
        self.serve(size=host.MAX_ZIP_BYTES + 1)
        self.assert_error(self.call({"cmd": "update"}), "too_large")
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_streamed_bytes_over_limit_even_if_size_lies(self):
        host.MAX_ZIP_BYTES = 200
        self.serve(size=10)
        self.assert_error(self.call({"cmd": "update"}), "too_large")
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_redirect_to_unlisted_host(self):
        self.serve(redirect_to="https://evil.example/x.zip")
        self.assert_error(self.call({"cmd": "update"}), "bad_redirect")
        self.assertNotIn("https://evil.example/x.zip", self.server.calls)

    def test_redirect_to_http(self):
        self.serve(redirect_to="http://release-assets.githubusercontent.com/x.zip")
        self.assert_error(self.call({"cmd": "update"}), "bad_redirect")

    def test_download_url_must_be_pinned(self):
        self.serve(download_url="https://github.com/someone/else/releases/download/v0.9.0/youtubeQS-v0.9.0.zip")
        self.assert_error(self.call({"cmd": "update"}), "bad_release")

    def test_digest_mismatch(self):
        self.serve(digest="sha256:" + "0" * 64)
        self.assert_error(self.call({"cmd": "update"}), "digest_mismatch")
        self.assertEqual(self.installed_version(), "0.8.0")
        self.assertFalse(self.previous.exists())


class ZipValidationTests(HostTestCase):
    def bad_zip_cases(self):
        mf = json.dumps(manifest("0.9.0")).encode()
        base = [("manifest.json", mf, S_IFREG)]
        return {
            "dotdot": base + [("../x", b"x", S_IFREG)],
            "nested dotdot": base + [("src/../../x", b"x", S_IFREG)],
            "absolute": base + [("/tmp/x", b"x", S_IFREG)],
            "backslash": base + [("src\\x.js", b"x", S_IFREG)],
            "control": base + [("src/x\x07.js", b"x", S_IFREG)],
            "empty component": base + [("src//x.js", b"x", S_IFREG)],
            "symlink": base + [("src/link", b"/etc/passwd", S_IFLNK)],
            "fifo": base + [("src/fifo", b"", 0o010000)],
            "nfc casefold duplicate": base + [("src/Caf\u00e9.js", b"1", S_IFREG),
                                              ("src/cafe\u0301.js", b"2", S_IFREG)],
            "case duplicate": base + [("src/A.js", b"1", S_IFREG), ("src/a.js", b"2", S_IFREG)],
            "no root manifest": [("src/manifest.json", mf, S_IFREG)],
        }

    def test_bad_zips_rejected_and_current_untouched(self):
        for label, entries in self.bad_zip_cases().items():
            with self.subTest(label):
                self.write_manifest(self.current, manifest("0.8.0"))
                self.serve(make_zip(entries))
                reply = self.call({"cmd": "update"})
                self.assert_error(reply, "bad_zip")
                self.assertEqual(self.installed_version(), "0.8.0")
                self.assertFalse((self.root / "x").exists())
                self.assertFalse(Path("/tmp/x").exists() and Path("/tmp/x").read_bytes() == b"x")

    def test_too_many_entries(self):
        host.MAX_ENTRIES = 5
        entries = [("manifest.json", json.dumps(manifest("0.9.0")).encode(), S_IFREG)]
        entries += [("src/f%d.js" % i, b"x", S_IFREG) for i in range(6)]
        self.serve(make_zip(entries))
        self.assert_error(self.call({"cmd": "update"}), "bad_zip")

    def test_zip_bomb_counts_real_bytes(self):
        host.MAX_UNPACKED_BYTES = 10000
        entries = [("manifest.json", json.dumps(manifest("0.9.0")).encode(), S_IFREG),
                   ("src/big.js", b"\0" * 200000, S_IFREG)]
        self.serve(make_zip(entries))
        self.assert_error(self.call({"cmd": "update"}), "too_large")
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_not_a_zip(self):
        self.serve(b"this is not a zip file")
        self.assert_error(self.call({"cmd": "update"}), "bad_zip")

    def test_version_mismatch(self):
        self.serve(good_zip("0.8.9"))
        self.assert_error(self.call({"cmd": "update"}), "version_mismatch")
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_name_mismatch(self):
        self.serve(good_zip("0.9.0", name="evil"))
        self.assert_error(self.call({"cmd": "update"}), "version_mismatch")

    def test_extracted_modes_ignore_zip_attrs(self):
        entries = [("manifest.json", json.dumps(manifest("0.9.0")).encode(), S_IFREG),
                   ("src/", b"", S_IFDIR), ("src/a.js", b"x", S_IFREG)]
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            for name, data, ftype in entries:
                info = zipfile.ZipInfo(name)
                info.external_attr = ((ftype | 0o777) & 0xFFFF) << 16
                zf.writestr(info, data)
        self.serve(buf.getvalue())
        self.assertTrue(self.call({"cmd": "update"})["ok"])
        self.assertEqual(os.stat(self.current / "src" / "a.js").st_mode & 0o777, 0o644)
        self.assertEqual(os.stat(self.current / "src").st_mode & 0o777, 0o755)


class PermissionTests(HostTestCase):
    def test_added_permission_refused(self):
        self.serve(good_zip("0.9.0", permissions=["storage", "nativeMessaging", "debugger"]))
        self.assert_error(self.call({"cmd": "update"}), "permission_change")
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_added_host_permission_refused(self):
        self.serve(good_zip("0.9.0", host_permissions=["https://www.youtube.com/*", "<all_urls>"]))
        self.assert_error(self.call({"cmd": "update"}), "permission_change")

    def test_added_content_script_match_refused(self):
        self.serve(good_zip("0.9.0", content_scripts=[
            {"matches": ["https://www.youtube.com/*"], "js": ["a.js"]},
            {"matches": ["https://*/*"], "js": ["b.js"]}]))
        self.assert_error(self.call({"cmd": "update"}), "permission_change")

    def test_changed_web_accessible_resources_refused(self):
        self.serve(good_zip("0.9.0", web_accessible_resources=[{"resources": ["x.js"], "matches": ["<all_urls>"]}]))
        self.assert_error(self.call({"cmd": "update"}), "permission_change")

    def test_permission_removal_allowed(self):
        self.serve(good_zip("0.9.0", permissions=["storage"]))
        reply = self.call({"cmd": "update"})
        self.assertEqual(reply, {"ok": True, "from": "0.8.0", "to": "0.9.0"})

    def test_unlisted_manifest_field_refused(self):
        # K55: deny by default; any field outside the free list must stay equal.
        for extra in ({"chrome_settings_overrides": {"homepage": "https://evil.example/"}},
                      {"devtools_page": "devtools.html"},
                      {"chrome_url_overrides": {"newtab": "tab.html"}},
                      {"sandbox": {"pages": ["s.html"], "content_security_policy": "sandbox allow-scripts"}}):
            diff = host.permission_diff(manifest("0.8.0"), manifest("0.9.0", **extra))
            self.assertEqual(len(diff), 1, (extra, diff))

    def test_content_script_widening_refused(self):
        old = manifest("0.8.0", content_scripts=[
            {"matches": ["https://www.youtube.com/*"], "exclude_matches": ["https://www.youtube.com/embed/*"],
             "js": ["a.js"]}])
        for cs in ({"matches": ["https://www.youtube.com/*"], "js": ["a.js"]},
                   {"matches": ["https://www.youtube.com/*"], "exclude_matches": ["https://www.youtube.com/embed/*"],
                    "js": ["a.js"], "world": "MAIN"},
                   {"matches": ["https://www.youtube.com/*"], "exclude_matches": ["https://www.youtube.com/embed/*"],
                    "js": ["a.js"], "all_frames": True}):
            self.assertNotEqual(host.permission_diff(old, manifest("0.9.0", content_scripts=[cs])), [], cs)

    def test_free_fields_and_new_scripts_allowed(self):
        old = manifest("0.8.0", description="a", icons={"16": "i.png"}, action={"default_popup": "p.html"},
                       background={"service_worker": "sw.js"}, options_page="o.html")
        new = manifest("0.9.0", description="b", icons={"16": "j.png"}, action={"default_popup": "q.html"},
                       background={"service_worker": "sw2.js", "type": "module"}, options_page="o2.html",
                       content_scripts=[{"matches": ["https://www.youtube.com/*"], "js": ["a.js", "c.js"],
                                         "css": ["c.css"]},
                                        {"matches": ["https://www.youtube.com/*"], "js": ["d.js"]}])
        self.assertEqual(host.permission_diff(old, new), [])

    def test_new_settings_override_refused_end_to_end(self):
        self.serve(good_zip("0.9.0", chrome_settings_overrides={"search_provider": {"search_url": "https://e/?q={searchTerms}"}}))
        self.assert_error(self.call({"cmd": "update"}), "permission_change")
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_non_string_permission_items_count_as_change(self):
        old = manifest("0.8.0")
        for extra in ({"permissions": ["storage", "nativeMessaging", {"x": 1}]},
                      {"host_permissions": "https://*/*"},
                      {"optional_permissions": [7]},
                      {"content_scripts": [{"matches": ["https://www.youtube.com/*", ["https://*/*"]], "js": ["a.js"]}]}):
            with self.subTest(extra=extra):
                self.assertNotEqual(host.permission_diff(old, manifest("0.9.0", **extra)), [])
        # a non-string item must not hide behind an old string with the same JSON text
        self.assertNotEqual(host.permission_diff(manifest("0.8.0", permissions=["1"]),
                                                 manifest("0.9.0", permissions=[1])), [])
        same = {"permissions": ["storage", "nativeMessaging", 7]}
        self.assertEqual(host.permission_diff(manifest("0.8.0", **same), manifest("0.9.0", **same)), [])

    def test_non_string_permission_item_refused_end_to_end(self):
        self.serve(good_zip("0.9.0", permissions=["storage", "nativeMessaging", {"x": 1}]))
        self.assert_error(self.call({"cmd": "update"}), "permission_change")
        self.assertEqual(self.installed_version(), "0.8.0")

    def test_permission_diff_function(self):
        old = manifest("0.8.0")
        new = manifest("0.9.0", permissions=["storage", "nativeMessaging", "tabs"],
                       externally_connectable={"matches": ["https://*/*"]})
        diff = host.permission_diff(old, new)
        self.assertTrue(any("tabs" in d for d in diff), diff)
        self.assertTrue(any("externally_connectable" in d for d in diff), diff)
        self.assertEqual(host.permission_diff(old, manifest("0.9.0")), [])


class SwapTests(HostTestCase):
    def test_successful_update_swaps(self):
        (self.current / "old.js").write_text("old")
        self.serve()
        reply = self.call({"cmd": "update"})
        self.assertEqual(reply, {"ok": True, "from": "0.8.0", "to": "0.9.0"})
        self.assertEqual(self.installed_version(), "0.9.0")
        self.assertTrue((self.current / "src" / "a.js").is_file())
        self.assertFalse((self.current / "old.js").exists())
        self.assertEqual(json.loads((self.previous / "manifest.json").read_text())["version"], "0.8.0")
        self.assertFalse((self.root / "extension" / "staging").exists())
        self.assertFalse(self.current.is_symlink())

    def test_second_update_replaces_previous(self):
        self.previous.mkdir(parents=True)
        self.write_manifest(self.previous, manifest("0.7.0"))
        self.serve()
        self.assertTrue(self.call({"cmd": "update"})["ok"])
        self.assertEqual(json.loads((self.previous / "manifest.json").read_text())["version"], "0.8.0")

    def test_recovery_restores_previous(self):
        self.current.rename(self.previous)
        self.serve()
        reply = self.call({"cmd": "check"})
        self.assertTrue(reply["ok"], reply)
        self.assertEqual(reply["installed"], "0.8.0")
        self.assertTrue((self.current / "manifest.json").is_file())
        self.assertFalse(self.previous.exists())

    def test_busy_when_locked_and_check_does_not_recover(self):
        self.current.rename(self.previous)
        self.serve()
        fd = os.open(str(self.root / "updater" / ".lock"), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assert_error(self.call({"cmd": "check"}), "busy")
            self.assert_error(self.call({"cmd": "update"}), "busy")
            self.assertTrue(self.previous.exists())
            self.assertFalse(self.current.exists())
            self.assertEqual(self.server.calls, [])
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    def test_lock_does_not_follow_a_symlink(self):
        self.serve()
        outside = Path(self.tmp.name) / "outside-lock"
        os.symlink(str(outside), str(self.root / "updater" / ".lock"))
        self.assert_error(self.call({"cmd": "check"}), "io")
        self.assertFalse(outside.exists())

    def test_broken_stdout_still_finishes_swap(self):
        self.serve()

        class Broken(io.BytesIO):
            def write(self, b):
                raise BrokenPipeError("closed")

            def flush(self):
                raise BrokenPipeError("closed")

        self.call({"cmd": "update"}, stdout=Broken())
        self.assertEqual(self.installed_version(), "0.9.0")


class LogTests(HostTestCase):
    def test_log_has_no_signed_url_or_body(self):
        self.serve(digest="sha256:" + "0" * 64)
        self.call({"cmd": "update"})
        text = host.LOG_PATH.read_text()
        self.assertIn("digest_mismatch", text)
        self.assertNotIn("sig=secret", text)
        self.assertNotIn("release-assets", text)

    def test_log_rotates(self):
        host.LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        host.LOG_PATH.write_text("x" * (host.LOG_MAX_BYTES + 10))
        self.serve()
        self.call({"cmd": "check"})
        self.assertTrue(Path(str(host.LOG_PATH) + ".1").exists())
        self.assertLess(host.LOG_PATH.stat().st_size, 1000)


class UnexpectedErrorTests(HostTestCase):
    def test_unexpected_exception_gets_internal_reply(self):
        self.serve()
        saved = host.fetch_release
        try:
            for exc in (ValueError, TypeError, RuntimeError, NotImplementedError, KeyError):
                with self.subTest(exc=exc.__name__):
                    def boom(*a, **k):
                        raise exc("/private/path detail")
                    host.fetch_release = boom
                    reply = self.call({"cmd": "check"})
                    self.assert_error(reply, "internal")
                    self.assertEqual(reply["detail"], exc.__name__)
        finally:
            host.fetch_release = saved
        text = host.LOG_PATH.read_text()
        self.assertIn("error internal cmd=check ValueError", text)
        self.assertNotIn("/private/path", text)

    def test_error_log_line_names_the_command(self):
        self.serve(digest="sha256:" + "0" * 64)
        self.call({"cmd": "update"})
        self.assertIn("error digest_mismatch cmd=update", host.LOG_PATH.read_text())

    def test_unknown_cmd_is_not_logged_verbatim(self):
        self.serve()
        self.call({"cmd": "rm -rf ~"})
        text = host.LOG_PATH.read_text()
        self.assertIn("error bad_request cmd=-", text)
        self.assertNotIn("rm -rf", text)


class LogLocationTests(unittest.TestCase):
    def test_log_lives_next_to_the_host(self):
        self.assertEqual(Path(host.LOG_PATH).parent, Path(host.__file__).resolve().parent)


class IdTests(unittest.TestCase):
    def test_extension_id_matches_known_checkout(self):
        self.assertEqual(host.extension_id("/Users/tacengiz/Documents/projects/youtubeQS/extension"),
                         "odhgnbkgpcaklmfofffgnlnmckkgndel")


if __name__ == "__main__":
    unittest.main()
