"use strict";
// All views consume the same read-only project snapshot. No host session APIs here.
const superView = (() => {
    const pages = { overview: '项目总览', requirements: '需求', dag: '工程 DAG', 'board-section': '任务看板', team: 'AI 团队', architecture: '项目架构', history: '开发记录', 'git-section': 'Git', 'documents-section': '项目文档' };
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
            el('h3', side, arch ? '能力与依赖' : '任务书与交付');
            el('p', side, arch ? '选择模块查看跨区依赖、代码与关联工作。' : '选择任务查看上下游和每一次执行记录。');
            return;
        }
        el('h3', side, (t.code ? t.code + ' · ' : '') + t.title);
        el('p', side, t.description);
        const links = (label, rows, where) => {
            if (!rows.length)
                return;
            el('small', side, label);
            const group = el('div', side, '', 'sa-links');
            for (const row of rows)
                btn(group, row.code || row.title, () => { filter = ''; jump(where, row.id); }).title = row.title;
        };
        const related = arch ? p.tasks.filter(x => !x.worktree && x.modules.includes(t.id)) : [t];
        links('关联需求', p.requirements.filter(r => related.some(x => x.requirement === r.id) || arch && !r.worktree && r.modules.includes(t.id)), 'requirements');
        links('全部上游', connected(t.id, items, arch), arch ? 'architecture' : 'dag');
        links('全部下游', connected(t.id, items, !arch), arch ? 'architecture' : 'dag');
        if (arch) {
            line(side, '名词解释', t.term);
            line(side, '实现状态', kinds[t.kind]);
            links('工程任务', related, 'dag');
            for (const f of t.files)
                line(side, f, p.stale?.includes(f) ? '来源已变动' : p.fingerprints?.[f] ?? '未核验');
        }
        else {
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
            if (!t.worktree)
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
        else
            btn(tools, '核对源码指纹', () => void update(true));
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
            ['业务层', '抽象层', '具体接口实现层'].forEach((title, i) => { const lane = el('div', stage, title, 'sa-lane'); lane.dataset.layer = String(i); place(lane, 0, 26 + i * 168, width, 114); });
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
        function fit() { const z = Math.min(1, (viewport.clientWidth - 24) / Math.max(1, width), (viewport.clientHeight - 24) / height); camera = { z: Math.max(.08, z), x: 12, y: 12 }; apply(); }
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
        if (arch) {
            const d = el('details', root, '', 'sa-record');
            el('summary', d, '源码分析与设计证据');
            const source = projectSnapshot.architecture;
            line(d, '分析范围', source?.source);
            line(d, '分层指纹', p.sourcesChecked ? p.stale.join('、') || '已核对，无变动' : '未核对');
            for (const n of source?.nodes || [])
                line(d, n.title, n.files);
            for (const edge of source?.edges || [])
                line(d, edge.from + ' → ' + edge.to, edge.label);
        }
    }
    function source(p, row) { return p.worktrees?.find(w => w.key === (row.worktree || 'local'))?.label || ''; }
    function render() {
        const p = projectSnapshot?.engineering;
        const current = location.hash.slice(1), next = Object.hasOwn(pages, current) ? current : 'overview';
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
            selected = filter = q = '';
            camera = null;
            epoch++;
        }
        if (next !== page) {
            camera = null;
            page = next;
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
        if (root.hidden)
            return;
        const tasks = p.tasks, reqs = [...p.requirements].sort((a, b) => Number(a.status === 'delivered') - Number(b.status === 'delivered'));
        const shared = p.worktrees?.length > 1;
        for (const warning of p.warnings || [])
            el('p', root, warning, 'sa-sub');
        if (filter && !reqs.some(r => r.id === filter)) {
            filter = selected = '';
            camera = null;
        }
        const taskRow = (host, t) => { const row = btn(host, `${t.code}  ${t.title}`, () => { filter = ''; jump('dag', t.id); }, 'sa-row'); row.dataset.state = t.status; el('small', row, `${shared ? source(p, t) + ' · ' : ''}${states[t.status]} · ${t.owner || t.role} ${t.reason}`); };
        if (page === 'dag' || page === 'architecture') {
            const ids = new Set(tasks.filter(t => !filter || t.requirement === filter).map(t => t.id));
            for (const id of ids)
                for (const d of tasks.find(t => t.id === id).deps)
                    ids.add(d);
            graph(p, tasks.filter(t => ids.has(t.id)), page === 'architecture');
            return;
        }
        const section = (name, host = root) => { const group = el('section', host, '', 'sa-box'); el('h3', group, name); return group; };
        if (page === 'overview' || page === 'requirements') {
            if (page === 'overview')
                el('p', root, home.split(/[\\/]/).pop() + '  /  ' + tasks.filter(t => t.status === 'accepted').length + ' 项已验收，共 ' + tasks.length + ' 项', 'sa-sub');
            for (const r of reqs) {
                const group = section(`${r.code}　${r.title}`), rows = tasks.filter(t => t.requirement === r.id);
                if (shared)
                    line(group, '来源分支', source(p, r));
                el('p', group, r.summary);
                const count = rows.filter(t => t.status === 'accepted').length;
                const progress = el('progress', group);
                progress.max = rows.length;
                progress.value = count;
                line(group, r.status === 'delivered' ? '已交付' : '执行计划', `${count} / ${rows.length} 项通过验收`);
                if (page === 'requirements') {
                    line(group, '用户原文 · ' + r.source, r.request);
                    line(group, '目标', r.goal);
                    line(group, '范围', r.scope);
                    line(group, '非目标', r.nonGoals);
                    line(group, '验收标准', r.criteria);
                    line(group, '架构分析', r.analysis);
                    for (const t of rows)
                        taskRow(group, t);
                }
                btn(group, '查看工程 DAG →', () => { filter = r.id; jump('dag'); });
                for (const d of p.deliveries.filter(d => d.requirement === r.id))
                    line(group, '交付记录', `${d.summary} · ${d.evidence} · ${d.commit || ''}`);
            }
            if (page === 'overview') {
                const columns = el('div', root, '', 'sa-cards');
                for (const [title, statuses] of [['运行与验证', ['reserved', 'running', 'verifying']], ['可执行', ['ready']], ['阻塞与异常', ['blocked', 'unknown', 'failed']]]) {
                    const group = section(title, columns), rows = tasks.filter(t => statuses.includes(t.status));
                    if (!rows.length)
                        el('p', group, '暂无');
                    for (const t of rows)
                        taskRow(group, t);
                }
                line(root, '需要你决定', tasks.filter(t => t.status === 'blocked' && t.reason.startsWith('决策：')).map(t => t.reason).join('；') || '暂无');
            }
        }
        else if (page === 'board-section') {
            const board = el('div', root, '', 'sa-cards');
            for (const [status, title] of Object.entries(states)) {
                const rows = tasks.filter(t => t.status === status);
                if (!rows.length)
                    continue;
                const group = section(`${title} · ${rows.length}`, board);
                for (const t of rows)
                    taskRow(group, t);
            }
        }
        else if (page === 'team') {
            const active = p.attempts.filter(a => ['reserved', 'running', 'unknown'].includes(a.status));
            for (const a of active.reverse()) {
                const t = tasks.find(t => t.id === a.task), group = section(`${t.role} · ${t.code} ${t.title}`);
                taskRow(group, t);
                attempt(group, a);
            }
            if (!active.length)
                el('p', root, '当前没有执行中的任务。');
            btn(root, '查看历史报告与验收证据 →', () => { q = ''; jump('history'); });
        }
        else if (page === 'history') {
            const input = el('input', root);
            input.type = 'search';
            input.placeholder = '搜索需求、任务、模块、会话、提交或正文';
            input.value = q;
            const list = el('div', root);
            const draw = () => {
                list.replaceChildren();
                const entries = [...p.events, ...p.deliveries.map(d => ({ ...d, op: 'deliver', target: reqs.find(r => r.id === d.requirement)?.code }))];
                for (const event of entries.sort((a, b) => b.at.localeCompare(a.at))) {
                    const t = tasks.find(t => t.code === event.target), r = reqs.find(r => r.id === t?.requirement || r.code === event.target), a = p.attempts.find(a => a.id === event.attempt);
                    if (!JSON.stringify([event, t, r, a]).toLowerCase().includes(q.toLowerCase()))
                        continue;
                    const d = el('details', list, '', 'sa-record');
                    el('summary', d, `${new Date(event.at).toLocaleString()}　${event.target} · ${event.op}　${t?.title || r?.title || ''}`);
                    if (t)
                        taskRow(d, t);
                    if (r) {
                        line(d, '原文', r.request);
                        line(d, '摘要', r.summary);
                        line(d, '分析', r.analysis);
                    }
                    if (event.detail)
                        line(d, '记录', event.detail);
                    if (event.summary)
                        line(d, event.summary, event.evidence);
                    if (a) {
                        line(d, '原任务书', a.input);
                        attempt(d, a);
                    }
                }
                for (const item of p.legacy?.items || [])
                    if (JSON.stringify(item).toLowerCase().includes(q.toLowerCase())) {
                        const d = el('details', list, '', 'sa-record');
                        el('summary', d, '旧版归档 · ' + item.title);
                        line(d, item.id, item.description);
                        if (item.acceptance)
                            line(d, '历史证据', item.acceptance.evidence);
                    }
            };
            input.oninput = () => { q = input.value; draw(); };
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
