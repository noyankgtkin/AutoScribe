import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { GitService, findGitOnPath, githubAuthEnv, sameRemote } from '../gitService';
import { Sandbox, commit, filesIn, git, read, write } from './testUtils';

const IDENTITY = { name: 'octocat', email: '1+octocat@users.noreply.github.com' };

suite('GitService', function () {
    this.timeout(60000);
    let box: Sandbox;

    setup(() => { box = new Sandbox(); });
    teardown(() => box.cleanup());

    suite('connect', () => {
        test('a notes folder inside another repository never touches that repository', async () => {
            const company = box.remote('company');
            const notes = box.remote('notes');
            const project = box.repo('project');
            commit(project, 'secret.js', 'company code');
            git(project, 'remote', 'add', 'origin', company);
            write(project, 'notes/a.md', 'note');

            const result = await new GitService(path.join(project, 'notes')).connect(notes, IDENTITY);

            assert.strictEqual(result.status, 'connected', result.message);
            assert.strictEqual(git(project, 'remote', 'get-url', 'origin'), company);
            assert.deepStrictEqual(filesIn(notes), ['a.md']);
        });

        test('does not rename or overwrite branches of an existing repository', async () => {
            const project = box.repo('project');
            commit(project, 'a.md', 'base');
            git(project, 'checkout', '-b', 'feature');
            commit(project, 'f.md', 'feature');
            git(project, 'checkout', 'main');
            commit(project, 'm.md', 'main only');
            const mainBefore = git(project, 'rev-parse', 'main');
            git(project, 'checkout', 'feature');

            await new GitService(project).connect(box.remote('notes'), IDENTITY);

            assert.strictEqual(git(project, 'rev-parse', 'main'), mainBefore);
            assert.strictEqual(git(project, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feature');
        });

        test('refuses a repository that already has a different origin', async () => {
            const company = box.remote('company');
            const notes = box.remote('notes');
            const project = box.repo('project');
            commit(project, 'secret.js', 'company code');
            git(project, 'remote', 'add', 'origin', company);

            const result = await new GitService(project).connect(notes, IDENTITY);

            assert.strictEqual(result.status, 'failed');
            assert.strictEqual(git(project, 'remote', 'get-url', 'origin'), company);
            assert.strictEqual(git(notes, 'for-each-ref'), '');
        });

        test('recognises the same GitHub repository behind an SSH address', () => {
            const https = 'https://github.com/Me/notes.git';
            for (const same of ['git@github.com:me/notes.git', 'ssh://git@github.com/me/notes', 'https://github.com/me/notes/']) {
                assert.strictEqual(sameRemote(same, https), true, same);
            }
            assert.strictEqual(sameRemote('git@github.com:me/work.git', https), false);
            assert.strictEqual(sameRemote('https://example.com/me/notes.git', https), false);
        });

        test('merges local files with notes already stored in the remote', async () => {
            const notes = box.remote('notes');
            const other = box.repo('other');
            commit(other, 'old.md', 'old note');
            git(other, 'push', notes, 'main');
            const folder = box.dir('folder');
            write(folder, 'new.md', 'new note');

            const result = await new GitService(folder).connect(notes, IDENTITY);

            assert.strictEqual(result.status, 'connected', result.message);
            assert.strictEqual(read(folder, 'old.md'), 'old note');
            assert.deepStrictEqual(filesIn(notes), ['new.md', 'old.md']);
        });

        test('uses the default branch of the remote', async () => {
            const notes = box.remote('notes', 'master');
            const other = box.repo('other');
            commit(other, 'old.md', 'old note');
            git(other, 'push', notes, 'main:master');
            const folder = box.dir('folder');

            const result = await new GitService(folder).connect(notes, IDENTITY);

            assert.strictEqual(result.status, 'connected', result.message);
            assert.strictEqual(read(folder, 'old.md'), 'old note');
            assert.strictEqual(git(folder, 'symbolic-ref', '--short', 'HEAD'), 'master');
        });

        test('commits with the given identity when git has none configured', async () => {
            const saved = { ...process.env };
            const emptyConfig = path.join(box.base, 'gitconfig');
            fs.writeFileSync(emptyConfig, '[user]\n\tuseConfigOnly = true\n');
            process.env.GIT_CONFIG_GLOBAL = emptyConfig;
            process.env.GIT_CONFIG_NOSYSTEM = '1';
            try {
                const folder = box.dir('folder');
                write(folder, 'a.md', 'note');
                const result = await new GitService(folder).connect(box.remote('notes'), IDENTITY);
                assert.strictEqual(result.status, 'connected', result.message);
                assert.strictEqual(git(folder, 'log', '-1', '--format=%an <%ae>'), `${IDENTITY.name} <${IDENTITY.email}>`);
            } finally {
                for (const key of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) {
                    if (saved[key] === undefined) { delete process.env[key]; } else { process.env[key] = saved[key]; }
                }
            }
        });

        test('reports localOnly when the remote cannot be reached, keeping the local commit', async () => {
            const folder = box.dir('folder');
            write(folder, 'a.md', 'note');

            const result = await new GitService(folder).connect(path.join(box.base, 'missing.git'), IDENTITY);

            assert.strictEqual(result.status, 'localOnly');
            assert.deepStrictEqual(filesIn(folder, 'HEAD'), ['a.md']);
        });
    });

    suite('sync', () => {
        function connected(name = 'pc1'): { remote: string; folder: string } {
            const remote = box.remote('notes');
            const seed = box.repo('seed');
            commit(seed, 'shared.md', 'line\n');
            git(seed, 'push', remote, 'main');
            return { remote, folder: box.clone(remote, name) };
        }

        test('commits and pushes changes', async () => {
            const { remote, folder } = connected();
            write(folder, 'a.md', 'note');
            const result = await new GitService(folder).sync({ message: 'Backup', push: true });
            assert.strictEqual(result.status, 'synced', result.message);
            assert.strictEqual(result.committed, true);
            assert.ok(filesIn(remote).includes('a.md'));
        });

        test('commits without pushing when push is off', async () => {
            const { remote, folder } = connected();
            write(folder, 'a.md', 'note');
            const result = await new GitService(folder).sync({ message: 'Backup', push: false });
            assert.strictEqual(result.status, 'local');
            assert.strictEqual(result.committed, true);
            assert.ok(!filesIn(remote).includes('a.md'));
        });

        test('reports a failed push and delivers the commit on the next sync', async () => {
            const { remote, folder } = connected();
            const service = new GitService(folder);
            fs.renameSync(remote, `${remote}.offline`);
            write(folder, 'a.md', 'note');

            const offline = await service.sync({ message: 'Backup', push: true });
            assert.strictEqual(offline.status, 'pushFailed');
            assert.strictEqual(offline.committed, true);

            fs.renameSync(`${remote}.offline`, remote);
            const online = await service.sync({ message: 'Backup', push: true });
            assert.strictEqual(online.status, 'synced', online.message);
            assert.strictEqual(online.committed, false);
            assert.ok(filesIn(remote).includes('a.md'));
        });

        test('brings in notes written on another computer', async () => {
            const { remote, folder } = connected();
            const second = box.clone(remote, 'pc2');
            commit(second, 'from-pc2.md', 'hello');
            git(second, 'push');
            write(folder, 'from-pc1.md', 'hi');

            const result = await new GitService(folder).sync({ message: 'Backup', push: true });

            assert.strictEqual(result.status, 'synced', result.message);
            assert.strictEqual(read(folder, 'from-pc2.md'), 'hello');
            assert.ok(filesIn(remote).includes('from-pc1.md'));
        });

        test('keeps both versions when the same note changed on two computers', async () => {
            const { remote, folder } = connected();
            const second = box.clone(remote, 'pc2');
            commit(second, 'shared.md', 'from pc2\n');
            git(second, 'push');
            write(folder, 'shared.md', 'from pc1\n');

            const result = await new GitService(folder).sync({ message: 'Backup', push: true });

            assert.strictEqual(result.status, 'synced', result.message);
            assert.strictEqual(read(folder, 'shared.md'), 'from pc1\n');
            const copy = fs.readdirSync(folder).find(f => /^shared \(conflict .+\)\.md$/.test(f));
            assert.ok(copy, 'a conflict copy should exist');
            assert.strictEqual(read(folder, copy), 'from pc2\n');
            assert.ok(filesIn(remote).length === 2);
        });

        test('keeps an edited note that was deleted on the other computer', async () => {
            const { remote, folder } = connected();
            const second = box.clone(remote, 'pc2');
            git(second, 'rm', 'shared.md');
            git(second, 'commit', '-m', 'delete');
            git(second, 'push');
            write(folder, 'shared.md', 'edited\n');

            const result = await new GitService(folder).sync({ message: 'Backup', push: true });

            assert.strictEqual(result.status, 'synced', result.message);
            assert.strictEqual(read(folder, 'shared.md'), 'edited\n');
        });

        test('does not commit while the user is resolving a merge', async () => {
            const folder = box.repo('folder');
            commit(folder, 'a.md', 'base');
            git(folder, 'checkout', '-b', 'other');
            commit(folder, 'a.md', 'theirs');
            git(folder, 'checkout', 'main');
            commit(folder, 'a.md', 'ours');
            assert.throws(() => git(folder, 'merge', 'other'));
            const before = git(folder, 'rev-parse', 'HEAD');

            const result = await new GitService(folder).sync({ message: 'Backup', push: false });

            assert.strictEqual(result.status, 'error');
            assert.strictEqual(git(folder, 'rev-parse', 'HEAD'), before);
        });

        test('refuses a folder that merely lives inside another repository', async () => {
            const project = box.repo('project');
            commit(project, 'code.js', 'x');
            write(project, 'notes/a.md', 'note');
            const result = await new GitService(path.join(project, 'notes')).sync({ message: 'Backup', push: false });
            assert.strictEqual(result.status, 'error');
            assert.strictEqual(git(project, 'log', '--format=%s'), 'add code.js');
        });

        test('steps aside while another window is syncing, but ignores an abandoned lock', async () => {
            const folder = box.repo('folder');
            write(folder, 'a.md', 'note');
            const lock = path.join(folder, '.git', 'autoscribe.lock');
            fs.writeFileSync(lock, '');
            const service = new GitService(folder);

            assert.strictEqual((await service.sync({ message: 'Backup', push: false })).status, 'busy');

            const anHourAgo = new Date(Date.now() - 3600_000);
            fs.utimesSync(lock, anHourAgo, anHourAgo);
            assert.strictEqual((await service.sync({ message: 'Backup', push: false })).status, 'local');
            assert.ok(!fs.existsSync(lock), 'lock should be released');
        });
    });

    suite('running git', () => {
        test('looks for git only in absolute PATH entries, never in the current folder', () => {
            const exe = process.platform === 'win32' ? 'git.exe' : 'git';
            const real = box.dir('bin');
            fs.writeFileSync(path.join(real, exe), '');
            const search = ['.', '', 'relative', real].join(path.delimiter);
            assert.strictEqual(findGitOnPath(search), path.join(real, exe));
            assert.strictEqual(findGitOnPath('.'), undefined);
        });

        test('sends the GitHub token to github.com only', () => {
            const env = { ...process.env, ...githubAuthEnv('secret-token') };
            const lookup = (url: string): string => {
                try {
                    return execFileSync('git', ['config', '--get-urlmatch', 'http.extraheader', url], { cwd: box.base, env, encoding: 'utf8' }).trim();
                } catch {
                    return '';
                }
            };
            const expected = Buffer.from('x-access-token:secret-token').toString('base64');
            assert.strictEqual(lookup('https://github.com/me/notes.git'), `AUTHORIZATION: basic ${expected}`);
            assert.strictEqual(lookup('https://example.com/me/notes.git'), '');
        });
    });
});
