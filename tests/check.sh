#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
for file in root/usr/lib/switch-manager/*.sh root/usr/libexec/* root/etc/init.d/* root/etc/hotplug.d/button/* tools/*.sh tests/*.sh; do
	sh -n "$file"
done
node --check root/www/luci-static/resources/view/switch-manager.js
python3 tests/test.py
node tests/view.cjs
