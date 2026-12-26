/**
 * G-switch：op:switch **读面部语义**门 —— 断言报告里的数字，不只断言"调得通"。
 *
 * 为什么要这道门（2026-12-26 教训）：
 *   `op-probe` 的 13 op 抽真调用**对旧代码也返回 PASS** —— 因为它只断言
 *   "op 能调通、不抛错、不空文本"，不断言"报告得对"。
 *   而 switch 那次真故障恰好是：**op 调得通、文案可读，但数字全是 0**
 *   （`可见 0 个` / `关着 0 个` / `=unknown`），于是"关不掉 pwsh"。
 *   ⇒ 报告型 op 的门必须断言**报告里的具体数字与状态词**。
 *
 * 三层判据（缺一层就会假绿）：
 *   ① 源码指纹：读 tool-switch.js 源文本，必须走宿主真 API `tools.visible(`，
 *      且不许残留 `return tools.view(` 这种硬调（本轮 bug 的指纹）。
 *   ② 行为语义：用**照抄宿主 dsh-tools 真签名**的假 tools 驱动 list/off/on，
 *      断言「可见 N 个」N>0、无 `=unknown`、off 后「关着 1 个」、on 后恢复。
 *   ③ 反向对照：内联一段旧版 viewOf，证明它在同一宿主形状下**必然**返回 undefined
 *      ⇒ 若有人把 ① 的写法退回去，② 必挂。防"门空转"。
 *
 * 跑法：node <本文件> [--pkg <包根>]
 *   默认扫开发区 overlay/；`--pkg releases/1.0.0` 扫成品；
 *   `--dir <装机槽>` 直接扫一个已装的槽（install-slot 之后复核用）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.dirname(path.dirname(HERE));

function argOf(flag) {
    const i = process.argv.indexOf(flag);
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

/** 被测包的根目录（往里找 platform/tool-switch.js）。 */
const TARGET = (() => {
    const dir = argOf('--dir');
    if (dir) return path.resolve(dir);
    const pkg = argOf('--pkg');
    if (pkg) return path.resolve(PKG_ROOT, pkg);
    if (fs.existsSync(path.join(PKG_ROOT, 'releases', '1.0.0'))) return path.join(PKG_ROOT, 'releases', '1.0.0');
    return PKG_ROOT;
})();

/**
 * 三种布局都要认（否则"开发区"这一档会假红）：
 *   · 开发区根        → `<pkg>/overlay/platform/tool-switch.js`（源在 overlay/ 下）
 *   · releases/1.0.0  → `<pkg>/platform/tool-switch.js`（装配后 overlay 已摊平）
 *   · 装机槽 / --dir  → `<dir>/platform/tool-switch.js`
 */
const SRC = ['overlay/platform/tool-switch.js', 'platform/tool-switch.js']
    .map((rel) => path.join(TARGET, rel))
    .find((p) => fs.existsSync(p));
if (SRC === undefined) {
    console.log(`G-SWITCH_SUMMARY total=0 failed=1 status=FAIL`);
    console.log(`在 ${TARGET} 下找不到 overlay/platform/tool-switch.js 或 platform/tool-switch.js`);
    process.exitCode = 1;
    process.exit();
}

const TMP = path.join(PKG_ROOT, 'Temp', `switch-semantics-${Date.now()}`);
fs.mkdirSync(TMP, { recursive: true });
let cleaned = false;
function cleanupTmp() {
    if (cleaned) return;
    cleaned = true;
    try { fs.rmSync(TMP, { recursive: true, force: true }); }
    catch (e) { console.log(`  ⚠ 临时目录没删掉（不影响结论，请手工清）：${TMP} — ${e.message}`); }
}

let pass = 0;
const failed = [];
function ok(m) { pass++; console.log(`  ✓ ${m}`); }
function no(m, d) { failed.push(`${m} — ${d}`); console.log(`  ✗ ${m} — ${d}`); }

