import * as assert from 'assert';
import * as vscode from 'vscode';
import { Sandbox, commit, filesIn, git } from './testUtils';

suite('Extension Integration Tests', function () {
    this.timeout(120000);

    suiteSetup(async () => {
        const ext = vscode.extensions.all.find(e => e.packageJSON && e.packageJSON.name === 'autoscribe');
        assert.ok(ext, 'AutoScribe extension should be loaded in VS Code test environment');
        await ext.activate();
    });

    test('registers its commands and keeps capture off until the user agrees', async () => {
        const commands = await vscode.commands.getCommands(true);
        for (const command of ['setup', 'syncNow', 'toggle', 'toggleCapture', 'toggleGitHubSync']) {
            assert.ok(commands.includes(`autoscribe.${command}`), `autoscribe.${command} command registered`);
        }
        assert.strictEqual(vscode.workspace.getConfiguration('autoscribe').inspect('captureUntitled')?.defaultValue, false);
    });

    test('an unsaved tab ends up in the GitHub repository', async () => {
        const box = new Sandbox();
        const settings = vscode.workspace.getConfiguration('autoscribe');
        const set = (key: string, value: unknown): Thenable<void> => settings.update(key, value, vscode.ConfigurationTarget.Global);
        try {
            const remote = box.remote('notes');
            const seed = box.repo('seed');
            commit(seed, 'seed.md', 'seed');
            git(seed, 'push', remote, 'main');
            await set('backupMode', 'manual');
            await set('notesFolder', box.clone(remote, 'folder'));
            await set('captureUntitled', true);

            const document = await vscode.workspace.openTextDocument({ content: 'never saved' });
            await vscode.window.showTextDocument(document);
            const edit = new vscode.WorkspaceEdit();
            edit.insert(document.uri, new vscode.Position(0, 0), 'note that was ');
            await vscode.workspace.applyEdit(edit);
            await vscode.commands.executeCommand('autoscribe.syncNow');

            const file = filesIn(remote).find(name => name.startsWith('inbox/'));
            assert.ok(file, 'the note should be on the remote');
            assert.strictEqual(git(remote, 'show', `main:${file}`), 'note that was never saved');
            assert.strictEqual(document.isUntitled, true);

            const uploaded = (): string => git(remote, 'show', `main:${file}`);
            await vscode.commands.executeCommand('autoscribe.toggleGitHubSync');
            const more = new vscode.WorkspaceEdit();
            more.insert(document.uri, new vscode.Position(0, 0), 'later: ');
            await vscode.workspace.applyEdit(more);
            await vscode.commands.executeCommand('autoscribe.syncNow');
            assert.strictEqual(uploaded(), 'note that was never saved', 'sync is off');
            await vscode.commands.executeCommand('autoscribe.toggleGitHubSync');
            assert.strictEqual(uploaded(), 'later: note that was never saved', 'turning sync on uploads what was waiting');
        } finally {
            await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
            for (const key of ['captureUntitled', 'notesFolder', 'backupMode', 'gitAutoPush']) {
                await set(key, undefined);
            }
            await box.cleanup();
        }
    });
});
