# Сборка и тестирование

После push в main, при открытии PR и при ручном запуске workflow
**Check and build** запускает тесты, затем сборку для OpenWrt 25.12.7 и 24.10.5.
Артефакты доступны на странице успешного запуска в GitHub Actions.
Проверяйте источник и целевую версию пакета перед установкой.

Из корня репозитория в Linux с Python 3 и Node.js

```sh
sh tests/check.sh
```

Для дополнительной проверки HTML-меню в Chrome или Chromium с имитацией LuCI

```sh
node tests/browser.cjs
```

Из корня настроенного OpenWrt SDK с LuCI в feeds

```sh
mkdir -p package/luci-app-switch-manager
cp -a /path/to/luci-app-switch-manager/Makefile /path/to/luci-app-switch-manager/root package/luci-app-switch-manager/
make defconfig
make package/luci-app-switch-manager/compile V=s
```

Проверка на настоящем роутере описана в [README.md](README.md).
