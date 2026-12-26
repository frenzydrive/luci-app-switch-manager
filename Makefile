include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-switch-manager
PKG_VERSION:=0.1.3
PKG_RELEASE:=1
PKGARCH:=all

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-switch-manager
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Hardware switch manager for LuCI
  DEPENDS:=+luci-base +rpcd-mod-file
endef

define Package/luci-app-switch-manager/conffiles
/etc/config/switch_manager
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
