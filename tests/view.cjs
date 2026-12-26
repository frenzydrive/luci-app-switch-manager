const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync('root/www/luci-static/resources/view/switch-manager.js', 'utf8');

async function render(lang, list, selected = 'none') {
    const fields = {}, polls = {};
    let map;
    function el(tag, attrs, children = []) {
        const node = {
            tag, children, ...attrs, style: {},
            matches(t) { return tag === t; },
            appendChild(child) { this.children.push(child); },
            replaceChildren(...items) { this.children = items; },
            addEventListener(name, fn) { this[name] = fn; },
            dispatchEvent(ev) { this[ev.type](); }
        };
        return node;
    }
    class Map {
        constructor() { map = this; }
        section() {
            return { option: (type, key) => {
                const f = {
                    value() {}, depends() {},
                    renderWidget(sid, index, current) {
                        this.select = el('select', { value: current, disabled: false });
                        return this.select;
                    },
                    formvalue() { return this.select ? this.select.value : this.current; }
                };
                fields[key] = f;
                return f;
            }};
        }
        async parse() { return true; }
        async render() { return el('div', {}, [await fields.target.renderWidget('main', 1, selected)]); }
    }
    let last = {code: 0, stdout: ''};
    let live = 'released stopped 1 1 1 0';
    let hold;
    const fs = { exec: async (path, args) => {
        if (path.endsWith('-last')) {
            assert.deepEqual(args, ['history']);
            return last;
        }
        if (!path.endsWith('-status')) return {code: 0, stdout: list};
        assert.equal(args[0], 'dashboard');
        const stdout = live + ' ' + args[1] + ' ' + selected;
        if (hold) { const barrier = hold; hold = null; await barrier; }
        return {code: 0, stdout};
    }};
    const uci = {load: async () => ({})};
    const view = new Function('document','form','fs','uci','view','poll','E',source)(
        {documentElement: {lang}}, {Map}, fs, uci, {extend: v => v}, {add: (f, n) => { polls[n] = f; }}, el
    );
    const tree = await view.render(await view.load());
    assert.equal(fields.enabled.default, '0');
    fields.enabled.current = '1';
    const select = fields.target.select;
    function find(id, node = tree) {
        if (node.id === 'sm-' + id) return node;
        for (const child of node.children || []) {
            const result = find(id, child);
            if (result) return result;
        }
    }
    const show = id => find(id).textContent;
    return {
        fields, map, select, find, show, tabs: tree.children[2].children[0].children[0],
        live: async state => {
            live = state;
            await polls[3]();
            return ['position', 'selected-title', 'selected'].map(show);
        },
        delay: promise => { hold = promise; },
        choose: (value, state) => {
            select.value = value;
            live = state;
            return select.change();
        },
        event: async state => {
            last = state;
            await polls[3]();
            return find('events').textContent;
        },
        set: next => { list = next; },
        refresh: polls[10],
        labels: () => select.children.filter(c => !c.hidden).map(c => c.children[0])
    };
}
(async () => {
    const page = await render('ru', 'init:tachyon\nnet:wg0\n', 'init:gone');
    assert.equal(page.fields.boot_sync.default, '0');
    const preview = await render('ru', 'init:tachyon init:podkop pw2', 'init:tachyon');
    assert.deepEqual(await preview.live('pressed running 1 1 1 0'), ['ON', 'Tachyon', 'Работает']);
    assert.equal(preview.show('boot'), 'Включена');
    assert.deepEqual(await preview.live('released stopped 1 1 1 0'), ['OFF', 'Tachyon', 'Остановлено']);
    assert.deepEqual(await preview.live('unknown daemon-off 0 1 1 1'), ['Неизвестно', 'Tachyon', 'Недоступно']);
    assert.equal(preview.show('boot'), 'Недоступна');
    assert.equal(preview.fields.led_pressed.default, 'alternate');
    assert.equal(preview.fields.led_released.default, 'white');
    let resume;
    preview.delay(new Promise(resolve => { resume = resolve; }));
    const oldRequest = preview.choose('pw2', 'pressed configured-off 1 1 0 0');
    await preview.choose('init:podkop', 'released procd-running 1 1 1 1');
    resume();
    await oldRequest;
    assert.equal(preview.show('selected-title'), 'Podkop');
    assert.equal(preview.show('selected'), 'Процесс запущен');
    assert.equal(preview.show('selected-detail'), 'Просмотр · procd');
    assert.equal(preview.show('mode-detail'), 'Tachyon');
    assert.equal(preview.show('position'), 'ON');
    await preview.choose('pw2', 'pressed configured-on 1 1 0 0');
    assert.equal(preview.show('selected-title'), 'PassWall2');
    assert.equal(preview.show('selected'), 'Включено в UCI');
    const future = await render('en', 'init:tomorrow', 'init:tomorrow');
    assert.deepEqual(await future.live('pressed na 1 0 0 0'), ['ON', 'Tomorrow', 'No status']);
    assert.equal(future.show('mode'), 'Monitor');
    assert.deepEqual(page.labels(), ['Tachyon']);
    assert.equal(await page.event({code: 0, stdout: ''}), 'После загрузки событий пока нет');
    assert.equal(await page.event({code: 1}), 'Не удалось прочитать журнал');
    await page.event({code: 0, stdout: '2026-12-26 09:00:00 released monitor\n2026-12-26 09:49:30 boot pressed ok init:tachyon start'});
    assert.deepEqual(page.find('events').children[0].children.map(c => c.textContent),
        ['2026-12-26 09:49:30', 'Загрузка · pressed', 'Tachyon · start', 'Успешно']);
    assert.equal(page.select.value, 'none');
    await assert.rejects(page.map.parse());
    page.select.value = 'init:tachyon';
    page.set('init:tachyon\ninit:brand-new\nnet:wg0\ninit:brand-new\ninit:../oops\n');
    await page.refresh();
    assert.deepEqual(page.labels(), ['Brand-new', 'Tachyon']);
    assert.equal(page.select.value, 'init:tachyon');
    assert.equal(await page.map.parse(), true);
    page.set('init:brand-new\nnet:wg0\n');
    await assert.rejects(page.map.parse());
    assert.equal(page.select.value, 'none');
    assert.deepEqual(page.labels(), ['Brand-new']);
    page.tabs.children[1].click();
    assert.deepEqual(page.labels(), ['VPN-интерфейс · wg0']);
    page.select.value = 'net:wg0';
    assert.notEqual(page.fields.pressed.validate('main', 'restart'), true);
    page.set('');
    await page.refresh();
    assert.equal(page.select.disabled, true);
    page.set('init:newly-installed');
    await page.refresh();
    assert.deepEqual(page.labels(), ['Newly-installed']);
    assert.equal(page.select.disabled, false);
    const conflict = await render('en', 'conflict\npw2\n', 'pw2');
    await assert.rejects(conflict.map.parse());
    console.log('Dynamic LuCI view test (mock): OK');
})().catch(err => {console.error(err); process.exitCode = 1;});