console.log(`G-switch 读面部语义门：${SRC}\n`);

/**
 * 照抄宿主 dsh-tools 的公开面：**有 restrict/visible/names，没有 view、没有 modeFor**。
 * 这是本轮根因的形状 —— 谁再用 tools.view() 在这上面必然拿不到。
 */
function makeHostTools(initialNames) {
    const registrations = new Map(initialNames.map((n) => [n, { name: n }]));
    const restrictions = [];
    const layer = () => { const denies = new Set(); restrictions.push(denies); return denies; };
    const admits = (name) => restrictions.every((denies) => !denies.has(name));
    return {
        restrict(filter) {
            const deny = new Set(filter?.deny ?? []);
            const self = layer();
            for (const n of deny) self.add(n);
            return () => { const i = restrictions.indexOf(self); if (i !== -1) restrictions.splice(i, 1); };
        },
        visible() {
            const out = new Map();
            for (const [n, c] of registrations) if (admits(n)) out.set(n, c);
            return out;
        },
        names() {
            return { restrictable: new Set(registrations.keys()), known: new Set(registrations.keys()) };
        },
        // ★ 故意不放 view / modeFor —— 复现宿主真实形状
    };
}

// ═══ ① 源码指纹 ═══
console.log('== ① 源码指纹 ==');
{
    const src = fs.readFileSync(SRC, 'utf8');
    if (/tools\.visible\s*\(/.test(src)) ok('走了宿主真原语 tools.visible(');
    else no('源码没走 tools.visible()', '读面部仍在用不存在的 API');

    if (/tools\.names\s*\(/.test(src)) ok('走了宿主真原语 tools.names(');
    else no('源码没走 tools.names()', 'restrictable/known 来源不明');

    // 硬调形态：`return tools.view(agent)` —— 旧代码的指纹
    if (/return\s+tools\.view\s*\(/.test(src)) no('残留 tools.view() 硬调', '这是 12-26 那个 bug 的原样');
    else ok('无 tools.view() 硬调残留');
}

// ═══ ③ 反向对照（先跑：证明这道门真的会红）═══
console.log('\n== ③ 反向对照：旧写法在同一宿主形状下必挂 ==');
{
    /** 旧代码的 viewOf：硬调不存在的 view()，catch 吞成 undefined。 */
    const oldViewOf = (agent, tools) => {
        try { return tools.view(agent); }
        catch { return undefined; }
    };
    const tools = makeHostTools(['pwsh', 'read', 'write']);
    const got = oldViewOf({ id: 'old' }, tools);
    if (got === undefined) ok('旧写法返回 undefined（正是 12-26 根因：被 catch 吞成"没命中"）');
    else no('旧写法居然拿到了值', String(got));

    // 反向的下游后果：visible 空 ⇒ list 会报 0 个
    const visible = got?.visible instanceof Map ? got.visible : new Map();
    if (visible.size === 0) ok('旧写法的下游必然空 ⇒ 旧版 list 必报「可见 0 个」');
    else no('旧写法下游非空', `${visible.size}`);
}

// ═══ ② 行为语义（真驱动被测源码）═══
console.log('\n== ② 行为语义：真跑 list / off / on ==');
const TOOL = 'pwsh';
const OTHER = ['read', 'write'];
try {
    const mod = await import(pathToFileURL(SRC).href);
    const createToolSwitch = mod.createToolSwitch;
    if (typeof createToolSwitch !== 'function') throw new Error('没有导出 createToolSwitch');

    const tools = makeHostTools([TOOL, ...OTHER]);
    const agent = { id: 'gate-agent', ctx: { tools } };
    const sentinel = { id: 'gate-sentinel', ctx: { tools } };   // 第二个 agent，验"全局生效"
    const ctx = {
        get(name) { return name === 'agents' ? { list: () => [agent, sentinel] } : undefined; },
    };
    const sw = createToolSwitch({ ctx, logger: {}, stateFile: path.join(TMP, 'tool-switch.json') });

    // ── 2.1 初始 list：必须看得见工具 ──
    const r1 = String((await sw.list({ agent }))?.text ?? '');
    const visM = /可见 (\d+) 个/.exec(r1);
    if (visM && Number(visM[1]) > 0) ok(`初始 list「可见 ${visM[1]} 个」> 0`);
    else no('初始 list 可见数为 0', r1.split('\n').slice(0, 4).join(' / '));

    if (!/=unknown/.test(r1)) ok('初始 list 无 `=unknown`');
    else no('初始 list 出现 `=unknown`', r1.slice(0, 160));

    if (/开着的（可关）：(?!\(无\))\S/.test(r1)) ok('「开着的（可关）」列出真实工具名');
    else no('「开着的（可关）」为空', '可关清单没算出来');

    // ── 2.2 off：必须真关 ──
    const offR = await sw.off(TOOL, { agent });
    if (String(offR?.text ?? '').includes('已关闭')) ok(`off "${TOOL}" 回「已关闭」`);
    else no('off 没回已关闭', String(offR?.text ?? '').slice(0, 100));

    if (!tools.visible(agent).has(TOOL)) ok(`off 之后 visible 里确实没有 "${TOOL}"`);
    else no('off 之后仍可见', 'restrict 没生效');

    if (!tools.visible(sentinel).has(TOOL)) ok(`off 对第二个会话也生效（全局）`);
    else no('只关了当前会话', '全局腿断了');

    // ── 2.3 off 后 list：数字必须翻过来 ──
    const r2 = String((await sw.list({ agent }))?.text ?? '');
    const offM = /本开关关着 (\d+) 个/.exec(r2);
    if (offM && Number(offM[1]) >= 1) ok(`off 后 list「本开关关着 ${offM[1]} 个」≥ 1`);
    else no('off 后关着数仍为 0', r2.split('\n').slice(0, 4).join(' / '));

    if (!/=unknown/.test(r2)) ok('off 后 list 无 `=unknown`');
    else no('off 后 list 出现 `=unknown`', r2.slice(0, 160));

    // ★ 这就是 op-probe 漏掉的那一格：生效范围必须是真数字
    const scopeM = new RegExp(`${TOOL} → (\\d+) 个会话已关`).exec(r2);
    if (scopeM && Number(scopeM[1]) >= 1) ok(`生效范围「${TOOL} → ${scopeM[1]} 个会话已关」≥ 1`);
    else no('生效范围不是真数字', (r2.split('\n').find((l) => l.includes('生效范围')) ?? '(整行缺失)').slice(0, 120));

    // ── 2.4 on：必须能开回来 ──
    const onR = await sw.on(TOOL, { agent });
    if (String(onR?.text ?? '').includes('已打开')) ok(`on "${TOOL}" 回「已打开」`);
    else no('on 没回已打开', String(onR?.text ?? '').slice(0, 100));

    if (tools.visible(agent).has(TOOL)) ok(`on 之后 visible 里又有 "${TOOL}"`);
    else no('on 之后仍不可见', 'disposer 没撤销');
}
catch (e) {
    no('行为语义跑挂了', `${e?.code ?? ''} ${e?.message ?? e}`);
}

// ═══ 汇总 ═══
cleanupTmp();
console.log('\n' + '─'.repeat(60));
console.log(`G-SWITCH 读面部语义：${pass} 项通过 / 失败 ${failed.length}`);
console.log(`G-SWITCH_SUMMARY total=${pass + failed.length} failed=${failed.length} status=${failed.length ? 'FAIL' : 'PASS'}`);
if (failed.length) {
    console.log('\n失败明细：');
    for (const f of failed) console.log(`  · ${f}`);
    process.exitCode = 1;
}
else console.log('读面部语义全绿 ✅ —— 报告里的数字是真的，不是"调得通"');
