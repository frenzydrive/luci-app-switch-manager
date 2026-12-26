'use strict';
'require view';
'require form';
'require uci';
'require fs';
'require poll';

const cfg = 'switch_manager';
const ru = /^ru/i.test(document.documentElement.lang || '');
const tr = (en, russian) => ru ? russian : en;
const readError = tr('Cannot read the last event', 'Не удалось прочитать последнее событие');
const readLast = () => fs.exec('/usr/libexec/switch-manager-last', [])
	.then(r => r.code === 0 ? (r.stdout || '').trim() : readError)
	.catch(() => readError);
const readLive = () => fs.exec('/usr/libexec/switch-manager-status', [])
	.then(r => r.code === 0 ? (r.stdout || '').trim() : '')
	.catch(() => '');

function displayLive(value, position, core) {
	const [event, state] = value.split(/\s+/);
	const known = event === 'pressed' || event === 'released';
	const active = event === 'pressed';
	position.textContent = known ? (active ? 'ON' : 'OFF') : tr('Unknown', 'Неизвестно');
	position.style.color = known && active ? '#168653' : 'inherit';
	position.style.background = known && active ? '#d9f9e9' : 'rgba(128,128,128,.15)';
	const names = {
		running: tr('running', 'работает'),
		stopped: tr('stopped', 'остановлено'),
		'daemon-off': tr('daemon offline', 'демон выключен')
	};
	core.hidden = !Object.prototype.hasOwnProperty.call(names, state);
	core.textContent = core.hidden ? '' : 'Tachyon Core · ' + names[state];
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
	if (id === 'pw2') return 'Passwall2';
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
function attachPicker(root, inventory, saved) {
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
	});
	draw(saved);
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
			readLast(),
			readLive()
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
			tr('Settings take effect on the next BTN_0 event. Monitor mode records events only.',
			   'Настройки сработают при следующем событии BTN_0. В режиме наблюдения приложение только записывает события.'));
		const s = m.section(form.NamedSection, 'main', 'switch', tr('Side switch', 'Боковой переключатель'));
		s.addremove = false;
		const enabled = s.option(form.Flag, 'enabled', tr('Run actions', 'Выполнять действия'));
		enabled.default = '0';
		enabled.rmempty = false;
		const target = s.option(form.ListValue, 'target', tr('Target', 'Назначение'));
		target.value('none', choose);
		target.rmempty = false;
		const renderSelect = target.renderWidget;
		target.renderWidget = function(sid, index, current) {
			const root = renderSelect.call(this, sid, index, 'none');
			const wrap = node => {
				picker = attachPicker(node, inventory, current || 'none');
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
		['pressed', 'released'].forEach(function(key, i) {
			const action = s.option(form.ListValue, key, i ? 'OFF · released' : 'ON · pressed');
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
		const empty = tr('No event recorded yet', 'Событий пока нет');
		const last = E('code', {}, [data[2] || empty]);
		const status = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, [tr('Last event', 'Последнее событие')]), last
		]);
		const position = E('strong', { 'style': 'border-radius:4px;padding:.2em .7em;' });
		const core = E('span', {});
		const live = E('div', { 'class': 'cbi-section', 'style': 'display:flex;gap:1em;align-items:center;flex-wrap:wrap;padding:.8em 1em;' }, [
			E('span', {}, [tr('Physical switch', 'Физический переключатель')]), position, core
		]);
		displayLive(data[3], position, core);
		status.appendChild(warning);
		poll.add(() => refresh().catch(() => {}), 10);
		poll.add(function() {
			return Promise.all([readLast(), readLive()]).then(([v, current]) => {
				last.textContent = v || empty;
				displayLive(current, position, core);
			});
		}, 3);
		// LuCI may redraw the map after Save. Keep the polled status outside it.
		return m.render().then(node => E('div', {}, [live, node, status]));
	}
});
