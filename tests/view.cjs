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
                    value() {},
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
    let live = 'released stopped';
    const fs = { exec: async path => path.endsWith('-last') ? last :
        {code: 0, stdout: path.endsWith('-status') ? live : list} };
    const uci = {load: async () => ({})};
    const view = new Function('document','form','fs','uci','view','poll','E',source)(
        {documentElement: {lang}}, {Map}, fs, uci, {extend: v => v}, {add: (f, n) => { polls[n] = f; }}, el
    );
    const tree = await view.render(await view.load());
    assert.equal(fields.enabled.default, '0');
    fields.enabled.current = '1';
    const select = fields.target.select;
    return {
        fields, map, select, tabs: tree.children[1].children[0].children[0],
        live: async state => {
            live = state;
            await polls[3]();
            return tree.children[0].children.slice(1).map(node => node.textContent);
        },
        event: async state => {
            last = state;
            await polls[3]();
            return tree.children[2].children[1].textContent;
        },
        set: next => { list = next; },
        refresh: polls[10],
        labels: () => select.children.filter(c => !c.hidden).map(c => c.children[0])
    };
}
(async () => {
    const page = await render('ru', 'init:tachyon\nnet:wg0\n', 'init:gone');
    assert.equal(page.fields.boot_sync.default, '0');
    assert.deepEqual(await page.live('pressed running'), ['ON', 'Tachyon Core · работает']);
    assert.deepEqual(await page.live('released stopped'), ['OFF', 'Tachyon Core · остановлено']);
    assert.deepEqual(await page.live('unknown na'), ['Неизвестно', '']);
    assert.deepEqual(page.labels(), ['Tachyon']);
    assert.equal(await page.event({code: 0, stdout: ''}), 'Событий пока нет');
    assert.equal(await page.event({code: 1}), 'Не удалось прочитать последнее событие');
    assert.equal(await page.event({code: 0, stdout: 'released ok init:tachyon stop'}), 'released ok init:tachyon stop');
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
