import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

export function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Throwaway directory holding local repositories and bare "remotes". Nothing here touches the network. */
export class Sandbox {
    public readonly base = fs.mkdtempSync(path.join(os.tmpdir(), 'autoscribe-test-'));

    public dir(name: string): string {
        const dir = path.join(this.base, name);
        fs.mkdirSync(dir, { recursive: true });
        return dir;
    }

    public repo(name: string): string {
        const dir = this.dir(name);
        git(dir, 'init', '-b', 'main');
        this.identify(dir);
        return dir;
    }

    public identify(dir: string): void {
        git(dir, 'config', 'user.name', 'Test User');
        git(dir, 'config', 'user.email', 'test@example.com');
    }

    public remote(name: string, branch = 'main'): string {
        const dir = this.dir(`${name}.git`);
        git(dir, 'init', '--bare', '-b', branch);
        return dir;
    }

    public clone(remote: string, name: string): string {
        const dir = path.join(this.base, name);
        git(this.base, 'clone', remote, dir);
        this.identify(dir);
        return dir;
    }

    /** Asynchronous on purpose: rmSync in VS Code's runtime fails on the read-only files Git creates. */
    public async cleanup(): Promise<void> {
        await fs.promises.rm(this.base, { recursive: true, force: true, maxRetries: 5 });
    }
}

export function write(dir: string, file: string, text: string): void {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text, 'utf8');
}

export function read(dir: string, file: string): string {
    return fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
}

export function commit(dir: string, file: string, text: string, message = `add ${file}`): void {
    write(dir, file, text);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-m', message);
}

export function filesIn(repo: string, ref = 'main'): string[] {
    return git(repo, 'ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean);
}

export async function until(condition: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        assert.ok(Date.now() < deadline, `Timed out waiting for: ${what}`);
        await new Promise(resolve => setTimeout(resolve, 25));
    }
}
