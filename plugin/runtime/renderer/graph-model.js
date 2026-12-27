'use strict';
let graphNodes = {};
let graphEdges = [];
let graphSize = { width: 940, height: 440 };
function setGraphData(data) {
    graphNodes = {};
    graphEdges = [];
    const nodes = data?.nodes || [];
    const ids = nodes.map((node) => node.id), edges = data?.edges || [];
    // Collapse strongly connected components before ranking: cycles never recurse forever.
    const adjacency = new Map(ids.map((id) => [id, []]));
    edges.forEach((edge) => adjacency.get(edge.from)?.push(edge.to));
    const index = new Map(), low = new Map();
    const stack = [], active = new Set(), components = [];
    function visit(id) {
        index.set(id, index.size);
        low.set(id, index.get(id));
        stack.push(id);
        active.add(id);
        for (const next of adjacency.get(id) || []) {
            if (!index.has(next)) {
                visit(next);
                low.set(id, Math.min(low.get(id), low.get(next)));
            }
            else if (active.has(next))
                low.set(id, Math.min(low.get(id), index.get(next)));
        }
        if (low.get(id) === index.get(id)) {
            const component = [];
            let next;
            do {
                next = stack.pop();
                active.delete(next);
                component.push(next);
            } while (next !== id);
            components.push(component);
        }
    }
    ids.forEach((id) => {
        if (!index.has(id))
            visit(id);
    });
    const group = new Map();
    components.forEach((members, i) => members.forEach((id) => group.set(id, i)));
    const ranks = components.map(() => 0);
    // Tarjan emits sinks first. Reverse order propagates longest paths in one pass.
    for (let from = components.length - 1; from >= 0; from--) {
        for (const id of components[from])
            for (const next of adjacency.get(id)) {
                const to = group.get(next);
                if (from !== to)
                    ranks[to] = Math.max(ranks[to], ranks[from] + 1);
            }
    }
    const incoming = new Map(ids.map(id => [id, []]));
    for (const { from, to } of edges)
        if (group.get(from) !== group.get(to))
            incoming.get(to).push(from);
    const layers = [];
    ids.forEach((id) => {
        const rank = ranks[group.get(id)];
        (layers[rank] ||= []).push(id);
    });
    // Stable barycentric ordering brings related modules closer without shuffling ties.
    const positions = new Map();
    for (const layer of layers) {
        const centers = new Map();
        for (const id of layer) {
            const parents = incoming.get(id);
            centers.set(id, parents.length ? parents.reduce((sum, p) => sum + positions.get(p), 0) / parents.length : 0.5);
        }
        layer.sort((a, b) => centers.get(a) - centers.get(b));
        layer.forEach((id, i) => positions.set(id, (i + 0.5) / layer.length));
    }
    const byId = new Map(nodes.map(node => [node.id, node]));
    const width = Math.max(310, ...layers.map((layer) => layer.length * 300 + 10));
    layers.forEach((layer, rank) => layer.forEach((id, column) => {
        graphNodes[id] = {
            ...byId.get(id),
            layer: rank,
            x: (width - layer.length * 300) / 2 + column * 300 + 45,
            y: 80 + rank * 210
        };
    }));
    let outerLane = 0;
    graphEdges = edges.map((edge, i) => {
        const a = graphNodes[edge.from], b = graphNodes[edge.to];
        const x1 = a.x + 105, y1 = a.y + 96, x2 = b.x + 105, y2 = b.y;
        if (a.layer === b.layer) {
            // Opposite directions use separate sides; self-edges remain visible.
            const top = a.x <= b.x, y = top ? a.y : a.y + 96;
            const lane = y + (top ? -1 : 1) * (30 + (i % 3) * 12);
            const start = x1 - 24, end = x2 + 24;
            return {
                ...edge,
                path: `M${start} ${y} C${start} ${lane} ${end} ${lane} ${end} ${y}`,
                x: (start + end) / 2,
                y: lane
            };
        }
        if (b.layer > a.layer + 1) {
            const lane = width + 24 + outerLane++ * 18;
            return {
                ...edge,
                path: `M${x1} ${y1} V${y1 + 62} H${lane} V${y2 - 62} H${x2} V${y2}`,
                x: lane,
                y: (y1 + y2) / 2
            };
        }
        return {
            ...edge,
            path: `M${x1} ${y1} C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`,
            x: (x1 + x2) / 2,
            y: (y1 + y2) / 2 - 8
        };
    });
    graphSize = {
        width: width + (outerLane ? 48 + outerLane * 18 : 0),
        height: Math.max(260, layers.length * 210 + 40)
    };
}
function graphReach(selected, direction, edges = graphEdges) {
    const nodes = new Set([selected]), links = new Set();
    if (direction === 'all')
        return { nodes: new Set(Object.keys(graphNodes)), links: new Set(edges.map((_, i) => i)) };
    const queue = [selected];
    while (queue.length) {
        const id = queue.shift();
        edges.forEach((edge, i) => {
            const from = direction === 'upstream' ? edge.to : edge.from;
            const to = direction === 'upstream' ? edge.from : edge.to;
            if (from !== id)
                return;
            links.add(i);
            if (!nodes.has(to)) {
                nodes.add(to);
                queue.push(to);
            }
        });
    }
    return { nodes, links };
}
function graphFit(width, height, bounds = graphSize) {
    const scale = Math.max(0.05, Math.min(1.25, (width - 24) / bounds.width, (height - 24) / bounds.height));
    return { scale, x: (width - bounds.width * scale) / 2, y: (height - bounds.height * scale) / 2 };
}
function graphZoom(view, factor, x, y) {
    const scale = Math.max(0.05, Math.min(2, view.scale * factor));
    const ratio = scale / view.scale;
    return { scale, x: x - (x - view.x) * ratio, y: y - (y - view.y) * ratio };
}
// Pure topology: column zero is reserved for the first-parent chain.
function historyLanes(commits, main) {
    const pending = new Map(), occupied = new Set();
    const columns = [];
    let extent = 0;
    function free() {
        for (let i = 1; i <= 63; i++) {
            const lane = Math.ceil(i / 2) * (i % 2 ? 1 : -1);
            if (!occupied.has(lane))
                return lane;
        }
        throw Error('Lane display limit');
    }
    for (const { sha, parents } of commits) {
        const lane = main.has(sha) ? 0 : pending.get(sha) ?? free();
        pending.delete(sha);
        occupied.delete(lane);
        columns.push(lane);
        extent = Math.max(extent, Math.abs(lane));
        parents.forEach((parent, index) => {
            if (main.has(parent) || pending.has(parent))
                return;
            const next = index === 0 && lane !== 0 ? lane : free();
            pending.set(parent, next);
            occupied.add(next);
            extent = Math.max(extent, Math.abs(next));
        });
    }
    return { columns, pending, extent };
}
