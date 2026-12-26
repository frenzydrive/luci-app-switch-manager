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
        self.last_reader = d / "usr/libexec/switch-manager-last"
        self.hotplug = d / "etc/hotplug.d/button/05-switch-manager"
        self.board = d / "tmp/sysinfo/board_name"
        self.pins = d / "sys/kernel/debug/gpio"
        self.board.parent.mkdir(parents=True)
        self.pins.parent.mkdir(parents=True)
        self.position = d / "usr/libexec/switch-manager-position"
        self.status = d / "usr/libexec/switch-manager-status"
        for path in [self.worker, self.inventory, self.hotplug, self.last_reader, self.position,
                     self.status, d / 'etc/init.d/switch-manager']:
            data = path.read_text().replace("PATH=/usr/sbin:/usr/bin:/sbin:/bin", f"PATH={d}/bin:/usr/bin:/bin")
            data = data.replace("/usr/bin/tachyon", str(d) + "/bin/tachyon")
            for prefix in ["/var/run/", "/etc/", "/usr/libexec/", "/usr/share/", "/sys/"]:
                data = data.replace(prefix, str(d) + prefix)
            data = data.replace(r"\/etc\/rc[.]common", str(d).replace("/", r"\/") + r"\/etc\/rc[.]common")
            data = data.replace('/tmp/sysinfo/board_name', str(self.board))
            path.write_text(data)
        self.log = d / "calls"
        self.log.touch()
        self.env = dict(os.environ, CALLS=str(self.log), ENABLED="1", TARGET="init:tachyon",
                        ON="start", OFF="stop", LED="0", OLD="0", PENDING="", FAIL="0")
        self.script("bin/uci", """
[ "$1" = -q ] && shift
case "$1 $2" in
'get switch_manager.main.boot_sync') echo "$SYNC" ;;
'get switch_manager.main.enabled') echo "$ENABLED" ;;
'get switch_manager.main.target') echo "$TARGET" ;;
'get switch_manager.main.pressed') echo "$ON" ;;
'get switch_manager.main.released') echo "$OFF" ;;
'get switch_manager.main.led') echo "$LED" ;;
'get passwall2.@global[0].enabled') echo "$OLD" ;;
'changes passwall2') echo "$PENDING" ;;
'show network') [ "$NO_NET" = 1 ] && exit 0; echo "network.vpn.proto='wireguard'"; echo "network.lan.proto='static'" ;;
'show system') : ;;
*) echo "$*" >> "$CALLS" ;;
esac
""")
        self.service("tachyon")
        self.script("bin/pidof", 'case "$1" in tachyon) [ "$DAEMON_OFF" != 1 ] ;; tachyon-core) [ "$CORE_ON" = 1 ] ;; esac')
        self.script("bin/tachyon", 'echo "core $*" >> "$CALLS"; exit "$FAIL"')
        self.script("etc/rc.common", 'name=${1##*/}; shift; echo "$name $*" >> "$CALLS"; exit "$FAIL"')
        self.script("bin/logger", "exit 0")
        self.script("bin/sleep", "exit 0")
        for file in ["usr/share/passwall2/app.sh", "bin/ifup", "bin/ifdown", "etc/init.d/network"]:
            self.script(file, 'echo "${0##*/} $*" >> "$CALLS"; exit "$FAIL"')

    def service(self, name, body="USE_PROCD=1\nstart_service() { :; }"):
        f = self.d / "etc/init.d" / name
        f.write_text(f"#!/bin/sh {self.d}/etc/rc.common\n{body}\n")
        f.chmod(0o755)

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

    def gpio(self, level='hi', board='cudy,tr3000-v1-ubootmod', extra=''):
        self.board.write_text(board + '\n')
        self.pins.write_text('gpio-512 (                    |mode                ) in  '
                             + level + ' IRQ ACTIVE LOW\n'
                             + 'gpio-513 (                    |reset               ) in  lo IRQ ACTIVE LOW\n'
                             + extra)

    def boot(self, **args):
        env = dict(self.env, SYNC="1")
        env.update(args)
        subprocess.run([self.worker, 'boot'], check=True, env=env, timeout=5)
        last = self.d / 'var/run/switch-manager/last'
        return last.read_text() if last.exists() else ''

    def test_position(self):
        for level, expected in [('lo', 'pressed'), ('hi', 'released'), ('?', 'unknown')]:
            self.gpio(level)
            self.assertEqual(subprocess.check_output([self.position], text=True).strip(), expected)
        self.gpio('lo', board='another,router')
        self.assertEqual(subprocess.check_output([self.position], text=True).strip(), 'unknown')
        self.gpio('lo', extra=' gpio-99 (  |mode  ) in hi IRQ ACTIVE LOW\n')
        self.assertEqual(subprocess.check_output([self.position], text=True).strip(), 'unknown')
        self.gpio()
        self.pins.write_text(self.pins.read_text().replace('ACTIVE LOW', '').replace('512', '734'))
        self.assertEqual(subprocess.check_output([self.position], text=True).strip(), 'unknown')
        self.gpio('lo', board='cudy,tr3000-v1')
        self.pins.write_text(self.pins.read_text().replace('512', '734'))
        self.assertEqual(subprocess.check_output([self.position], text=True).strip(), 'pressed')

    def test_live(self):
        self.gpio('lo')
        for flags, result in [({}, 'stopped'), ({'CORE_ON': '1'}, 'running'),
                              ({'DAEMON_OFF': '1'}, 'daemon-off'), ({'TARGET': 'pw2'}, 'na')]:
            line = subprocess.check_output([self.status], env=dict(self.env, **flags), text=True)
            self.assertEqual(line.strip(), 'pressed ' + result)
        self.assertEqual(self.log.read_text(), '')

    def test_boot_positions(self):
        self.gpio('lo')
        self.assertIn('boot pressed ok init:tachyon start', self.boot())
        self.gpio('hi')
        self.assertIn('boot released ok init:tachyon stop', self.boot())
        self.assertEqual(self.log.read_text(), 'core start\ncore stop\n')

    def test_boot_opt_in(self):
        self.gpio()
        self.boot(SYNC='')
        self.boot(SYNC='0')
        self.boot(ENABLED='0')
        self.assertIn('skipped', self.boot(OFF='restart'))
        self.assertIn('skipped', self.boot(OFF='none'))
        self.assertIn('tachyon-daemon-off', self.boot(DAEMON_OFF='1'))
        self.assertEqual(self.log.read_text(), '')

    def test_boot_unknown_and_conflict(self):
        self.assertIn('position-unknown', self.boot())
        self.gpio()
        self.hotplug.with_name('10-vpn-switch').touch()
        self.assertIn('conflict', self.boot())
        self.assertEqual(self.log.read_text(), '')

    def test_boot_bounce(self):
        self.gpio('lo')
        self.script('bin/sleep', f'if [ "$1" = 1 ]; then sed -i "s/in  lo/in  hi/" "{self.pins}"; fi')
        self.assertIn('position-unknown', self.boot())
        self.assertEqual(self.log.read_text(), '')

    def test_switch_during_boot_sample(self):
        self.gpio('lo')
        self.script('bin/sleep', f'if [ "$1" = 1 ]; then "{self.worker}" released; fi')
        self.assertIn('released ok', self.boot())
        self.assertEqual(self.log.read_text(), 'core stop\n')

    def test_init_boot(self):
        script = self.d / 'etc/init.d/switch-manager'
        self.gpio()
        for flag in ['0', '1']:
            subprocess.run(['sh', '-c', '. "$1"; boot; wait', 'test', str(script)], check=True,
                           env=dict(self.env, SYNC=flag, PATH=str(self.d / 'bin') + ':/usr/bin:/bin'), timeout=5)
            if flag == '0':
                self.assertEqual(self.log.read_text(), '')
            else:
                self.assertEqual(self.log.read_text(), 'core stop\n')

    def test_inventory(self):
        result = subprocess.check_output([self.inventory], env=self.env, text=True)
        self.assertEqual(set(result.split()), {"pw2", "init:tachyon", "net:vpn"})

    def choices(self, **params):
        return subprocess.check_output([self.inventory], env=dict(self.env, **params), text=True).split()

    def test_tr3000(self):
        (self.d / 'usr/share/passwall2/app.sh').unlink()
        for name in ['tachyon-core', 'tachyon-worker', 'ubihealthd', 'dnsmasq', 'firewall', 'dropbear']:
            self.service(name)
        self.assertEqual(self.choices(NO_NET='1'), ['init:tachyon'])
        self.assertIn('unavailable', self.send(TARGET='init:tachyon-core'))
        self.assertEqual(self.log.read_text(), '')

    def test_uninstall(self):
        (self.d / 'etc/init.d/tachyon').unlink()
        self.assertNotIn('init:tachyon', self.choices())
        self.assertIn('unavailable', self.send())
        self.assertNotIn('pw2', self.choices(OLD='missing'))
        (self.d / 'usr/share/passwall2/app.sh').chmod(0o644)
        self.assertNotIn('pw2', self.choices())
        self.assertEqual(self.log.read_text(), '')

    def test_only_executable_entries(self):
        self.service('openclash')
        self.script('etc/init.d/switch-user', 'exit 0')
        self.assertIn('init:openclash', self.choices())
        self.assertIn('init:switch-user', self.choices())
        (self.d / 'etc/init.d/openclash').chmod(0o644)
        self.assertNotIn('init:openclash', self.choices())

    def test_dynamic_discovery(self):
        for name in ['newclient', 'client-35.alpha', 'suite+1']:
            self.service(name)
            self.assertIn('init:' + name, self.choices())
        self.assertEqual(self.log.read_text(), '')
        self.assertIn('ok', self.send(TARGET='init:client-35.alpha'))
        self.assertEqual(self.log.read_text(), 'client-35.alpha start\n')
        (self.d / 'etc/init.d/client-35.alpha').unlink()
        self.assertIn('unavailable', self.send(TARGET='init:client-35.alpha'))

    def test_classic_and_procd(self):
        self.service('classic', 'start () { :; }\nstop() { :; }')
        self.service('proc', 'USE_PROCD="1"\nstart_service() { :; }')
        self.service('orphan', 'start() { :; }')
        self.service('setup', 'boot() { :; }')
        self.service('app.bak.123')
        self.service('hidden', '# start()\n# stop()')
        self.service('app')
        (self.d / 'etc/init.d/alias').symlink_to('app')
        self.assertEqual(set(self.choices()), {'init:classic', 'init:proc', 'init:app',
                                             'init:tachyon', 'net:vpn', 'pw2'})

    def test_reset_unrelated(self):
        self.assertEqual(self.send(button="reset"), "")
        self.assertEqual(self.send("timeout"), "")
        self.assertEqual(self.log.read_text(), "")

    def test_monitor(self):
        self.assertIn("monitor", self.send(ENABLED="0"))
        self.assertEqual(self.log.read_text(), "")

    def test_tachyon_core_only(self):
        self.assertIn("ok", self.send())
        self.assertIn("ok", self.send("released"))
        self.assertIn("ok", self.send(ON="restart"))
        self.assertEqual(self.log.read_text(), "core start\ncore stop\ncore restart\n")

    def test_no_service_fallback(self):
        self.assertIn("error init:tachyon stop 4", self.send("released", FAIL="4"))
        self.assertIn("tachyon-daemon-off", self.send("released", DAEMON_OFF="1"))
        (self.d / "bin/tachyon").unlink()
        self.assertIn("tachyon-cli-missing", self.send("released"))
        self.assertEqual(self.log.read_text(), "core stop\n")

    def test_last_event(self):
        self.assertEqual(subprocess.check_output([self.last_reader]), b"")
        event = self.send("released")
        self.assertIn("released ok init:tachyon stop", event)
        self.assertEqual(subprocess.check_output([self.last_reader], text=True), event)

    def test_other_init(self):
        self.service("myproxy")
        self.assertIn("ok", self.send("released", TARGET="init:myproxy"))
        self.assertEqual(self.log.read_text(), "myproxy stop\n")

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
