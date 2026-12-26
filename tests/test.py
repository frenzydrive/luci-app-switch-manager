"""Exercise the actual shell scripts in a temporary filesystem with fake init/uci."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

class Switch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.d = d = Path(tmp.name)
        shutil.copytree("root", d, dirs_exist_ok=True)
        for directory in ["var/run", "bin", "etc/init.d", "usr/share/passwall2"]:
            (d / directory).mkdir(exist_ok=True, parents=True)
        self.worker = d / "usr/libexec/switch-manager"
        self.inventory = d / "usr/libexec/switch-manager-inventory"
        self.hotplug = d / "etc/hotplug.d/button/05-switch-manager"
        for path in [self.worker, self.inventory, self.hotplug]:
            data = path.read_text().replace("PATH=/usr/sbin:/usr/bin:/sbin:/bin", f"PATH={d}/bin:/usr/bin:/bin")
            for prefix in ["/var/run/", "/etc/", "/usr/libexec/", "/usr/share/", "/sys/"]:
                data = data.replace(prefix, str(d) + prefix)
            path.write_text(data)
        self.log = d / "calls"
        self.log.touch()
        self.env = dict(os.environ, CALLS=str(self.log), ENABLED="1", TARGET="init:tachyon",
                        ON="start", OFF="stop", LED="0", OLD="0", PENDING="", FAIL="0")
        self.script("bin/uci", """
[ "$1" = -q ] && shift
case "$1 $2" in
'get switch_manager.main.enabled') echo "$ENABLED" ;;
'get switch_manager.main.target') echo "$TARGET" ;;
'get switch_manager.main.pressed') echo "$ON" ;;
'get switch_manager.main.released') echo "$OFF" ;;
'get switch_manager.main.led') echo "$LED" ;;
'get passwall2.@global[0].enabled') echo "$OLD" ;;
'changes passwall2') echo "$PENDING" ;;
'show network') echo "network.vpn.proto='wireguard'"; echo "network.lan.proto='static'" ;;
'show system') : ;;
*) echo "$*" >> "$CALLS" ;;
esac
""")
        self.script("bin/logger", "exit 0")
        self.script("bin/sleep", "exit 0")
        for file in ["etc/init.d/tachyon", "usr/share/passwall2/app.sh", "bin/ifup", "bin/ifdown", "etc/init.d/network"]:
            self.script(file, 'echo "${0##*/} $*" >> "$CALLS"; exit "$FAIL"')

    def script(self, file, text):
        p = self.d / file
        p.write_text("#!/bin/sh\n" + text + "\n")
        p.chmod(0o755)

    def send(self, action="pressed", button="BTN_0", **params):
        env = dict(self.env, BUTTON=button, ACTION=action, **params)
        run = subprocess.run(["sh", "-c", '. "$1"; echo alive', "test", str(self.hotplug)],
                       env=env, check=True, stdout=subprocess.PIPE, timeout=5)
        self.assertEqual(run.stdout, b"alive\n")
        last = self.d / "var/run/switch-manager/last"
        return last.read_text() if last.exists() else ""

    def test_inventory(self):
        result = subprocess.check_output([self.inventory], env=self.env, text=True)
        self.assertEqual(set(result.split()), {"pw2", "init:tachyon", "net:vpn"})

    def test_reset_unrelated(self):
        self.assertEqual(self.send(button="reset"), "")
        self.assertEqual(self.send("timeout"), "")
        self.assertEqual(self.log.read_text(), "")

    def test_monitor(self):
        self.assertIn("monitor", self.send(ENABLED="0"))
        self.assertEqual(self.log.read_text(), "")

    def test_init(self):
        self.assertIn("ok", self.send())
        self.send("released")
        self.assertEqual(self.log.read_text(), "tachyon start\ntachyon stop\n")

    def test_bad_values(self):
        for target in ["init:network", "init:../etc", "init:x;reboot", "net:lan", "init:missing"]:
            self.send(TARGET=target)
        self.send(ON="disable")
        self.send(ON="none")
        self.assertEqual(self.log.read_text(), "")

    def test_collision(self):
        for name in ["10-vpn-switch", "10-vpn-switch.bak.123"]:
            file = self.hotplug.with_name(name)
            file.touch()
            self.assertIn("conflict", self.send())
            file.unlink()
        self.assertEqual(self.log.read_text(), "")

    def test_vpn(self):
        self.send(TARGET="net:vpn")
        self.send("released", TARGET="net:vpn")
        self.send(TARGET="net:vpn", ON="restart")
        self.assertEqual(self.log.read_text(), "ifup vpn\nifdown vpn\n")

    def test_pw2(self):
        self.send(TARGET="pw2")
        self.send("released", TARGET="pw2", OLD="1")
        self.assertEqual(self.log.read_text(), "set passwall2.@global[0].enabled=1\ncommit passwall2\napp.sh stop\napp.sh start\nset passwall2.@global[0].enabled=0\ncommit passwall2\napp.sh stop\n")

    def test_pending(self):
        self.assertIn("pending-uci", self.send(TARGET="pw2", PENDING="busy"))
        self.assertEqual(self.log.read_text(), "")

    def test_leds(self):
        base = self.d / "sys/class/leds"
        for name in ["red:power", "white:status"]:
            p = base / name
            p.mkdir(parents=True)
            (p / "trigger").write_text("none heartbeat")
            (p / "brightness").touch()
            (p / "invert").touch()
        self.assertIn("ok", self.send(LED="1"))
        self.assertEqual((base / "white:status/invert").read_text(), "1\n")
        self.send("released", LED="1")
        self.assertEqual((base / "red:power/brightness").read_text(), "0\n")
        self.assertEqual((base / "white:status/brightness").read_text(), "1\n")

    def test_failure(self):
        self.assertIn("error init:tachyon", self.send(FAIL="3", LED="1"))

    def test_acl(self):
        for file in Path("root").rglob("*.json"):
            json.loads(file.read_text())
        acl = json.loads(next(Path("root/usr/share/rpcd/acl.d").glob("*.json")).read_text())
        app = acl["luci-app-switch-manager"]
        self.assertEqual(app["write"], {"uci": ["switch_manager"]})
        self.assertNotIn("/usr/libexec/switch-manager", app["read"]["file"])

if __name__ == "__main__":
    unittest.main(verbosity=2)
