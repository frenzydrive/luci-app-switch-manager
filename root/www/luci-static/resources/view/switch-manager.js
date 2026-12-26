'use strict';
'require view';
'require form';
'require uci';
'require fs';
'require poll';

const cfg = 'switch_manager';
const ru = /^ru/i.test(document.documentElement.lang || '');
const tr = (en, russian) => ru ? russian : en;
const readError = tr('Cannot read event history', 'Не удалось прочитать журнал');
const readLast = () => fs.exec('/usr/libexec/switch-manager-last', ['history'])
	.then(r => r.code === 0 ? (r.stdout || '').trim() : readError)
	.catch(() => readError);
const readLive = id => fs.exec('/usr/libexec/switch-manager-status', ['dashboard', id])
	.then(r => r.code === 0 ? (r.stdout || '').trim() : '')
	.catch(() => '');

const unknown = tr('Unknown', 'Неизвестно');
const colors = { good: '#22af83', neutral: '#919aa5', warn: '#ee9b31', error: '#e36665' };
function tile(id, title) {
	const dot = E('i', { 'aria-hidden': 'true', 'style': 'width:.65em;height:.65em;border-radius:50%;flex:none' });
	const value = E('strong', { 'id': 'sm-' + id });
	const detail = E('small', { 'id': 'sm-' + id + '-detail', 'style': 'opacity:.8' });
	const heading = E('div', { 'id': 'sm-' + id + '-title', 'style': 'opacity:.8;font-size:.92em' }, [title]);
	const node = E('div', { 'style': 'flex:1 1 11em;min-width:0;padding:.9em 1em;border:1px solid rgba(128,128,128,.27);border-radius:.55em;overflow-wrap:anywhere' }, [
		heading,
		E('div', { 'style': 'display:flex;align-items:center;gap:.55em;font-size:1.15em;margin:.32em 0' }, [dot, value]),
		detail
	]);
	return { node, heading, set(text, note, tone) {
		node.hidden = !text;
		value.textContent = text || '';
		detail.textContent = note || '';
		dot.style.backgroundColor = colors[tone] || colors.neutral;
	} };
}

const stateLabels = {
	running: [tr('Running', 'Работает'), tr('Core process', 'Процесс ядра'), 'good'],
	stopped: [tr('Stopped', 'Остановлено'), tr('Core process', 'Процесс ядра')],
	'daemon-off': [tr('Offline', 'Недоступно'), tr('Daemon stopped', 'Демон остановлен'), 'error'],
	'configured-on': [tr('Enabled in UCI', 'Включено в UCI'), tr('Configuration only', 'Только настройка')],
	'configured-off': [tr('Disabled in UCI', 'Выключено в UCI'), tr('Configuration only', 'Только настройка')],
	'procd-running': [tr('Process running', 'Процесс запущен'), 'procd', 'good'],
	'procd-stopped': [tr('Process stopped', 'Процесс остановлен'), 'procd'],
	up: [tr('Up', 'Поднят'), 'netifd', 'good'],
	down: [tr('Down', 'Опущен'), 'netifd'],
	na: [tr('No status', 'Нет данных'), tr('No reported state', 'Статус недоступен')]
};

