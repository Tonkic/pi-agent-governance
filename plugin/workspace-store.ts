import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

// In-process ordering only. The exclusive file remains authoritative across hosts.
const readers = new Map<string, Promise<void>>();

export class WorkspaceStore {
  readonly root: string;
  expected?: string;
  constructor(root: string) { this.root = path.resolve(root); }

  async safe(rel: string): Promise<string> {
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
        if ((await fs.lstat(current)).isSymbolicLink()) throw Error('Symlinks are not allowed');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return current;
  }

  async read(rel: string): Promise<string> {
    const file = await this.safe(rel);
    if ((await fs.stat(file)).size > 1024 * 1024) throw Error('File exceeds 1 MiB');
    return fs.readFile(file, 'utf8');
  }

  async write(rel: string, text: string, exclusive = false): Promise<void> {
    const file = await this.safe(rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (exclusive) return fs.writeFile(file, text, { flag: 'wx' });
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, text, { flag: 'wx' });
      await fs.rename(temp, file);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  locked<T>(operation: () => Promise<T>): Promise<T> {
    return this.transaction(operation, false);
  }

  async query<T>(operation: () => Promise<T>): Promise<T> {
    const key = process.platform === 'win32' ? this.root.toLowerCase() : this.root;
    const previous = readers.get(key) ?? Promise.resolve();
    const result = previous.then(() => this.transaction(operation, true));
    const tail = result.then(() => {}, () => {});
    readers.set(key, tail);
    try { return await result; }
    finally { if (readers.get(key) === tail) readers.delete(key); }
  }

  private async acquire(lock: string, wait: boolean): Promise<fs.FileHandle> {
    // Retry acquisition only, never replay a callback or remove a foreign lock.
    for (let n = 0; ; n++) {
      try { return await fs.open(lock, 'wx'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (!wait || n === 6) throw Error('Governance busy; if a process crashed, inspect then remove .governance.lock');
        await delay(4 * 2 ** n);
      }
    }
  }

  private async transaction<T>(operation: () => Promise<T>, wait: boolean): Promise<T> {
    const lock = await this.safe('.governance.lock');
    const handle = await this.acquire(lock, wait);
    try {
      try { this.expected = await this.read('STATE.json'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        this.expected = undefined;
      }
      return await operation();
    } finally {
      this.expected = undefined;
      await handle.close();
      await fs.unlink(lock);
    }
  }
}
