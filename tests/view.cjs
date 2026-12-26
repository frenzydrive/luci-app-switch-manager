const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync('root/www/luci-static/resources/view/switch-manager.js', 'utf8');
async function render(lang, list) {
    const fields = {};
    const el = (tag, attrs, children = []) => ({tag, children, appendChild(child) { children.push(child); }});
    class Map {
        section() {
            return { option: (type, key) => {
                const f = { opts: {}, value(id, label) { this.opts[id] = label; }, formvalue() { return this.current; } };
                fields[key] = f;
                return f;
            }};
        }
        async render() { return el('div', {}); }
    }
    const fs = { exec: async () => ({code: 0, stdout: list}), read: async () => 'pressed monitor' };
    const uci = {load: async () => ({}), get: () => 'none'};
    const view = new Function('document','form','fs','uci','view','poll','E',source)(
        {documentElement: {lang}}, {Map}, fs, uci, {extend: v => v}, {add: () => {}}, el
    );
    const tree = await view.render(await view.load());
    assert.equal(fields.enabled.default, '0');
    fields.enabled.current = '1';
    assert.notEqual(fields.target.validate('main','none'), true);
    assert.ok(tree.children.length);
    return fields;
}
(async () => {
    const normal = await render('ru', 'pw2\ninit:tachyon\nnet:wg0\n');
    assert.equal(normal.target.opts['init:tachyon'], 'Служба · tachyon');
    assert.equal(normal.target.validate('main','pw2'), true);
    normal.target.current = 'net:wg0';
    assert.notEqual(normal.pressed.validate('main','restart'), true);
    const conflict = await render('en', 'conflict\npw2\n');
    assert.notEqual(conflict.target.validate('main','pw2'), true);
    console.log('LuCI view smoke test (mock): OK');
})().catch(err => {console.error(err); process.exitCode = 1;});
