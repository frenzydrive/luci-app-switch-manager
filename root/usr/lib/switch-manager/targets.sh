# Internal target operations. Discovery is independent of these exceptions.
# Normal init scripts, including new installations, need no entry here.
# Only the worker calls run_target, after exact inventory and action checks.

target_ready() {
	case "$1" in
		init:tachyon) pidof tachyon >/dev/null 2>&1 ;;
		*) return 0 ;;
	esac
}

passwall_action() {
	local config="$1" action="$2" changes old value key app
	key="$config.@global[0].enabled"
	app="/usr/share/$config/app.sh"
	[ -x "$app" ] || return 1
	changes=$(uci -q changes "$config") || return 1
	[ -z "$changes" ] || { reason=pending-uci; return 1; }
	old=$(uci -q get "$key") || return 1
	case "$old" in 0|1) ;; *) return 1 ;; esac
	case "$action" in stop) value=0 ;; start|restart) value=1 ;; *) return 1 ;; esac
	if [ "$old" != "$value" ]; then
		uci -q set "$key=$value" || return 1
		uci -q commit "$config" || { uci -q revert "$key"; return 1; }
	fi
	"$app" stop || return 1
	[ "$value" = 1 ] || return 0
	sleep 1
	"$app" start || return 1
}

run_target() {
	case "$1" in
		pw2) passwall_action passwall2 "$2" ;;
		init:passwall) passwall_action passwall "$2" ;;
		init:tachyon)
			# The daemon hosts the web UI. Never fall back to stopping it.
			[ -x /usr/bin/tachyon ] || { reason=tachyon-cli-missing; return 1; }
			target_ready "$1" || { reason=tachyon-daemon-off; return 1; }
			/usr/bin/tachyon "$2" ;;
		init:*) "/etc/init.d/${1#init:}" "$2" ;;
		net:*)
			case "$2" in
				start) ifup "${1#net:}" ;;
				stop) ifdown "${1#net:}" ;;
				*) reason=invalid-action; return 1 ;;
			esac ;;
		*) reason=invalid-target; return 1 ;;
	esac
}

# Query the supervisor, never an arbitrary init script's status function.
# An absent procd instance can mean a one-shot service, so don't assume OFF.
target_state() {
	local config name values
	case "$1" in
		init:tachyon)
			if ! target_ready "$1"; then echo daemon-off
			elif pidof tachyon-core >/dev/null 2>&1; then echo running
			else echo stopped; fi
			return ;;
		pw2|init:passwall)
			if [ "$1" = pw2 ]; then config=passwall2; else config=passwall; fi
			case "$(uci -q get "$config.@global[0].enabled")" in
				1) echo configured-on ;;
				0) echo configured-off ;;
				*) echo na ;;
			esac
			return ;;
		net:*)
			name=${1#net:}
			case "$name" in ''|*[!A-Za-z0-9_]*) echo na; return ;; esac
			values=$(ubus call "network.interface.$name" status 2>/dev/null | jsonfilter -e '@.up' 2>/dev/null)
			case "$values" in true) echo up ;; false) echo down ;; *) echo na ;; esac
			return ;;
		init:*)
			name=${1#init:}
			case "$name" in ''|[!A-Za-z0-9_]*|*[!A-Za-z0-9_.+-]*|*..*) echo na; return ;; esac
			values=$(ubus call service list "{\"name\":\"$name\"}" 2>/dev/null |
				jsonfilter -q -e "@['$name'].instances[*].running" 2>/dev/null)
			case "$values" in *true*) echo procd-running ;; *false*) echo procd-stopped ;; *) echo na ;; esac
			return ;;
	esac
	echo na
}