function dashboard() {
	const position = tile('position', tr('Side switch', 'Переключатель'));
	const selected = tile('selected', '');
	const mode = tile('mode', tr('Actions', 'Действия'));
	const boot = tile('boot', tr('Sync on boot', 'При загрузке'));
	const panel = E('div', { 'style': 'display:flex;gap:.8em;flex-wrap:wrap;margin:1em 0' },
		[position.node, selected.node, mode.node, boot.node]);
	const on = tr('Enabled', 'Включена');
	const off = tr('Disabled', 'Выключена');
	const service = tr('Autostart enabled', 'Автозапуск включён');
	const noService = tr('Enable switch-manager in System → Startup', 'Включи switch-manager в разделе «Система → Автозагрузка»');
	function showTarget(id, state, saved) {
		const valid = id && id !== 'none';
		selected.heading.textContent = valid ? label(id) : tr('Target', 'Назначение');
		if (!valid) return selected.set(tr('None', 'Не выбрано'));
		if (state === 'loading') return selected.set(tr('Checking…', 'Проверка…'));
		if (!state) return selected.set(unknown, tr('Read error', 'Ошибка чтения'), 'warn');
		const [text, source, tone] = stateLabels[state] || stateLabels.na;
		selected.set(text, id === saved ? source : tr('Preview · ', 'Просмотр · ') + source, tone);
	}
	return { panel, showTarget, update(value, requested) {
		const [event, state, registered, enabled, sync, invert, id, saved] = value.split(/\s+/);
		const known = event === 'pressed' || event === 'released';
		const active = (event === 'pressed') !== (invert === '1');
		const note = known ? event + (invert === '1' ? tr(' · inverted', ' · инверсия') : '') : tr('Check GPIO', 'Проверь GPIO');
		position.set(known ? (active ? 'ON' : 'OFF') : unknown, value ? note : tr('Read error', 'Ошибка чтения'),
			known ? (active ? 'good' : 'neutral') : 'warn');
		showTarget(requested, id === requested ? state : '', saved);
		if (!/^[01] [01] [01] [01]$/.test([registered, enabled, sync, invert].join(' '))) {
			mode.set(unknown, '', 'warn');
			boot.set(unknown, '', 'warn');
			return;
		}
		if (enabled === '1') mode.set(tr('Enabled', 'Включены'), saved && saved !== 'none' ? label(saved) : 'BTN_0', 'good');
		else mode.set(tr('Monitor', 'Наблюдение'), tr('Log only', 'Только журнал'));
		if (registered !== '1') boot.set(tr('Unavailable', 'Недоступна'), noService, 'warn');
		else if (sync !== '1') boot.set(off, service);
		else if (enabled !== '1') boot.set(tr('Paused', 'Приостановлена'), tr('Monitor mode', 'Режим наблюдения'), 'warn');
		else if (!known) boot.set(tr('No position', 'Нет положения'), service, 'warn');
		else boot.set(on, service, 'good');
	} };
}

const results = {
	ok: tr('OK', 'Успешно'),
	monitor: tr('Monitor', 'Наблюдение'),
	skipped: tr('Skipped', 'Пропуск'),
	conflict: tr('Conflict', 'Конфликт'),
	unavailable: tr('Target unavailable', 'Цель недоступна'),
	'pending-uci': tr('Unsaved changes', 'Есть изменения UCI'),
	'led-error': tr('LED error', 'Ошибка LED'),
	'tachyon-daemon-off': tr('Daemon stopped', 'Демон остановлен'),
	'tachyon-cli-missing': tr('CLI missing', 'Нет CLI'),
	'position-unknown': tr('Unknown position', 'Положение неизвестно'),
	'inventory-error': tr('Scan failed', 'Ошибка поиска'),
	'invalid-action': tr('Invalid action', 'Неверное действие'),
	'invalid-target': tr('Invalid target', 'Неверная цель'),
	error: tr('Error', 'Ошибка')
};

