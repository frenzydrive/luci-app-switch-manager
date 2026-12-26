include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-switch-manager
PKG_VERSION:=0.2.0
PKG_RELEASE:=1
PKGARCH:=all

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-switch-manager
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Hardware switch manager for LuCI
  DEPENDS:=+luci-base +rpcd-mod-file +jsonfilter
endef

define Package/luci-app-switch-manager/conffiles
/etc/config/switch_manager
endef

# Register the boot-only hook on upgrades too. Do not start a target, run
# boot() or modify user settings. Leave offline rootfs setup to the SDK.
define Package/luci-app-switch-manager/postinst
#!/bin/sh
if [ -z "$$IPKG_INSTROOT" ]; then
	/etc/init.d/switch-manager enabled || /etc/init.d/switch-manager enable || exit 1
fi
exit 0
endef

define Build/Prepare
	$(INSTALL_DIR) $(PKG_BUILD_DIR)
endef

define Build/Compile
endef

define Package/luci-app-switch-manager/install
	$(INSTALL_DIR) $(1)
	$(CP) ./root/* $(1)/
	chmod 0755 $(1)/etc/init.d/switch-manager $(1)/usr/libexec/switch-manager* $(1)/etc/hotplug.d/button/05-switch-manager
endef

$(eval $(call BuildPackage,luci-app-switch-manager))
