"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.WorkspaceStore = void 0;
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:timers/promises");
// In-process ordering only. The exclusive file remains authoritative across hosts.
const readers = new Map();
class WorkspaceStore {
    root;
    expected;
    constructor(root) { this.root = path.resolve(root); }
    async safe(rel) {
        if (!rel || typeof rel !== 'string' || rel.includes('\\') || rel.includes(':') || path.isAbsolute(rel))
            throw Error('Invalid relative path');
        const parts = rel.split('/');
        if (parts.some(p => !p || p === '.' || p === '..' ||
            /^(\.git|\.ssh|\.aws|\.env.*|node_modules|\.npmrc|\.netrc|.*\.(pem|key|p12|pfx))$/i.test(p)))
            throw Error('Unsafe path');
        let current = this.root;
        for (const part of parts) {
            current = path.join(current, part);
            try {
                if ((await fs.lstat(current)).isSymbolicLink())
                    throw Error('Symlinks are not allowed');
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
            }
        }
        return current;
    }
    async read(rel) {
        const file = await this.safe(rel);
        if ((await fs.stat(file)).size > 1024 * 1024)
            throw Error('File exceeds 1 MiB');
        return fs.readFile(file, 'utf8');
    }
    async write(rel, text, exclusive = false) {
        const file = await this.safe(rel);
        await fs.mkdir(path.dirname(file), { recursive: true });
        if (exclusive)
            return fs.writeFile(file, text, { flag: 'wx' });
        const temp = `${file}.${(0, node_crypto_1.randomUUID)()}.tmp`;
        try {
            await fs.writeFile(temp, text, { flag: 'wx' });
            await fs.rename(temp, file);
        }
        finally {
            await fs.rm(temp, { force: true });
        }
    }
    locked(operation) {
        return this.transaction(operation, false);
    }
    async query(operation) {
        const key = process.platform === 'win32' ? this.root.toLowerCase() : this.root;
        const previous = readers.get(key) ?? Promise.resolve();
        const result = previous.then(() => this.transaction(operation, true));
        const tail = result.then(() => { }, () => { });
        readers.set(key, tail);
        try {
            return await result;
        }
        finally {
            if (readers.get(key) === tail)
                readers.delete(key);
        }
    }
    async acquire(lock, wait) {
        // Retry acquisition only, never replay a callback or remove a foreign lock.
        for (let n = 0;; n++) {
            try {
                return await fs.open(lock, 'wx');
            }
            catch (error) {
                if (error.code !== 'EEXIST')
                    throw error;
                if (!wait || n === 6)
                    throw Error('Governance busy; if a process crashed, inspect then remove .governance.lock');
                await (0, promises_1.setTimeout)(4 * 2 ** n);
            }
        }
    }
    async transaction(operation, wait) {
        const lock = await this.safe('.governance.lock');
        const handle = await this.acquire(lock, wait);
        try {
            try {
                this.expected = await this.read('STATE.json');
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
                this.expected = undefined;
            }
            return await operation();
        }
        finally {
            this.expected = undefined;
            await handle.close();
            await fs.unlink(lock);
        }
    }
}
exports.WorkspaceStore = WorkspaceStore;