function eventRow(line) {
	const parts = line.split(/\s+/);
	const time = parts.splice(0, 2).join(' ');
	const boot = parts[0] === 'boot';
	if (boot) parts.shift();
	const event = ['pressed', 'released'].includes(parts[0]) ? parts.shift() : '';
	const [result, id, action, code] = parts;
	const row = E('div', { 'title': line, 'style': 'display:flex;align-items:center;gap:.5em 1em;flex-wrap:wrap;padding:.65em .2em;border-top:1px solid rgba(128,128,128,.24);overflow-wrap:anywhere' });
	function cell(text, style) {
		const node = E('span', { 'style': style });
		node.textContent = text;
		row.appendChild(node);
	}
	if (!Object.prototype.hasOwnProperty.call(results, result)) {
		cell(line, '');
		return row;
	}
	const tone = result === 'ok' ? 'good' : ['monitor', 'skipped'].includes(result) ? 'neutral' : result === 'led-error' ? 'warn' : 'error';
	cell(time, 'font-variant-numeric:tabular-nums;opacity:.85;flex:0 0 11em');
	cell((boot ? tr('Boot', 'Загрузка') : tr('Switch', 'Тумблер')) + (event ? ' · ' + event : ''), 'flex:1 1 10em');
	cell(id ? label(id) + ' · ' + action : '—', 'flex:1 1 10em');
	cell(results[result] + (code ? ' (' + code + ')' : ''), 'border-left:3px solid ' + colors[tone] + ';padding-left:.6em;flex:0 1 9em');
	return row;
}

function eventLog() {
	const body = E('div', { 'id': 'sm-events' });
	const node = E('div', { 'class': 'cbi-section' }, [
		E('h3', {}, [tr('Recent events', 'Последние события')]), body
	]);
	let previous;
	return { node, update(value) {
		if (value === previous) return;
		previous = value;
		if (!value || value === readError) body.textContent = value || tr('No events since boot', 'После загрузки событий пока нет');
		else body.replaceChildren(...value.split('\n').slice(-10).reverse().map(eventRow));
	} };
}

const actionNames = {
	start: tr('Start / bring up', 'Запустить / поднять'),
	stop: tr('Stop / bring down', 'Остановить / отключить'),
	restart: tr('Restart service', 'Перезапустить службу'),
	none: tr('Do nothing', 'Ничего не делать')
};

const groups = {
	app: tr('Application', 'Приложение'),
	net: tr('VPN interface', 'VPN-интерфейс'),
	custom: tr('Custom service', 'Своя служба')
};
const kind = id => id.startsWith('net:') ? 'net' : id.startsWith('init:switch-') ? 'custom' : 'app';
function label(id) {
	if (id === 'pw2') return 'PassWall2';
	if (id === 'init:passwall') return 'PassWall';
	const name = id.slice(id.indexOf(':') + 1);
	return kind(id) === 'app' ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}
const choose = tr('Select a target', 'Выбери назначение');
const noApps = tr('No supported applications found', 'Поддерживаемых приложений не найдено');
const scanError = tr('Cannot refresh the list of applications', 'Не удалось обновить список приложений');

function scanTargets() {
	return fs.exec('/usr/libexec/switch-manager-inventory', []).then(result => {
		if (result.code !== 0) throw new Error(scanError);
		const lines = (result.stdout || '').trim().split(/\s+/);
		const allowed = lines.filter(id => /^(pw2|net:[A-Za-z0-9_]+|init:[A-Za-z0-9_][A-Za-z0-9_.+-]*)$/.test(id) && !id.includes('..'));
		return { ids: Array.from(new Set(allowed)).sort((a, b) => label(a).localeCompare(label(b))),
			conflict: lines.includes('conflict') };
	});
}

