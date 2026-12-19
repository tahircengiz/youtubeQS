"""Tests for tools/updater/install.sh (always with --root and --profile in a temp dir)."""
import hashlib
import json
import os
import stat
import subprocess
import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main()
