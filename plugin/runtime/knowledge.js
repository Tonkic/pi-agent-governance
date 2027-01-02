"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.knowledge = knowledge;
const node_path_1 = require("node:path");
const engineering_1 = require("./engineering");
const { documents } = require('./documents');
// Read only the routing subset of V3 YAML. Never evaluate MDX, tags or includes.
function routing(content) {
    const lines = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content.slice(0, 8192))?.[1].split(/\r?\n/) ?? [];
    const paths = [], requires = [];
    let section = '', target;
    function add(raw) {
        const value = raw.trim().replace(/^(['"])(.*)\1$/, '$2');
        if (value && value.length <= 240 && !value.includes('..') && !value.includes('\\'))
            target?.push(value);
    }
    for (const line of lines) {
        if (!line.trim() || /^\s*#/.test(line))
            continue;
        if (/^\S/.test(line)) {
            section = line.trim();
            target = undefined;
            continue;
        }
        const key = /^  (paths|requires):\s*(.*)$/.exec(line);
        if (key) {
            target = section === 'code:' && key[1] === 'paths' ? paths : section === 'relations:' && key[1] === 'requires' ? requires : undefined;
            if (key[2].startsWith('[') && key[2].endsWith(']'))
                key[2].slice(1, -1).split(',').forEach(add);
        }
        else if (/^    - /.test(line))
            add(line.slice(6));
        else
            target = undefined;
    }
    return { paths, requires };
}
async function knowledge(root) {
    const inventory = await documents(root, { action: 'list' });
    const topics = new Map();
    let bytes = 0;
    for (const item of inventory.files) {
        if (!item.path.startsWith('llmdoc/'))
            continue;
        bytes += item.bytes;
        if (bytes > 4 * 1024 * 1024)
            throw Error('Knowledge inventory exceeds 4 MiB');
        const doc = await documents(root, { action: 'read', path: item.path });
        topics.set(item.path.slice(7), routing(doc.content));
    }
    return (files) => {
        const inputs = (0, engineering_1.list)(files), result = new Set(), visiting = new Set();
        function visit(key) {
            const id = key.replace(/^llmdoc\//, '');
            const row = topics.get(id);
            if (!row || visiting.has(id))
                throw Error('Missing or cyclic knowledge prerequisite');
            if (result.has(id))
                return;
            visiting.add(id);
            row.requires.forEach(visit);
            visiting.delete(id);
            result.add(id);
        }
        for (const [id, row] of topics) {
            if (inputs.some(file => file === 'llmdoc/' + id || row.paths.some(pattern => pattern === file ||
                (typeof node_path_1.posix.matchesGlob === 'function' && node_path_1.posix.matchesGlob(file, pattern)))))
                visit(id);
        }
        return [...result].map(id => 'llmdoc/' + id);
    };
}