// Keep one UCI field for compatibility. Separate the three kinds of targets
// in the UI so VPN interfaces and custom scripts never pollute the app list.
function attachPicker(root, inventory, saved, onSelect) {
	const select = root.matches('select') ? root : root.querySelector('select');
	const tabs = E('div', { 'style': 'margin-bottom:.5em' });
	const note = E('div', { 'class': 'cbi-value-description', 'role': 'status' });
	const box = E('div', {}, [tabs, root, note]);
	let group = inventory.ids.includes(saved) ? kind(saved) : 'app';
	let missing = saved && saved !== 'none' && !inventory.ids.includes(saved);
	const change = () => select.dispatchEvent(new Event('change', { bubbles: true }));
	const readOnly = select.disabled;
	function draw(value) {
		const ids = inventory.ids;
		const available = Object.keys(groups).filter(g => ids.some(id => kind(id) === g));
		if (!available.includes(group)) group = available[0] || 'app';
		tabs.replaceChildren();
		tabs.hidden = available.length < 2;
		for (const g of available) {
			const button = E('button', { 'type': 'button', 'class': 'cbi-button',
				'aria-pressed': g === group ? 'true' : 'false' }, [groups[g]]);
			button.disabled = readOnly || g === group;
			button.addEventListener('click', () => {
				group = g;
				missing = false;
				draw('none');
				change();
			});
			tabs.appendChild(button);
		}
		const values = ids.filter(id => kind(id) === group);
		const placeholder = E('option', { 'value': 'none' }, [
			values.length ? (group === 'app' ? tr('Select an application', 'Выбери приложение') : groups[group]) : noApps
		]);
		placeholder.hidden = true;
		placeholder.disabled = true;
		select.replaceChildren(placeholder);
		for (const id of values)
			select.appendChild(E('option', { 'value': id }, [group === 'app' ? label(id) : groups[group] + ' · ' + label(id)]));
		select.disabled = readOnly || !values.length;
		select.value = values.includes(value) ? value : 'none';
		note.textContent = missing ? tr('Previous target removed. Select another or disable actions.',
			'Прежнее назначение недоступно. Выбери другое или отключи действия.') : '';
	}
	select.addEventListener('change', () => {
		if (select.value !== 'none') { missing = false; note.textContent = ''; }
		return onSelect(select.value);
	});
	draw(saved);
	onSelect(select.value);
	return { box, update(next) {
		const old = select.value;
		if (old !== 'none' && !next.ids.includes(old)) missing = true;
		inventory = next;
		draw(old);
		if (old !== select.value) change();
	} };
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load(cfg),
			scanTargets(),
			readLast()
		]);
	},

	render: function(data) {
		let inventory = data[1];
		let picker, running;
		const warning = E('p', { 'class': 'alert-message warning', 'role': 'status' });
		function warn(failed) {
			warning.hidden = !failed && !inventory.conflict;
			warning.textContent = failed ? scanError : inventory.conflict
				? tr('Another BTN_0 handler exists. Manager actions are blocked.',
					'Есть другой обработчик BTN_0. Действия менеджера заблокированы.') : '';
		}
		warn(false);
		function refresh() {
			if (!running) running = scanTargets().then(next => {
				const changed = inventory.ids.join(' ') !== next.ids.join(' ');
				inventory = next;
				if (changed && picker) picker.update(next);
				warn(false);
			}).catch(err => { warn(true); throw err; }).finally(() => { running = null; });
			return running;
		}
		const m = new form.Map(cfg, 'Switch Manager',
			tr('Status updates every 3 seconds. New settings apply at the next switch event or boot sync.',
			   'Статус обновляется каждые 3 секунды. Настройки сработают при следующем переключении или синхронизации при загрузке.'));
		const s = m.section(form.NamedSection, 'main', 'switch', tr('Side switch', 'Боковой переключатель'));
		s.addremove = false;
		const enabled = s.option(form.Flag, 'enabled', tr('Run actions', 'Выполнять действия'));
		enabled.default = '0';
		enabled.rmempty = false;
		const target = s.option(form.ListValue, 'target', tr('Target', 'Назначение'),
			tr('Preview status by selecting a target. Save & Apply changes the binding.',
			   'Выбери цель, чтобы увидеть её статус. Привязка изменится после «Сохранить и применить».'));
		target.value('none', choose);
		target.rmempty = false;
		const renderSelect = target.renderWidget;
		target.renderWidget = function(sid, index, current) {
			const root = renderSelect.call(this, sid, index, 'none');
			const wrap = node => {
				picker = attachPicker(node, inventory, current || 'none', selectTarget);
				return picker.box;
			};
			return root && typeof root.then === 'function' ? root.then(wrap) : wrap(root);
		};
		target.validate = function(sid, value) {
			if (enabled.formvalue(sid) === '1' && (inventory.conflict || !inventory.ids.includes(value)))
				return tr('Resolve conflicts and select an available target.', 'Устрани конфликт и выбери доступное назначение.');
			return true;
		};
		// Check again at save time, even if the last poll just succeeded.
		const parse = m.parse;
		m.parse = async function() {
			await refresh();
			const valid = target.validate('main', target.formvalue('main'));
			if (valid !== true) throw new Error(valid);
			return parse.apply(this, arguments);
		};
		const invert = s.option(form.Flag, 'invert', tr('Invert switch', 'Инверсия переключателя'),
			tr('ON becomes released. Actions, boot sync and LEDs follow the new mapping. Logs keep the physical event.',
			   'ON соответствует released. Инверсия влияет на действия, загрузку и LED. В журнале остаётся физическое событие.'));
		invert.default = '0';
		invert.rmempty = false;
		['pressed', 'released'].forEach(function(key, i) {
			const action = s.option(form.ListValue, key, i ? tr('Action for OFF', 'Действие для OFF') : tr('Action for ON', 'Действие для ON'));
			Object.keys(actionNames).forEach(id => action.value(id, actionNames[id]));
			action.default = i ? 'stop' : 'start';
			action.rmempty = false;
			action.validate = function(sid, v) {
				if (v === 'restart' && (target.formvalue(sid) || '').startsWith('net:'))
					return tr('Choose up or down for an interface.', 'Для интерфейса выбери поднятие или отключение.');
				return true;
			};
		});
		const boot = s.option(form.Flag, 'boot_sync', tr('Sync on boot', 'Синхронизация при загрузке'),
			tr('TR3000 v1. Run Start or Stop once after boot. An unknown position or Restart action is skipped.',
			   'TR3000 v1. При загрузке выполняется запуск или остановка. Перезапуск и неизвестное положение пропускаются.'));
		boot.default = '0';
		boot.rmempty = false;
		const led = s.option(form.Flag, 'led', tr('TR3000 LED indication', 'Индикация TR3000'),
			tr('Shows the switch position after a successful command. It does not check tunnel connectivity.',
			   'Показывает положение после успешного выполнения команды. Доступность туннеля не проверяется.'));
		led.default = '0';
		led.rmempty = false;
		const modes = {
			alternate: tr('Red / white heartbeat', 'Пульсация красного и белого'),
			red: tr('Steady red', 'Постоянный красный'),
			white: tr('Steady white', 'Постоянный белый'),
			dark: tr('Both off', 'Оба выключены')
		};
		['pressed', 'released'].forEach(function(key, i) {
			const lamp = s.option(form.ListValue, 'led_' + key, i ? 'LED · OFF' : 'LED · ON');
			lamp.depends('led', '1');
			lamp.retain = true;
			Object.keys(modes).forEach(id => lamp.value(id, modes[id]));
			lamp.default = i ? 'white' : 'alternate';
			lamp.rmempty = false;
		});
		const live = dashboard();
		const log = eventLog();
		let selectedId = 'none', request = 0;
		function refreshStatus() {
			const serial = ++request;
			const id = selectedId;
			return readLive(id).then(value => {
				if (serial === request) live.update(value, id);
			});
		}
		function selectTarget(id) {
			selectedId = id || 'none';
			live.showTarget(selectedId, 'loading');
			return refreshStatus();
		}
		log.update(data[2]);
		poll.add(() => refresh().catch(() => {}), 10);
		poll.add(function() {
			return Promise.all([readLast().then(log.update), refreshStatus()]);
		}, 3);
		// Keep polling outside the map, which LuCI can redraw after Save.
		return m.render().then(node => E('div', {}, [live.panel, warning, node, log.node]));
	}
});
