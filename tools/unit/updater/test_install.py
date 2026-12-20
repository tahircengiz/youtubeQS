"""Tests for tools/updater/install.sh (always with --root and --profile in a temp dir)."""
import fcntl
import hashlib
import io
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
INSTALL = REPO / "tools" / "updater" / "install.sh"
HOST_NAME = "com.youtubeqs.updater"


def reference_id(path):
    digest = hashlib.sha256(path.encode("utf-8")).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in digest)


def manifest(version, permissions=("storage", "nativeMessaging")):
    return {
        "manifest_version": 3,
        "name": "youtubeQS",
        "version": version,
        "permissions": list(permissions),
        "host_permissions": ["https://www.youtube.com/*"],
    }


class InstallTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(os.path.realpath(self.tmp.name))
        self.root = base / "Install Root"  # contains a space, like "Application Support"
        self.profile = base / "profile"
        self.src = base / "src"
        self.src.mkdir()
        (self.src / "manifest.json").write_text(json.dumps(manifest("0.7.99")))
        (self.src / "a.js").write_text("1")
        self.nmh = self.profile / "NativeMessagingHosts" / (HOST_NAME + ".json")

    def tearDown(self):
        self.tmp.cleanup()

    def run_install(self, *args, stdin=""):
        return subprocess.run(["bash", str(INSTALL), *args], input=stdin, capture_output=True, text=True)

    def install_from(self, src, stdin=""):
        return self.run_install("--from", str(src), "--root", str(self.root), "--profile", str(self.profile),
                                stdin=stdin)

    def mode(self, p):
        return stat.S_IMODE(os.stat(p).st_mode)

    def test_reference_algorithm_matches_known_checkout(self):
        self.assertEqual(reference_id("/Users/tacengiz/Documents/projects/youtubeQS/extension"),
                         "odhgnbkgpcaklmfofffgnlnmckkgndel")

    def test_install_from_dir(self):
        r = self.install_from(self.src)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        current = self.root / "extension" / "current"
        self.assertTrue((current / "a.js").is_file())
        self.assertFalse(current.is_symlink())
        ext_id = reference_id(os.path.realpath(str(current)))
        origin = "chrome-extension://%s/" % ext_id
        self.assertIn(ext_id, r.stdout)
        self.assertIn(str(current), r.stdout)

        config = json.loads((self.root / "updater" / "config.json").read_text())
        self.assertEqual(config, {"install_root": str(self.root), "allowed_origin": origin})

        host_manifest = json.loads(self.nmh.read_text())
        self.assertEqual(host_manifest["name"], HOST_NAME)
        self.assertEqual(host_manifest["type"], "stdio")
        self.assertEqual(host_manifest["allowed_origins"], [origin])
        self.assertEqual(host_manifest["path"], str(self.root / "updater" / "host.py"))

        self.assertEqual(self.mode(self.root), 0o700)
        self.assertEqual(self.mode(self.root / "updater" / "host.py"), 0o755)
        self.assertEqual(self.mode(self.nmh), 0o644)
        self.assertTrue(os.access(self.root / "updater" / "host.py", os.X_OK))

    def test_refuses_world_writable_root(self):
        self.root.mkdir(parents=True)
        os.chmod(self.root, 0o777)
        r = self.install_from(self.src)
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse((self.root / "extension" / "current").exists())
        self.assertFalse(self.nmh.exists())

    def test_permission_increase_needs_confirmation(self):
        self.assertEqual(self.install_from(self.src).returncode, 0)
        wider = Path(self.tmp.name) / "wider"
        wider.mkdir()
        (wider / "manifest.json").write_text(json.dumps(manifest("0.8.0", ("storage", "nativeMessaging", "tabs"))))
        r = self.install_from(wider, stdin="n\n")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("tabs", r.stdout + r.stderr)
        current = json.loads((self.root / "extension" / "current" / "manifest.json").read_text())
        self.assertEqual(current["version"], "0.7.99")

        r = self.install_from(wider, stdin="y\n")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        current = json.loads((self.root / "extension" / "current" / "manifest.json").read_text())
        self.assertEqual(current["version"], "0.8.0")

    def test_uninstall_keeps_extension(self):
        self.assertEqual(self.install_from(self.src).returncode, 0)
        r = self.run_install("--uninstall", "--root", str(self.root), "--profile", str(self.profile))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse(self.nmh.exists())
        self.assertFalse((self.root / "updater").exists())
        self.assertTrue((self.root / "extension" / "current" / "a.js").is_file())

    # --- hardening (STATUS "Açık iş": install.sh P2s) ---

    def test_rejects_empty_root_and_profile(self):
        for args in (("--from", str(self.src), "--root", "", "--profile", str(self.profile)),
                     ("--from", str(self.src), "--root", str(self.root), "--profile", ""),
                     ("--uninstall", "--root", "", "--profile", str(self.profile)),
                     ("--uninstall", "--root", str(self.root), "--profile", "")):
            r = self.run_install(*args)
            self.assertEqual(r.returncode, 2, (args, r.stdout + r.stderr))
        self.assertFalse(self.root.exists())
        self.assertFalse(self.nmh.exists())

    def test_uninstall_refuses_foreign_updater_dir(self):
        foreign = self.root / "updater"
        foreign.mkdir(parents=True)
        (foreign / "notes.txt").write_text("keep me")
        r = self.run_install("--uninstall", "--root", str(self.root), "--profile", str(self.profile))
        self.assertNotEqual(r.returncode, 0)
        self.assertTrue((foreign / "notes.txt").is_file())
        # A generic config.json or host.py is not a youtubeQS fingerprint.
        (foreign / "config.json").write_text(json.dumps({"install_root": "/elsewhere"}))
        (foreign / "host.py").write_text("print('someone else')\n")
        r = self.run_install("--uninstall", "--root", str(self.root), "--profile", str(self.profile))
        self.assertNotEqual(r.returncode, 0)
        self.assertTrue((foreign / "notes.txt").is_file())

    def test_from_dir_refuses_symlink(self):
        outside = Path(self.tmp.name) / "secret.txt"
        outside.write_text("do not copy")
        os.symlink(str(outside), str(self.src / "link.txt"))
        r = self.install_from(self.src)
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse((self.root / "extension" / "current").exists())
        self.assertFalse((self.root / "extension" / "staging").exists())
        self.assertFalse(self.nmh.exists())

    def test_from_dir_forces_modes(self):
        (self.src / "sub").mkdir()
        (self.src / "sub" / "b.js").write_text("2")
        os.chmod(self.src / "a.js", 0o600)
        os.chmod(self.src / "sub" / "b.js", 0o777)
        os.chmod(self.src / "sub", 0o700)
        r = self.install_from(self.src)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        current = self.root / "extension" / "current"
        self.assertEqual(self.mode(current / "a.js"), 0o644)
        self.assertEqual(self.mode(current / "sub" / "b.js"), 0o644)
        self.assertEqual(self.mode(current / "sub"), 0o755)

    def test_busy_when_update_holds_lock(self):
        self.assertEqual(self.install_from(self.src).returncode, 0)
        newer = Path(self.tmp.name) / "newer"
        newer.mkdir()
        (newer / "manifest.json").write_text(json.dumps(manifest("0.8.0")))
        fd = os.open(str(self.root / "updater" / ".lock"), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            r = self.install_from(newer)
        finally:
            os.close(fd)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("busy", r.stderr)
        current = json.loads((self.root / "extension" / "current" / "manifest.json").read_text())
        self.assertEqual(current["version"], "0.7.99")

    def test_refuses_writable_config_and_locks_down_updater_dir(self):
        self.assertEqual(self.install_from(self.src).returncode, 0)
        self.assertEqual(self.mode(self.root / "updater"), 0o700)
        os.chmod(self.root / "updater" / "config.json", 0o666)
        r = self.install_from(self.src)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("config.json", r.stderr)

    def test_latest_path_checks_tag_against_manifest(self):
        # The installer next to a host.py whose fetch_latest_zip returns a zip whose manifest
        # version does not match the tag (no network).
        fake = Path(self.tmp.name) / "fake-updater"
        fake.mkdir()
        for name in ("install.sh", HOST_NAME + ".json.in"):
            (fake / name).write_bytes((INSTALL.parent / name).read_bytes())
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("manifest.json", json.dumps(manifest("0.9.0")))
        zip_path = Path(self.tmp.name) / "rel.zip"
        zip_path.write_bytes(buf.getvalue())
        real = (INSTALL.parent / "host.py").read_text()
        (fake / "host.py").write_text(real + "\n\ndef fetch_latest_zip(dest):\n"
                                      "    import shutil\n"
                                      "    out = Path(dest) / 'rel.zip'\n"
                                      "    shutil.copy(%r, str(out))\n"
                                      "    return 'v0.9.1', out\n" % str(zip_path))
        r = subprocess.run(["bash", str(fake / "install.sh"), "--root", str(self.root), "--profile", str(self.profile)],
                           input="", capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("version_mismatch", r.stderr)
        self.assertFalse((self.root / "extension" / "current").exists())


    # --- low-priority leftovers (STATUS "Açık iş": install.sh kalanlar) ---

    def test_uninstall_busy_when_update_holds_lock(self):
        self.assertEqual(self.install_from(self.src).returncode, 0)
        fd = os.open(str(self.root / "updater" / ".lock"), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            r = self.run_install("--uninstall", "--root", str(self.root), "--profile", str(self.profile))
        finally:
            os.close(fd)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("busy", r.stderr)
        self.assertTrue((self.root / "updater" / "host.py").is_file())
        self.assertTrue(self.nmh.is_file())

    def test_uninstall_removes_lock_only_leftover(self):
        leftover = self.root / "updater"
        leftover.mkdir(parents=True)
        (leftover / ".lock").write_text("")
        r = self.run_install("--uninstall", "--root", str(self.root), "--profile", str(self.profile))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse(leftover.exists())
        # anything else next to the lock is still someone else's directory
        leftover.mkdir()
        (leftover / ".lock").write_text("")
        (leftover / "notes.txt").write_text("keep me")
        r = self.run_install("--uninstall", "--root", str(self.root), "--profile", str(self.profile))
        self.assertNotEqual(r.returncode, 0)
        self.assertTrue((leftover / "notes.txt").is_file())

    def test_rejects_empty_from(self):
        r = self.run_install("--from", "", "--root", str(self.root), "--profile", str(self.profile))
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertFalse(self.root.exists())

    def test_refuses_writable_native_messaging_dir(self):
        nmh_dir = self.nmh.parent
        nmh_dir.mkdir(parents=True)
        os.chmod(nmh_dir, 0o777)
        r = self.install_from(self.src)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("NativeMessagingHosts", r.stderr)
        self.assertFalse(self.nmh.exists())

    def test_refuses_symlinked_host_manifest(self):
        target = Path(self.tmp.name) / "elsewhere.json"
        target.write_text("{}")
        self.nmh.parent.mkdir(parents=True)
        os.symlink(str(target), str(self.nmh))
        r = self.install_from(self.src)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("symlink", r.stderr)
        self.assertEqual(target.read_text(), "{}")

    @unittest.skipUnless(sys.platform == "darwin", "macOS ACLs")
    def test_refuses_acl_that_lets_others_write(self):
        self.root.mkdir(parents=True)
        os.chmod(self.root, 0o700)
        try:
            subprocess.run(["chmod", "+a", "everyone allow add_file", str(self.root)], check=True)
            r = self.install_from(self.src)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("writable by group or others", r.stderr)
            self.assertFalse((self.root / "extension" / "current").exists())
            # a deny entry (like ~/Library's "everyone deny delete") is fine
            subprocess.run(["chmod", "-N", str(self.root)], check=True)
            subprocess.run(["chmod", "+a", "everyone deny delete", str(self.root)], check=True)
            r = self.install_from(self.src)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            # an allow entry for the current user is not "others"
            subprocess.run(["chmod", "-N", str(self.root)], check=True)
            me = subprocess.run(["id", "-un"], capture_output=True, text=True, check=True).stdout.strip()
            subprocess.run(["chmod", "+a", "user:%s allow add_file,delete_child" % me, str(self.root)], check=True)
            r = self.install_from(self.src)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        finally:
            # tearDown removes the temp dir; a deny-delete entry would block that
            subprocess.run(["chmod", "-N", str(self.root)], check=True)

    def test_uninstall_refuses_symlinked_updater_dir(self):
        target = Path(self.tmp.name) / "target"
        target.mkdir()
        (target / ".lock").write_text("")
        self.root.mkdir(parents=True)
        os.symlink(str(target), str(self.root / "updater"))
        self.nmh.parent.mkdir(parents=True)
        self.nmh.write_text("{}")
        r = self.run_install("--uninstall", "--root", str(self.root), "--profile", str(self.profile))
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("symlink", r.stderr)
        self.assertNotIn("Traceback", r.stderr)
        self.assertTrue((target / ".lock").exists())
        self.assertTrue(self.nmh.exists())

    def test_new_native_messaging_dir_is_not_group_writable(self):
        r = subprocess.run(["bash", "-c", 'umask 002; exec bash "$@"', "x", str(INSTALL), "--from", str(self.src),
                            "--root", str(self.root), "--profile", str(self.profile)],
                           input="", capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.mode(self.nmh.parent), 0o755)
        self.assertTrue(self.nmh.exists())

if __name__ == "__main__":
    unittest.main()
