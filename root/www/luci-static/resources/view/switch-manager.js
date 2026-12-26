'use strict';
'require view';
'require form';
'require uci';
'require fs';
'require poll';

const cfg = 'switch_manager';
const ru = /^ru/i.test(document.documentElement.lang || '');
const tr = (en, russian) => ru ? russian : en;
const readLast = () => fs.read('/var/run/switch-manager/last').then(s => s.trim()).catch(() => '');
const actionNames = {
	start: tr('Start / bring up', 'Запустить / поднять'),
	stop: tr('Stop / bring down', 'Остановить / отключить'),
	restart: tr('Restart service', 'Перезапустить службу'),
	none: tr('Do nothing', 'Ничего не делать')
};

function targetName(id) {
	if (id === 'pw2') return 'Passwall2 (UCI + app.sh)';
	if (id.startsWith('net:')) return tr('VPN interface', 'VPN-интерфейс') + ' · ' + id.slice(4);
	return tr('Service', 'Служба') + ' · ' + id.slice(5);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load(cfg),
			fs.exec('/usr/libexec/switch-manager-inventory', []),
			readLast()
		]);
	},

	render: function(data) {
		const scan = data[1];
		if (scan.code !== 0)
			throw new Error(tr('Inventory failed', 'Не удалось получить список служб'));
		const lines = (scan.stdout || '').trim().split(/\s+/);
		const targets = lines.filter(v => /^(pw2|init:[a-zA-Z0-9_-]+|net:[a-zA-Z0-9_]+)$/.test(v));
		const conflict = lines.includes('conflict');
		const m = new form.Map(cfg, 'Switch Manager',
			tr('Settings take effect on the next BTN_0 event. Monitor mode records events only.',
			   'Настройки сработают при следующем событии BTN_0. В режиме наблюдения приложение только записывает события.'));
		const s = m.section(form.NamedSection, 'main', 'switch', tr('Side switch', 'Боковой переключатель'));
		s.addremove = false;
		const enabled = s.option(form.Flag, 'enabled', tr('Run actions', 'Выполнять действия'));
		enabled.default = '0';
		enabled.rmempty = false;
		const target = s.option(form.ListValue, 'target', tr('Target', 'Служба или интерфейс'),
			tr('Standard services use their init script. Configure the client first.',
			   'Для обычных служб вызывается init-скрипт. Сначала настрой сам клиент.'));
		target.value('none', tr('No target', 'Не выбрано'));
		targets.forEach(id => target.value(id, targetName(id)));
		const saved = uci.get(cfg, 'main', 'target');
		if (saved && saved !== 'none' && !targets.includes(saved) && /^(pw2|init:[a-zA-Z0-9_-]+|net:[a-zA-Z0-9_]+)$/.test(saved))
			target.value(saved, tr('Unavailable', 'Недоступно') + ' · ' + saved);
		target.rmempty = false;
		target.validate = function(sid, v) {
			if (enabled.formvalue(sid) === '1' && (conflict || !targets.includes(v)))
				return tr('Resolve conflicts and select an available target.', 'Устрани конфликт и выбери доступную службу или интерфейс.');
			return true;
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
		if (conflict)
			status.appendChild(E('p', { 'class': 'alert-message warning' }, [
				tr('Another BTN_0 handler exists. Manager actions are blocked. The old handler can still run.',
				   'Обнаружен другой обработчик BTN_0. Действия приложения заблокированы. Старый скрипт может сработать.')
			]));
		poll.add(function() {
			return readLast().then(v => { last.textContent = v || empty; });
		}, 3);
		return m.render().then(function(node) {
			node.appendChild(status);
			return node;
		});
	}
});
