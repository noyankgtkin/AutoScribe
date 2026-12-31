import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

/** A hung git process (network, credential prompt) must not block backups forever. */
const GIT_TIMEOUT_MS = 2 * 60 * 1000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const STALE_LOCK_MS = 15 * 60 * 1000;
const PUSH_ATTEMPTS = 2;

export interface GitIdentity {
    name: string;
    email: string;
}

export interface ConnectResult {
    /** `localOnly`: the folder is set up and committed, but GitHub could not be reached yet. */
    status: 'connected' | 'localOnly' | 'failed';
    message: string;
}

export interface SyncOptions {
    message: string;
    push: boolean;
}

export interface SyncResult {
    /**
     * synced: everything is on the remote. local: committed here, push was not requested.
     * pushFailed: safe on this computer, not on the remote. busy: another window is syncing.
     */
    status: 'synced' | 'local' | 'pushFailed' | 'busy' | 'error';
    committed: boolean;
    message: string;
}

export type TokenProvider = () => Promise<string | undefined>;

/**
 * Resolves git from absolute PATH entries. Letting Windows resolve a bare "git" would also
 * search the working directory, so a git.exe placed in the folder would be executed.
 */
export function findGitOnPath(searchPath = process.env.PATH ?? ''): string | undefined {
    const executable = process.platform === 'win32' ? 'git.exe' : 'git';
    return searchPath
        .split(path.delimiter)
        .map(entry => entry.replace(/^"(.*)"$/, '$1'))
        .filter(entry => path.isAbsolute(entry))
        .map(entry => path.join(entry, executable))
        .find(candidate => fs.existsSync(candidate));
}

