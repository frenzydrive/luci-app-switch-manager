#!/bin/sh
# Read-only on OpenWrt. Do not collect addresses, keys or client configuration.
printf 'Board: '; cat /tmp/sysinfo/board_name
grep '^DISTRIB_RELEASE=' /etc/openwrt_release
echo 'Button handlers:'
ls -1 /etc/hotplug.d/button/ 2>/dev/null || echo '(none)'
if [ -e /etc/rc.button/BTN_0 ]; then echo '/etc/rc.button/BTN_0 exists'; fi
uci -q show system | grep -E '\.button=.BTN_0.' || :
echo 'GPIO:'
grep -E '\|[[:space:]]*mode[[:space:]]*\)' /sys/kernel/debug/gpio 2>/dev/null || echo '(unavailable)'
echo 'LEDs:'
ls -1 /sys/class/leds/ 2>/dev/null
echo 'Candidate init scripts:'
ls -1 /etc/init.d/ | grep -Ei 'tachyon|passwall|openclash|homeproxy|sing.box|openvpn|podkop|nikki|mihomo|xray|vpn|switch-' || :
if [ -x /usr/share/passwall2/app.sh ]; then echo 'Passwall2 app.sh present'; fi
echo 'VPN interfaces:'
uci -q show network | grep -E "\.proto='(wireguard|amneziawg)'$" || :
echo 'Done.'
