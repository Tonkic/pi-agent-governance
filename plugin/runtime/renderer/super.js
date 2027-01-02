"use strict";
// All views consume the same read-only project snapshot. No host session APIs here.
const superView = (() => {
    const pages = { overview: '项目总览', dag: '工程 DAG', architecture: '项目架构', history: '开发记录', 'documents-section': '项目文档', 'git-section': 'Git' };
    const states = { pending: '待开发', ready: '已就绪', reserved: '派发中', running: '执行中', verifying: '待验证', blocked: '被阻塞', unknown: '待核对', failed: '待返工', accepted: '已完成', cancelled: '已取消' };
    const kinds = { actual: '现状', target: '目标', candidate: '候选' };
    function el(tag, parent, value = '', cls = '') {
        const node = document.createElement(tag);
        node.className = cls;
        node.textContent = value;
        parent.append(node);
        return node;
    }
    function btn(parent, label, click, cls = '') {
        const node = el('button', parent, label, cls);
        node.onclick = click;
        return node;
    }
    const shell = document.querySelector('.app-shell');
    const nav = el('nav', shell, '', 'sa-nav'), root = el('section', shell, '', 'sa-page');
    function mount() {
        if (nav.childElementCount)
            return;
        nav.setAttribute('aria-label', '项目工作台');
        el('b', nav, 'Agent Forge', 'sa-brand').title = t('app');
        for (const [id, label] of Object.entries(pages))
            el('a', nav, label).href = '#' + id;
    }
    shell.prepend(nav);
    document.getElementById('action-panel').after(root);
    nav.hidden = root.hidden = true;
    const line = (parent, key, value) => {
        const row = el('div', parent, '', 'sa-line');
        el('small', row, key);
        el('div', row, Array.isArray(value) ? value.join(' · ') || '—' : String(value ?? '未知'));
    };
    let selected = '', filter = '', page = '', q = '', home = '', epoch = 0, refreshing = false;
    let camera = null;
    const layers = ['业务层', '抽象层', '具体接口实现层'];
    let business = '', panorama = false, flowObserver;
    const jump = (p, id = '') => { selected = id; camera = null; if (location.hash === '#' + p)
        render();
    else
        location.hash = p; };
    function connected(id, items, reverse) {
        const ids = new Set([id]);
        for (const key of ids)
            for (const n of items) {
                if (reverse && n.deps.includes(key))
                    ids.add(n.id);
                if (!reverse && n.id === key)
                    for (const dep of n.deps)
                        ids.add(dep);
            }
        ids.delete(id);
        return items.filter(t => ids.has(t.id));
    }
    function inspect(parent, t, p, arch) {
        const items = arch ? p.nodes : p.tasks;
        const side = el('aside', parent, '', 'sa-inspect');
        if (!t) {
            if (arch) {
                el('h3', side, '业务模块');
                for (const n of items.filter(n => n.layer === 0))
                    btn(side, n.title, () => jump('architecture', n.id), 'sa-row');
                el('small', side, panorama ? '选择节点查看依赖和源码。滚轮缩放，拖动画布。' : '选择节点查看支撑路径。选择接口查看输入、输出和业务问题。');
            }
            else {
                const req = p.requirements.find(r => r.id === filter);
                if (req)
                    requirement(side, req, p);
                const rows = p.tasks.filter(x => !filter || x.requirement === filter);
                el('h3', side, `任务状态 · ${rows.length}`);
                for (const [status, label] of Object.entries(states)) {
                    const group = rows.filter(x => x.status === status);
                    if (!group.length)
                        continue;
                    const box = el('details', side, '', 'sa-group');
                    box.open = !['accepted', 'cancelled'].includes(status);
                    el('summary', box, `${label} · ${group.length}`);
                    for (const row of group)
                        taskRow(box, row, p);
                }
            }
            return;
        }
        if (arch)
            el('small', side, `${layers[t.layer]} · ${kinds[t.kind]}`, 'sa-category');
        el('h3', side, (t.code ? t.code + ' · ' : '') + t.title);
        if (arch && t.contract) {
            const box = el('div', side, '', 'sa-contract');
            el('code', box, t.contract.entry);
            line(box, '接口功能', t.description);
            line(box, '输入', t.contract.input);
            line(box, '输出', t.contract.output);
            line(box, '解决的业务问题', t.contract.problem);
        }
        else
            el('p', side, t.description);
        const links = (label, rows, where) => {
            if (!rows.length)
                return;
            el('small', side, label);
            const group = el('div', side, '', 'sa-links');
            for (const row of rows)
                btn(group, row.code || row.title, () => {
                    if (where === 'requirement') {
                        filter = row.id;
                        jump('dag');
                        return;
                    }
                    filter = '';
                    jump(where, row.id);
                }).title = row.title;
        };
        const matches = (x) => x.worktree === p.reference?.key && x.modules.includes(t.id);
        const related = arch ? p.tasks.filter(matches) : [t];
        links('关联需求', p.requirements.filter(r => related.some(x => x.requirement === r.id) || arch && matches(r)), 'requirement');
        const up = connected(t.id, items, arch), down = connected(t.id, items, !arch);
        if (arch) {
            links('支撑业务', up.filter(n => n.layer === 0), 'architecture');
            links('支撑能力', [...up, ...down].filter(n => n.layer === 1), 'architecture');
            links('具体接口', down.filter(n => n.layer === 2), 'architecture');
            if (t.term && t.term !== t.title)
                line(side, '名词解释', t.term);
            links('工程任务', related, 'dag');
            for (const f of t.files)
                line(side, f, p.reference ? '参考图来源' : p.stale?.includes(f) ? '来源已变动' : p.sourcesChecked ? '已核对' : '未核对');
        }
        else {
            links('全部上游', up, 'dag');
            links('全部下游', down, 'dag');
            if (p.worktrees?.length > 1)
                line(side, '来源分支', source(p, t));
            line(side, '状态', states[t.status]);
            line(side, '负责人', t.owner || t.role);
            line(side, '原因', t.reason || '—');
            line(side, '输入', t.inputs);
            line(side, '写入范围', t.writes.length ? t.writes : '只读');
            line(side, '技术约束', t.constraints);
            line(side, '交付物', t.deliverable);
            line(side, '验收标准', t.criteria);
            if (t.worktree === p.reference?.key)
                links('关联能力', p.nodes.filter(n => t.modules.includes(n.id)), 'architecture');
            for (const a of p.attempts.filter(a => a.task === t.id).reverse())
                attempt(side, a);
        }
        btn(side, '查看开发记录', () => { q = t.code || t.id; jump('history'); });
    }
    function attempt(parent, a) {
        const box = el('article', parent, '', 'sa-record');
        el('strong', box, `${states[a.status]} · ${a.model || a.provider}`);
        line(box, '尝试 / 版本', a.id + ' / ' + a.version);
        if (a.provider === 'subagent')
            line(box, '临时子代理', a.delegationId || '待绑定');
        else
            line(box, '会话', a.sessionId || '主会话');
        if (a.documents?.length)
            line(box, '交接文档', a.documents);
        if (a.messageId)
            line(box, '消息', a.messageId);
        line(box, '开始', new Date(a.started).toLocaleString());
        line(box, '耗时', Math.max(0, Math.floor(((a.ended ? Date.parse(a.ended) : Date.now()) - Date.parse(a.started)) / 1000)) + ' s');
        line(box, 'Token / 费用', `${a.tokens ?? '未知'} / ${a.cost ?? '未知'}`);
        for (const [k, label] of Object.entries({ workspace: '工作区', branch: '分支', commit: '提交', files: '变更', artifacts: '成果', output: '报告', evidence: '证据', error: '失败', verification: '验证', review: '审查' }))
            if (a[k]?.length)
                line(box, label, a[k]);
    }
    // Follow dependencies, not ownership: a business slice includes shared nodes.
    function businessMap(p, tools) {
        const all = p.nodes, roots = all.filter(n => n.layer === 0);
        const slice = roots.find(n => n.id === business);
        let nodes = all;
        if (slice) {
            const chain = [slice, ...connected(slice.id, all, false)];
            if (!selected || chain.some(n => n.id === selected))
                nodes = chain;
        }
        if (nodes === all)
            business = '';
        const picker = el('select', tools);
        picker.setAttribute('aria-label', '业务范围');
        picker.add(new Option('全部业务', ''));
        for (const n of roots)
            picker.add(new Option(n.title, n.id));
        picker.value = business;
        picker.onchange = () => { selected = business = picker.value; render(); };
        btn(tools, '取消选择', () => { selected = ''; highlight(); });
        const grid = el('div', root, '', 'sa-grid sa-map'), scroll = el('div', grid, '', 'sa-flow-scroll');
        const header = el('div', scroll, '', 'sa-flow-head');
        layers.forEach((title, i) => {
            const label = el('div', header, title, 'sa-lane');
            label.dataset.layer = String(i);
            el('span', label, String(nodes.filter(n => n.layer === i).length));
        });
        const stage = el('div', scroll, '', 'sa-stage sa-flow');
        const cards = new Map(), pathIds = new Set();
        for (const group of nodes.filter(n => n.layer === 0)) {
            const row = el('div', stage, '', 'sa-flow-row');
            for (const [layer, title] of layers.entries()) {
                const column = el('div', row, '', 'sa-flow-column');
                column.dataset.layer = String(layer);
                const members = nodes.filter(n => n.layer === layer && (business || n.group === group.id));
                if (members.length)
                    el('small', column, title, 'sa-mobile-label');
                for (const n of members) {
                    const card = btn(column, '', () => {
                        selected = selected === n.id ? '' : n.id;
                        highlight();
                        if (selected && matchMedia('(max-width:900px)').matches)
                            grid.querySelector('.sa-inspect').scrollIntoView({ block: 'nearest' });
                    }, 'sa-flow-card');
                    cards.set(n.id, card);
                    card.dataset.node = n.id;
                    card.dataset.layer = String(layer);
                    card.title = n.description;
                    el('strong', card, n.title);
                    if (n.kind !== 'actual')
                        el('small', card, kinds[n.kind]);
                    if (layer === 0)
                        el('small', card, n.description);
                    if (n.contract)
                        el('code', card, n.contract.entry);
                }
            }
        }
        const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('aria-hidden', 'true');
        stage.append(svg);
        function edges() {
            svg.replaceChildren();
            if (matchMedia('(max-width:700px)').matches)
                return;
            const origin = stage.getBoundingClientRect();
            const boxes = new Map(Array.from(cards, ([key, node]) => [key, node.getBoundingClientRect()]));
            for (const n of nodes)
                for (const id of n.deps) {
                    const a = boxes.get(n.id), b = boxes.get(id);
                    if (!a || !b)
                        continue;
                    const cross = n.group !== nodes.find(d => d.id === id).group, focus = pathIds.has(n.id) && pathIds.has(id);
                    if (cross && !focus && !business)
                        continue;
                    const x = a.right - origin.left, y = a.top + a.height / 2 - origin.top, u = b.left - origin.left - 3, v = b.top + b.height / 2 - origin.top;
                    const path = document.createElementNS(ns, 'path'), mid = (x + u) / 2;
                    path.setAttribute('d', `M${x} ${y} C${mid} ${y} ${mid} ${v} ${u} ${v} m-5 -4 l5 4 -5 4`);
                    if (cross)
                        path.dataset.cross = 'true';
                    if (focus)
                        path.classList.add('sa-focus');
                    svg.append(path);
                }
        }
        function highlight() {
            const current = nodes.find(n => n.id === selected);
            pathIds.clear();
            if (current)
                for (const n of [current, ...connected(selected, all, true), ...connected(selected, all, false)])
                    pathIds.add(n.id);
            for (const [id, card] of cards) {
                card.setAttribute('aria-pressed', String(selected === id));
                card.toggleAttribute('data-linked', pathIds.has(id));
            }
            grid.querySelector('.sa-inspect')?.remove();
            inspect(grid, current, p, true);
            edges();
        }
        flowObserver = new ResizeObserver(edges);
        flowObserver.observe(stage);
        highlight();
        const card = cards.get(selected);
        if (card && !business)
            scroll.scrollTop = card.getBoundingClientRect().top - scroll.getBoundingClientRect().top - scroll.clientHeight / 3;
    }
    function architectureEvidence(p) {
        const d = el('details', root, '', 'sa-record');
        el('summary', d, '当前工作树 · 源码分析与设计证据');
        const source = projectSnapshot.architecture;
        line(d, '分析范围', source?.source);
        if (!p.reference)
            line(d, '分层指纹', p.sourcesChecked ? p.stale.join('、') || '已核对，无变动' : '未核对');
        for (const n of source?.nodes || [])
            line(d, n.title, n.files);
        for (const edge of source?.edges || [])
            line(d, edge.from + ' → ' + edge.to, edge.label);
    }
    function graph(p, tasks, arch) {
        const tools = el('div', root, '', 'sa-tools');
        if (!arch) {
            const picker = el('select', tools);
            picker.setAttribute('aria-label', '需求范围');
            picker.add(new Option('整个项目', ''));
            for (const r of p.requirements)
                picker.add(new Option(`${r.code} · ${r.title}`, r.id));
            picker.value = filter;
            picker.onchange = () => { filter = picker.value; camera = null; selected = ''; render(); };
        }
        else if (p.reference) {
            const badge = el('span', tools, `参考图 · ${p.reference.label}`, 'sa-reference');
            badge.title = '当前工作树尚无分层图，正在查看关联工作树的只读记录。';
            el('small', tools, `${p.nodes.length} 个节点 · 非当前分支基线`);
        }
        else if (p.nodes.length)
            btn(tools, '核对源码指纹', () => void update(true));
        if (arch && p.nodes.length) {
            const toggle = btn(tools, panorama ? '业务视图' : '全景画布', () => { panorama = !panorama; camera = null; render(); });
            toggle.title = panorama ? '按业务阅读三层路径' : '缩放、拖动查看完整关系图';
            if (!panorama) {
                businessMap(p, tools);
                architectureEvidence(p);
                return;
            }
        }
        const grid = el('div', root, '', 'sa-grid'), viewport = el('div', grid, '', 'sa-canvas'), stage = el('div', viewport, '', 'sa-stage');
        const items = arch ? p.nodes : tasks;
        const pos = new Map();
        let width = 0, height = 0;
        const w = arch ? 156 : 202, h = arch ? 86 : 126;
        const place = (node, x, y, sx, sy) => Object.assign(node.style, { left: x + 'px', top: y + 'px', width: sx + 'px', height: sy + 'px' });
        if (arch) {
            let x = 148;
            height = 502;
            for (const group of items.filter(t => t.layer === 0)) {
                const rows = [0, 1, 2].map(l => items.filter(n => n.group === group.id && n.layer === l));
                const span = Math.max(...rows.map(row => row.length)) * 174 + 44;
                const area = el('div', stage, '', 'sa-zone');
                place(area, x, 0, span, height);
                rows.forEach((row, l) => row.forEach((n, i) => pos.set(n.id, { x: x + (span - w) / 2 + (i - (row.length - 1) / 2) * 174, y: 40 + l * 168 })));
                x += span;
            }
            width = x + 12;
            layers.forEach((title, i) => { const lane = el('div', stage, title, 'sa-lane'); lane.dataset.layer = String(i); place(lane, 0, 26 + i * 168, width, 114); });
        }
        else {
            const ids = new Set(tasks.map(t => t.id));
            const layers = p.stages.map(layer => layer.filter(id => ids.has(id))).filter(l => l.length);
            width = layers.length * 282 + 16;
            height = Math.max(1, ...layers.map(l => l.length)) * 154 + 94;
            layers.forEach((layer, i) => {
                place(el('div', stage, `阶段 ${String(i + 1).padStart(2, '0')}  ·  ${layer.length} 项`, 'sa-column'), 22 + 282 * i, 14, w, 28);
                layer.forEach((id, j) => pos.set(id, { x: 22 + 282 * i, y: 54 + 154 * j }));
            });
        }
        if (!items.length)
            el('p', viewport, arch ? '尚无分层分析，未从目录推断业务。' : '暂无任务');
        const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('width', String(width));
        svg.setAttribute('height', String(height));
        stage.append(svg);
        for (const t of items)
            for (const id of t.deps) {
                const from = arch ? t.id : id, to = arch ? id : t.id, a = pos.get(from), b = pos.get(to);
                if (!a || !b)
                    continue;
                const focus = [from, to].includes(selected), cross = arch && t.group !== items.find(n => n.id === id).group;
                if (cross && !focus)
                    continue;
                const x = a.x + (arch ? w / 2 : w), y = a.y + (arch ? h : h / 2), u = b.x + (arch ? w / 2 : 0), v = b.y + (arch ? 0 : h / 2);
                const path = document.createElementNS(ns, 'path');
                const route = arch ? `V${y + 39} H${u} V${v} m-4 -6 l4 6 4 -6` :
                    (u - x > 100 ? `H${x + 26} V${height - 24} H${u - 26} V${v}` : `H${x + 38} V${v}`) + ` H${u} m-6 -4 l6 4 -6 4`;
                path.setAttribute('d', `M${x} ${y} ${route}`);
                path.setAttribute('class', focus ? 'sa-focus' : '');
                if (cross)
                    path.dataset.cross = 'true';
                svg.append(path);
            }
        for (const n of items) {
            const a = pos.get(n.id);
            if (!a)
                continue;
            const card = btn(stage, '', () => { selected = selected === n.id ? '' : n.id; render(); }, 'sa-node');
            place(card, a.x, a.y, w, h);
            card.dataset.node = n.code || n.id;
            card.dataset.state = n.status || '';
            card.dataset.layer = String(n.layer);
            card.setAttribute('aria-pressed', String(selected === n.id));
            el('small', card, arch ? kinds[n.kind] : `${n.code}  ·  ${states[n.status]}`);
            el('strong', card, n.title);
            if (!arch)
                el('span', card, `${n.owner || n.role} · ${n.reason || n.deliverable}`);
            card.title = n.title + '\n' + (n.reason || n.description);
        }
        inspect(grid, items.find(i => i.id === selected), p, arch);
        const scale = el('output', tools);
        function apply() { const { x, y, z } = camera; stage.style.transform = `translate(${x}px,${y}px) scale(${z})`; scale.textContent = Math.round(z * 100) + '%'; }
        function fit() { const z = Math.min(1, (viewport.clientWidth - 24) / Math.max(1, width), (viewport.clientHeight - 24) / height); camera = { z: Math.max(.08, z), x: Math.max(12, (viewport.clientWidth - width * z) / 2), y: Math.max(12, (viewport.clientHeight - height * z) / 2) }; apply(); }
        function zoom(f, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) { const z = Math.max(.08, Math.min(2.5, camera.z * f)); camera = { x: x - (x - camera.x) * z / camera.z, y: y - (y - camera.y) * z / camera.z, z }; apply(); }
        btn(tools, '−', () => zoom(.8));
        btn(tools, '＋', () => zoom(1.25));
        btn(tools, '适应画布', fit);
        btn(tools, '取消选择', () => { selected = ''; render(); });
        viewport.onwheel = e => { e.preventDefault(); const r = viewport.getBoundingClientRect(); zoom(e.deltaY > 0 ? .9 : 1.1, e.clientX - r.left, e.clientY - r.top); };
        viewport.onpointerdown = e => {
            if (e.target.closest('button'))
                return;
            viewport.setPointerCapture(e.pointerId);
            const ox = e.clientX - camera.x, oy = e.clientY - camera.y;
            viewport.onpointermove = m => { if (viewport.hasPointerCapture(m.pointerId)) {
                camera.x = m.clientX - ox;
                camera.y = m.clientY - oy;
                apply();
            } };
        };
        if (camera)
            apply();
        else
            fit();
        if (arch)
            architectureEvidence(p);
    }
    function source(p, row) { return p.worktrees?.find(w => w.key === (row.worktree || 'local'))?.label || ''; }
    const liveStates = ['reserved', 'running', 'unknown'];
    const problemStates = ['failed', 'blocked', 'unknown'];
    const opNames = { plan: '建立需求', reserve: '开始任务', bind: '分配任务', report: '提交报告', review: '验收任务', deliver: '交付需求', architecture: '架构分析', replan: '调整计划', cancel: '取消', block: '阻塞', retry: '重试', unknown: '待核对', reconcile: '核对结果', limits: '调整预算' };
    function taskRow(host, t, p) {
        const row = btn(host, t.title, () => { filter = t.requirement; jump('dag', t.id); }, 'sa-row');
        row.dataset.state = t.status;
        el('small', row, [t.code, states[t.status], t.owner || t.role, t.reason].filter(Boolean).join(' · '));
        row.title = source(p, t);
    }
    function requirement(host, r, p) {
        const box = el('details', host, '', 'sa-group');
        el('summary', box, '需求详情 · ' + r.title);
        for (const [name, value] of Object.entries({ '来源分支': source(p, r), '用户原文': r.request, '摘要': r.summary, '目标': r.goal, '范围': r.scope, '非目标': r.nonGoals, '验收标准': r.criteria, '架构分析': r.analysis }))
            if (value?.length)
                line(box, name, value);
        for (const d of p.deliveries.filter(d => d.requirement === r.id))
            line(box, '交付记录', d.summary);
    }
    function dashboard(p, reqs) {
        const tasks = p.tasks, done = tasks.filter(t => t.status === 'accepted').length;
        const delivered = reqs.filter(r => r.status === 'delivered').length;
        const live = p.attempts.filter(a => liveStates.includes(a.status));
        const problems = tasks.filter(t => problemStates.includes(t.status));
        const percent = tasks.length ? Math.round(done * 100 / tasks.length) : 0;
        const hero = el('section', root, '', 'af-hero');
        const meter = el('div', hero, '', 'af-ring');
        meter.style.setProperty('--pct', percent + '%');
        el('strong', meter, tasks.length ? `${percent}%` : '—');
        el('small', meter, '任务验收率');
        const metrics = el('div', hero, '', 'af-metrics');
        for (const [label, value, hint] of [['需求交付', `${delivered} / ${reqs.length}`, '已交付 / 总需求'], ['任务验收', `${done} / ${tasks.length}`, '已通过 / 总任务'], ['活跃执行', live.length, '主会话与子代理'], ['需要关注', problems.length, '阻塞、返工与待核对']]) {
            const k = el('div', metrics, '', 'af-kpi');
            el('span', k, label);
            el('strong', k, String(value));
            el('small', k, hint);
            if (label === '需要关注' && problems.length)
                k.dataset.alert = 'true';
        }
        const grid = el('div', root, '', 'af-grid');
        function panel(title, cls) { const section = el('section', grid, '', 'af-panel ' + cls); el('h3', section, title); return section; }
        const progress = panel('需求进度', 'af-progress');
        const heading = el('div', progress, '', 'af-head');
        for (const name of ['需求 / 分支', '任务验收', '状态'])
            el('small', heading, name);
        const rows = el('div', progress, '', 'af-scroll');
        for (const r of reqs) {
            const group = tasks.filter(t => t.requirement === r.id), n = group.filter(t => t.status === 'accepted').length;
            const row = btn(rows, '', () => { filter = r.id; jump('dag'); }, 'af-req');
            row.title = `${r.title} · 查看工程 DAG`;
            const title = el('span', row);
            el('b', title, r.title);
            el('small', title, [source(p, r), r.code.split('@')[0]].filter(Boolean).join('  /  '));
            const bar = el('span', row, '', 'af-bar');
            const track = el('progress', bar);
            track.max = group.length || 1;
            track.value = n;
            track.setAttribute('aria-label', r.title + '验收进度');
            el('span', bar, `${n}/${group.length}`);
            const issue = group.some(t => problemStates.includes(t.status));
            const badge = el('span', row, issue ? '需关注' : r.status === 'delivered' ? '已交付' : '进行中', 'af-status');
            badge.dataset.state = issue ? 'blocked' : r.status;
        }
        if (!reqs.length)
            el('p', rows, '暂无工程需求');
        const volume = panel('各分支任务量', 'af-volume');
        const groups = new Map();
        for (const t of tasks) {
            const name = source(p, t) || '当前工作区';
            groups.set(name, (groups.get(name) || 0) + 1);
        }
        const max = Math.max(1, ...groups.values());
        for (const [name, n] of [...groups].sort((a, b) => b[1] - a[1])) {
            const row = el('div', volume, '', 'af-branch');
            el('span', row, name);
            el('b', row, String(n));
            const track = el('div', row);
            el('i', track).style.width = `${n * 100 / max}%`;
        }
        if (!groups.size)
            el('p', volume, '暂无任务');
        const activity = panel('执行动态', 'af-activity');
        const attention = tasks.filter(t => [...liveStates, 'blocked', 'failed', 'verifying'].includes(t.status));
        for (const t of attention) {
            const item = btn(activity, '', () => { filter = t.requirement; jump('dag', t.id); }, 'af-event');
            item.dataset.state = t.status;
            el('strong', item, t.title);
            el('small', item, [states[t.status], t.owner || t.role, t.reason].filter(Boolean).join(' · '));
        }
        if (!attention.length) {
            el('small', activity, '当前无执行或待处理任务');
            for (const d of [...p.deliveries].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3)) {
                const r = reqs.find(r => r.id === d.requirement);
                if (!r)
                    continue;
                const item = btn(activity, '', () => { q = d.commit || r.code; jump('history'); }, 'af-event');
                el('strong', item, r.title);
                el('small', item, '已交付 · ' + new Date(d.at).toLocaleString());
            }
        }
    }
    function render() {
        flowObserver?.disconnect();
        flowObserver = undefined;
        const data = projectSnapshot?.engineering;
        const p = data?.reference ? { ...data, nodes: data.reference.nodes } : data;
        let current = location.hash.slice(1);
        if (p && ['board-section', 'team', 'requirements'].includes(current)) {
            current = current === 'board-section' ? 'dag' : 'overview';
            history.replaceState(null, '', '#' + current);
        }
        const next = Object.hasOwn(pages, current) ? current : 'overview';
        if (!p) {
            nav.hidden = root.hidden = true;
            nav.replaceChildren();
            root.replaceChildren();
            delete document.documentElement.dataset.super;
            return;
        }
        mount();
        if (home !== snapshot.workspace) {
            home = snapshot.workspace;
            selected = filter = q = business = '';
            panorama = false;
            camera = null;
            epoch++;
        }
        if (next !== page) {
            camera = null;
            page = next;
            window.scrollTo(0, 0);
        }
        document.documentElement.dataset.super = 'on';
        nav.hidden = false;
        for (const a of nav.querySelectorAll('a')) {
            if (a.hash === '#' + page)
                a.setAttribute('aria-current', 'page');
            else
                a.removeAttribute('aria-current');
        }
        root.replaceChildren();
        root.hidden = ['git-section', 'documents-section'].includes(page);
        text('page-title', pages[page]);
        root.dataset.page = page;
        if (root.hidden)
            return;
        const tasks = p.tasks, reqs = [...p.requirements].sort((a, b) => Number(a.status === 'delivered') - Number(b.status === 'delivered') || b.updated.localeCompare(a.updated));
        if (page === 'overview')
            el('span', document.getElementById('page-title'), projectLabel(home), 'af-project').title = home;
        for (const warning of p.warnings || [])
            el('p', root, warning, 'sa-sub');
        if (filter && !reqs.some(r => r.id === filter)) {
            filter = selected = '';
            camera = null;
        }
        if (page === 'dag' || page === 'architecture') {
            const ids = new Set(tasks.filter(t => !filter || t.requirement === filter).map(t => t.id));
            for (const id of ids)
                for (const d of tasks.find(t => t.id === id).deps)
                    ids.add(d);
            graph(p, tasks.filter(t => ids.has(t.id)), page === 'architecture');
            return;
        }
        if (page === 'overview')
            dashboard(p, reqs);
        else if (page === 'history') {
            const input = el('input', root);
            input.type = 'search';
            input.placeholder = '搜索需求、任务、模块、会话、提交或正文';
            input.value = q;
            input.setAttribute('aria-label', input.placeholder);
            const list = el('div', root), more = btn(root, '显示更多记录', () => { limit += 20; draw(); }, 'af-more');
            let limit = 20;
            const entries = [...p.events.filter(e => e.op !== 'deliver'), ...p.deliveries.map(d => ({ ...d, op: 'deliver', target: reqs.find(r => r.id === d.requirement)?.code }))].sort((a, b) => b.at.localeCompare(a.at));
            const draw = () => {
                list.replaceChildren();
                let matches = 0;
                for (const event of entries) {
                    const t = tasks.find(t => t.code === event.target), r = reqs.find(r => r.id === t?.requirement || r.code === event.target), a = p.attempts.find(a => a.id === event.attempt);
                    if (!JSON.stringify([event, t, r, a]).toLowerCase().includes(q.toLowerCase()))
                        continue;
                    if (++matches > limit)
                        break;
                    const d = el('details', list, '', 'sa-record');
                    el('summary', d, `${new Date(event.at).toLocaleString()}　${opNames[event.op] || event.op} · ${t?.title || r?.title || event.target}`);
                    if (t)
                        taskRow(d, t, p);
                    if (r)
                        requirement(d, r, p);
                    if (event.detail)
                        line(d, '记录', event.detail);
                    if (event.summary) {
                        line(d, '交付摘要', event.summary);
                        line(d, '验证证据', event.evidence);
                        if (event.commit)
                            line(d, '提交', event.commit);
                    }
                    if (a) {
                        line(d, '原任务书', a.input);
                        attempt(d, a);
                    }
                }
                if (matches <= limit)
                    for (const item of p.legacy?.items || []) {
                        if (!JSON.stringify(item).toLowerCase().includes(q.toLowerCase()))
                            continue;
                        if (++matches > limit)
                            break;
                        const d = el('details', list, '', 'sa-record');
                        el('summary', d, '旧版归档 · ' + item.title);
                        line(d, item.id, item.description);
                        if (item.acceptance)
                            line(d, '历史证据', item.acceptance.evidence);
                    }
                more.hidden = matches <= limit;
                if (!list.childElementCount)
                    el('p', list, '没有匹配的开发记录');
            };
            input.oninput = () => { q = input.value; limit = 20; draw(); };
            draw();
        }
    }
    async function update(checkSources = false) {
        if (!projectSnapshot?.engineering || busy || refreshing || document.hidden)
            return;
        const original = projectSnapshot, owner = epoch;
        refreshing = true;
        try {
            const data = await invoke('governance.project', { checkSources });
            if (owner !== epoch || projectSnapshot !== original || data.workspace !== snapshot?.workspace)
                return;
            if (checkSources || data.engineering?.viewRevision !== original.engineering.viewRevision) {
                projectSnapshot = data;
                highlightNavigation();
            }
        }
        catch (e) {
            if (owner === epoch)
                notify(e.message, true);
        }
        finally {
            refreshing = false;
        }
    }
    window.setInterval(() => void update(), 5000);
    return { render, clear() { epoch++; render(); } };
})();
