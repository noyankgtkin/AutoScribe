import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { AutoScribeConfig } from '../configManager';
import { BackupManager } from '../backupManager';
import { StatusBarManager } from '../statusBarManager';
import { Sandbox, commit, filesIn, git, until, write } from './testUtils';

suite('BackupManager', function () {
    this.timeout(60000);
    let box: Sandbox;
    let statusBar: StatusBarManager;
    let manager: BackupManager;
    let config: AutoScribeConfig;
    let notesFolder: string | undefined;
    let remote: string;

    setup(() => {
        box = new Sandbox();
        remote = box.remote('notes');
        const seed = box.repo('seed');
        commit(seed, 'seed.md', 'seed');
        git(seed, 'push', remote, 'main');
        notesFolder = box.clone(remote, 'folder');
        config = {
            enabled: true, backupMode: 'onSave', intervalMinutes: 15, gitAutoPush: true, pushStrategy: 'onCommit',
            pushIntervalMinutes: 15, commitMessagePrefix: 'Test:', syncOnStartup: false,
            captureUntitled: false, autoSaveNotes: true, notesFolder: ''
        };
        statusBar = new StatusBarManager();
        manager = new BackupManager(statusBar, {
            getNotesFolder: () => notesFolder, getToken: async () => undefined, getConfig: () => config, delayMs: 100, pushRetryMs: 1500
        });
    });
    teardown(async () => {
        manager.dispose();
        statusBar.dispose();
        await box.cleanup();
    });

    test('backs up to the remote shortly after notes change', async () => {
        write(notesFolder!, 'a.md', 'note');
        manager.notesChanged();
        await until(() => filesIn(remote).includes('a.md'), 'the note on the remote', 40000);
        await until(() => statusBar.getText().includes('$(check)'), 'the finished state', 40000);
    });

    test('a failed push is never shown as a finished backup', async () => {
        fs.renameSync(remote, `${remote}.offline`);
        write(notesFolder!, 'a.md', 'note');
        await manager.triggerBackup(false);
        assert.ok(statusBar.getText().includes('Not on GitHub'), statusBar.getText());
        assert.ok(!statusBar.getText().includes('$(check)'));
        manager.reloadConfig();
        assert.ok(statusBar.getText().includes('Not on GitHub'), 'a settings change must not hide the problem');
    });

    test('a waiting retry does not upload after GitHub sync was turned off', async () => {
        fs.renameSync(remote, `${remote}.offline`);
        write(notesFolder!, 'a.md', 'note');
        await manager.triggerBackup(false);
        assert.ok(statusBar.getText().includes('Not on GitHub'), statusBar.getText());
        fs.renameSync(`${remote}.offline`, remote);
        config.gitAutoPush = false;
        manager.reloadConfig();
        await until(() => /\$\((save|check)\)/.test(statusBar.getText()), 'the retry', 40000);
        assert.ok(!filesIn(remote).includes('a.md'), 'nothing may be uploaded while sync is off');
        assert.ok(String(statusBar.getTooltip()).includes('GitHub sync is off'), String(statusBar.getTooltip()));
    });

    test('deleting a note is backed up by itself, once', async () => {
        await new Promise(resolve => setTimeout(resolve, 1500)); // the file watcher starts asynchronously
        fs.rmSync(path.join(notesFolder!, 'seed.md'));
        await until(() => filesIn(remote).length === 0, 'the deletion on the remote', 40000);
        await until(() => statusBar.getText().includes('$(check)'), 'the finished state', 40000);

        const lock = path.join(notesFolder!, '.git', 'autoscribe.lock');
        await assert.rejects(until(() => fs.existsSync(lock), 'another backup', 4000), /Timed out/, 'a backup must not trigger itself');
    });

    test('changes made while a backup is running are included', async () => {
        const hook = path.join(notesFolder!, '.git', 'hooks', 'pre-push');
        const marker = path.join(notesFolder!, '.git', 'pushing');
        fs.mkdirSync(path.dirname(hook), { recursive: true });
        fs.writeFileSync(hook, '#!/bin/sh\ntouch .git/pushing\nsleep 1\n', { mode: 0o755 });
        write(notesFolder!, 'a.md', 'one');
        const first = manager.triggerBackup(false);
        await until(() => fs.existsSync(marker), 'the first push', 40000);
        write(notesFolder!, 'b.md', 'two');
        await Promise.all([first, manager.triggerBackup(false)]);
        assert.ok(filesIn(remote).includes('b.md'));
    });

    test('does nothing automatically while disabled, and says so', async () => {
        config.enabled = false;
        manager.reloadConfig();
        write(notesFolder!, 'a.md', 'note');
        manager.notesChanged();
        await manager.triggerBackup(false);
        assert.strictEqual(git(notesFolder!, 'status', '--porcelain'), '?? a.md');
        assert.ok(statusBar.getText().includes('$(circle-slash)'), statusBar.getText());
    });

    test('asks for setup when there is no notes folder', async () => {
        notesFolder = undefined;
        await manager.triggerBackup(false);
        assert.ok(statusBar.getText().includes('Setup'), statusBar.getText());
    });
});