/** Passed through the environment so the token never shows up in arguments or .git/config. */
export function githubAuthEnv(token: string): NodeJS.ProcessEnv {
    const credentials = Buffer.from(`x-access-token:${token}`).toString('base64');
    return {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${credentials}`
    };
}

/** The same GitHub repository can be addressed over HTTPS or SSH. */
export function sameRemote(a: string, b: string): boolean {
    const normalize = (url: string): string => {
        const trimmed = url.replace(/\/+$/, '').replace(/\.git$/, '');
        const github = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])(.+)$/i.exec(trimmed);
        return github ? `github.com/${github[1].toLowerCase()}` : trimmed;
    };
    return normalize(a) === normalize(b);
}

function errorText(error: any): string {
    const stderr = String(error?.stderr ?? '').trim();
    if (stderr) {
        return stderr;
    }
    return error?.killed ? 'Git did not respond in time.' : error?.message || String(error);
}

export class GitService {
    constructor(
        public readonly root: string,
        private readonly getToken: TokenProvider = async () => undefined
    ) { }

    /** Turns the folder into a notes repository for `remoteUrl` without disturbing any other repository. */
    public async connect(remoteUrl: string, identity?: GitIdentity): Promise<ConnectResult> {
        try {
            if (await this.isRepoRoot()) {
                const origin = await this.tryGit('remote', 'get-url', 'origin');
                if (origin && !sameRemote(origin, remoteUrl)) {
                    return {
                        status: 'failed',
                        message: `This folder is already connected to ${origin}. Choose a different folder for your notes.`
                    };
                }
                if (!origin) {
                    await this.git('remote', 'add', 'origin', remoteUrl);
                }
            } else {
                await this.git('init');
                await this.git('remote', 'add', 'origin', remoteUrl);
                await this.git('symbolic-ref', 'HEAD', `refs/heads/${await this.remoteDefaultBranch()}`);
            }

            if (identity && !(await this.tryGit('config', 'user.email'))) {
                await this.git('config', 'user.name', identity.name);
                await this.git('config', 'user.email', identity.email);
            }
        } catch (error) {
            return { status: 'failed', message: errorText(error) };
        }

        const result = await this.sync({ message: 'Initial notes backup by AutoScribe', push: true });
        if (result.status === 'synced') {
            return { status: 'connected', message: 'Notes folder is connected to GitHub.' };
        }
        return { status: result.status === 'pushFailed' ? 'localOnly' : 'failed', message: result.message };
    }

    /** Commits local changes and, when `push` is set, exchanges commits with the remote. */
    public async sync(options: SyncOptions): Promise<SyncResult> {
        let committed = false;
        let lock: string | undefined;
        try {
            if (!(await this.isRepoRoot())) {
                return { status: 'error', committed, message: 'The notes folder is not a Git repository of its own. Run AutoScribe setup.' };
            }
            const gitDir = await this.git('rev-parse', '--absolute-git-dir');
            lock = this.acquireLock(gitDir);
            if (!lock) {
                return { status: 'busy', committed, message: 'Another window is backing up the notes.' };
            }

            const obstacle = await this.findObstacle(gitDir);
            if (obstacle) {
                throw new Error(obstacle);
            }

            if (await this.git('status', '--porcelain')) {
                await this.git('add', '-A');
                if (await this.git('diff', '--cached', '--name-only')) {
                    await this.git('commit', '-m', options.message);
                    committed = true;
                }
            }
        } catch (error) {
            this.releaseLock(lock);
            return { status: 'error', committed, message: errorText(error) };
        }

        try {
            if (!options.push) {
                return { status: 'local', committed, message: 'Saved on this computer.' };
            }
            await this.exchangeWithRemote(gitDirOf(lock));
            return { status: 'synced', committed, message: 'Saved on this computer and on GitHub.' };
        } catch (error) {
            return { status: 'pushFailed', committed, message: errorText(error) };
        } finally {
            this.releaseLock(lock);
        }
    }

    private async exchangeWithRemote(gitDir: string): Promise<void> {
        const branch = await this.git('symbolic-ref', '--short', 'HEAD');
        const auth = await this.authEnv();
        for (let attempt = 1; ; attempt++) {
            await this.run(['fetch', 'origin'], auth);
            const remoteRef = `refs/remotes/origin/${branch}`;
            const remoteExists = await this.tryGit('rev-parse', '--verify', '--quiet', remoteRef);
            const hasCommits = await this.tryGit('rev-parse', '--verify', '--quiet', 'HEAD');

            if (remoteExists && (!hasCommits || await this.count(`HEAD..${remoteRef}`) > 0)) {
                await this.merge(remoteRef, gitDir);
            } else if (!hasCommits) {
                return;
            }
            if (remoteExists && await this.count(`${remoteRef}..HEAD`) === 0) {
                return;
            }

            try {
                await this.run(['push', '-u', 'origin', 'HEAD'], auth);
                return;
            } catch (error) {
                // Another computer may have pushed between our fetch and push.
                if (attempt >= PUSH_ATTEMPTS) {
                    throw error;
                }
            }
        }
    }

    private async merge(remoteRef: string, gitDir: string): Promise<void> {
        try {
            // Without rename detection every conflict is about a single path, so both versions can be kept.
            await this.git('-c', 'merge.renames=false', 'merge', '--no-edit', '--allow-unrelated-histories', remoteRef);
        } catch (error) {
            if (!fs.existsSync(path.join(gitDir, 'MERGE_HEAD'))) {
                throw error;
            }
            try {
                await this.keepBothVersions();
            } catch (resolveError) {
                await this.tryGit('merge', '--abort');
                throw resolveError;
            }
        }
    }

    private async keepBothVersions(): Promise<void> {
        const unmerged = (await this.git('ls-files', '--unmerged', '-z')).split('\0').filter(Boolean);
        const stages = new Map<string, Set<string>>();
        for (const entry of unmerged) {
            const [info, file] = [entry.slice(0, entry.indexOf('\t')), entry.slice(entry.indexOf('\t') + 1)];
            const known = stages.get(file) ?? new Set<string>();
            stages.set(file, known.add(info.split(' ')[2]));
        }

        for (const [file, present] of stages) {
            const [ours, theirs] = [present.has('2'), present.has('3')];
            if (ours && theirs) {
                const { stdout } = await execFileAsync(this.executable(), ['show', `:3:${file}`], {
                    cwd: this.root, encoding: 'buffer', timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES
                });
                fs.writeFileSync(this.conflictCopyPath(file), stdout, { flag: 'wx' });
            }
            if (ours || theirs) {
                await this.git('checkout', ours ? '--ours' : '--theirs', '--', file);
            }
        }
        await this.git('add', '-A');
        await this.git('commit', '-m', 'Merge notes from GitHub, keeping both versions of conflicting notes');
    }

    private conflictCopyPath(file: string): string {
        const { dir, name, ext } = path.parse(path.join(this.root, file));
        const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '');
        for (let i = 1; ; i++) {
            const candidate = path.join(dir, `${name} (conflict ${stamp}${i > 1 ? `-${i}` : ''})${ext}`);
            if (!fs.existsSync(candidate)) {
                return candidate;
            }
        }
    }

    private async findObstacle(gitDir: string): Promise<string | undefined> {
        const unfinished = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];
        if (unfinished.some(name => fs.existsSync(path.join(gitDir, name)))) {
            return 'A merge or rebase is in progress in the notes folder. Finish it first.';
        }
        if (!(await this.tryGit('symbolic-ref', '--quiet', 'HEAD'))) {
            return 'The notes folder is not on a branch. Check out a branch first.';
        }
        return undefined;
    }

    private async isRepoRoot(): Promise<boolean> {
        // --show-prefix is empty only at the top level; inside a parent repository it is the sub path.
        const [inside, prefix = ''] = ((await this.tryGit('rev-parse', '--is-inside-work-tree', '--show-prefix')) ?? '').split(/\r?\n/);
        return inside === 'true' && prefix === '';
    }

    private async remoteDefaultBranch(): Promise<string> {
        try {
            const output = await this.run(['ls-remote', '--symref', 'origin', 'HEAD'], await this.authEnv());
            return /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(output)?.[1] ?? 'main';
        } catch {
            return 'main';
        }
    }

    private async count(range: string): Promise<number> {
        return Number(await this.git('rev-list', '--count', range));
    }

    private async authEnv(): Promise<NodeJS.ProcessEnv> {
        const origin = await this.tryGit('remote', 'get-url', 'origin');
        const token = origin?.startsWith('https://github.com/') ? await this.getToken() : undefined;
        return token ? githubAuthEnv(token) : {};
    }

    /** Every VS Code window runs its own copy of the extension, all sharing one notes folder. */
    private acquireLock(gitDir: string): string | undefined {
        const lock = path.join(gitDir, 'autoscribe.lock');
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
                return lock;
            } catch (error: any) {
                if (error.code !== 'EEXIST') {
                    throw error;
                }
                const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0);
                if (age < STALE_LOCK_MS) {
                    return undefined;
                }
                fs.rmSync(lock, { force: true });
            }
        }
        return undefined;
    }

    private releaseLock(lock: string | undefined): void {
        if (lock) {
            fs.rmSync(lock, { force: true });
        }
    }

    private executable(): string {
        const executable = findGitOnPath();
        if (!executable) {
            throw new Error('Git was not found. Install Git and restart VS Code.');
        }
        return executable;
    }

    private git(...args: string[]): Promise<string> {
        return this.run(args);
    }

    private async tryGit(...args: string[]): Promise<string | undefined> {
        try {
            return await this.run(args);
        } catch {
            return undefined;
        }
    }

    private async run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
        const { stdout } = await execFileAsync(this.executable(), args, {
            cwd: this.root,
            timeout: GIT_TIMEOUT_MS,
            maxBuffer: MAX_OUTPUT_BYTES,
            windowsHide: true,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env }
        });
        return stdout.trimEnd();
    }
}

function gitDirOf(lock: string): string {
    return path.dirname(lock);
}
