import * as vscode from 'vscode';
import * as path from 'path';
import { BackupManager } from './backupManager';
import { askForCapture, toggleCapture } from './captureConsent';
import { ConfigManager } from './configManager';
import { GitHubService } from './githubService';
import { NoteCapture } from './noteCapture';
import { getNotesFolder } from './notesFolder';
import { NoteStore } from './noteStore';
import { SetupWizard } from './setupWizard';
import { StatusBarManager } from './statusBarManager';
import { WorkspaceMemoryService } from './workspaceMemoryService';

let capture: NoteCapture | undefined;

export function activate(context: vscode.ExtensionContext): void {
    const notesFolder = (): string | undefined => getNotesFolder(context);
    const captureEnabled = (): boolean => {
        const { enabled, captureUntitled } = ConfigManager.getConfig();
        return enabled && captureUntitled;
    };

    const statusBar = new StatusBarManager();
    const backupManager = new BackupManager(statusBar, {
        getNotesFolder: notesFolder,
        getToken: () => GitHubService.getTokenSilently()
    });
    const noteCapture = new NoteCapture(new NoteStore(context.workspaceState), {
        getNotesFolder: notesFolder,
        captureUntitled: captureEnabled,
        autoSaveNotes: () => {
            const { enabled, autoSaveNotes } = ConfigManager.getConfig();
            return enabled && autoSaveNotes;
        },
        onSaved: () => backupManager.notesChanged(),
        onError: message => statusBar.setError(message)
    });
    capture = noteCapture;

    context.subscriptions.push(
        statusBar,
        backupManager,
        noteCapture,
        vscode.commands.registerCommand('autoscribe.setup', () => runSetup(context, () => backupManager.reloadConfig())),
        vscode.commands.registerCommand('autoscribe.syncNow', async () => {
            noteCapture.flush();
            await backupManager.triggerBackup(true);
        }),
        vscode.commands.registerCommand('autoscribe.toggle', async () => {
            const enabled = !ConfigManager.getConfig().enabled;
            await ConfigManager.update('enabled', enabled);
            void vscode.window.showInformationMessage(`AutoScribe auto-backup is now ${enabled ? 'enabled' : 'disabled'}.`);
        }),
        vscode.commands.registerCommand('autoscribe.toggleCapture', toggleCapture),
        vscode.commands.registerCommand('autoscribe.toggleGitHubSync', async () => {
            const turnOn = !ConfigManager.getConfig().gitAutoPush;
            await ConfigManager.update('gitAutoPush', turnOn);
            backupManager.reloadConfig();
            void vscode.window.showInformationMessage(turnOn
                ? 'AutoScribe: GitHub sync is now on.'
                : 'AutoScribe: GitHub sync is now off. Your notes are saved on this computer only.');
            if (turnOn) {
                await backupManager.triggerBackup(false);
            }
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => backupManager.reloadConfig()),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('autoscribe')) {
                backupManager.reloadConfig();
                noteCapture.captureOpenTabs();
            }
        })
    );

    noteCapture.captureOpenTabs();
    void backupManager.syncOnStartup();
    if (notesFolder()) {
        void askForCapture(context, false);
    }
}

export function deactivate(): void {
    // Writing to disk is quick and synchronous; the upload happens at the next start.
    capture?.flush();
    capture = undefined;
}

async function runSetup(context: vscode.ExtensionContext, onComplete: () => void): Promise<void> {
    const known = WorkspaceMemoryService.getKnownNotesWorkspaces(context);
    if (known.length > 0) {
        const selection = await vscode.window.showQuickPick([
            ...known.map(folder => ({ label: `$(folder) Open Notes: ${path.basename(folder)}`, description: folder, folder })),
            {
                label: '$(plus) Create or Connect a New Notes Workspace',
                description: 'Setup a new folder and GitHub notes repository',
                folder: undefined
            }
        ], { placeHolder: 'AutoScribe: Open an existing notes workspace or create a new one' });
        if (!selection) {
            return;
        }
        if (selection.folder) {
            await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(selection.folder), { forceNewWindow: true });
            return;
        }
    }
    await SetupWizard.startWizard(context, onComplete);
}
