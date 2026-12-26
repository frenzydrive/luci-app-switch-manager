// Exercise the real DOM select with a stub for LuCI's form and RPC calls.
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const source = fs.readFileSync('root/www/luci-static/resources/view/switch-manager.js', 'utf8');

async function run(source) {
    const E = (tag, attrs, children = []) => {
        const node = document.createElement(tag);
        for (const key in attrs) node.setAttribute(key, attrs[key]);
        node.append(...children);
        return node;
    };
    const polls = {};
    let map;
    class FormMap {
        constructor() { map = this; }
        section() {
            return { option(type, key) {
                const f = {
                    value() {}, depends() {},
                    renderWidget() { return E('div', {}, [E('select', {})]); },
                    formvalue() { return key === 'enabled' ? '1' : document.querySelector('select').value; }
                };
                if (key === 'target') map.field = f;
                return f;
            }};
        }
        async render() { return E('div', {}, [await this.field.renderWidget('main', 1, 'init:tachyon')]); }
        async parse() { return true; }
    }
    let out = 'init:tachyon';
    const app = new Function('view','form','uci','fs','poll','E',source)(
        {extend: v => v}, {Map: FormMap}, {load: async () => {}},
        {exec: async (path, args) => ({code: 0, stdout: path.endsWith('-last') ? '' : path.endsWith('-status') ?
            'released ' + (args[1] === 'init:tachyon' ? 'stopped' : 'procd-running') + ' 1 1 1 0 ' + args[1] + ' init:tachyon' : out})},
        {add: (f, n) => { polls[n] = f; }}, E);
    document.body.append(await app.render(await app.load()));
    const select = document.querySelector('select');
    const check = (v, msg) => { if (!v) throw new Error(msg); };
    const rescan = async list => { out = list; await polls[10](); };
    check(select.value === 'init:tachyon', 'initial target');
    await polls[3]();
    check(document.getElementById('sm-selected').textContent === 'Остановлено', 'live state');
    await rescan('init:tachyon init:never-seen net:wg0');
    check(select.value === 'init:tachyon', 'choice preserved');
    check(document.querySelectorAll('option:not([hidden])').length === 2, 'application list');
    select.value = 'init:never-seen';
    select.dispatchEvent(new Event('change', {bubbles: true}));
    await polls[3]();
    check(document.getElementById('sm-selected-title').textContent === 'Never-seen', 'preview title');
    check(document.getElementById('sm-selected').textContent === 'Процесс запущен', 'preview value');
    check(document.getElementById('sm-mode-detail').textContent === 'Tachyon', 'saved binding preserved');
    check(await map.parse(), 'save');
    await rescan('init:tachyon net:wg0');
    check(select.value === 'none', 'target cleared');
    check(await map.parse().catch(() => false) === false, 'stale save blocked');
    document.querySelectorAll('button')[1].click();
    select.value = 'net:wg0';
    check(await map.parse(), 'network choice');
    await rescan('');
    check(select.disabled, 'empty');
    await rescan('init:another');
    check(!select.disabled && select.value === 'none', 'recovery');
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-manager-'));
try {
    const file = path.join(dir, 'test.html');
    fs.writeFileSync(file, `<!doctype html><html lang="ru"><body><script>
    (${run})(${JSON.stringify(source)}).then(() => document.body.textContent = 'PASSED')
        .catch(err => document.body.textContent = 'ERROR ' + err.stack);
    </script></body></html>`);
    const args = ['--headless', '--disable-gpu', '--disable-background-networking',
                  '--user-data-dir=' + dir, '--dump-dom', 'file://' + file];
    const chrome = process.env.CHROME_BIN || 'google-chrome';
    const result = spawnSync(chrome, args, {encoding: 'utf8', timeout: 30000});
    if (result.error) throw result.error;
    if (result.status !== 0 || !result.stdout.includes('<body>PASSED</body>'))
        throw new Error((result.stdout || result.stderr).slice(-2000));
    console.log('Chrome DOM test: OK');
} finally {
    fs.rmSync(dir, {recursive: true, force: true});
}
