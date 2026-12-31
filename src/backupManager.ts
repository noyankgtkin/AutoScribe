import * as vscode from 'vscode';
import { AutoScribeConfig, ConfigManager } from './configManager';
import { GitService, SyncResult, TokenProvider } from './gitService';
import { isInside } from './notesFolder';
import { StatusBarManager } from './statusBarManager';

const BUSY_RETRY_MS = 5 * 1000;
const PUSH_RETRY_MS = 5 * 60 * 1000;

export interface BackupManagerOptions {
    getNotesFolder: () => string | undefined;
    getToken: TokenProvider;
    getConfig?: () => AutoScribeConfig;
    delayMs?: number;
    pushRetryMs?: number;
}

interface Request {
    manual: boolean;
    push: boolean;
}

/** Decides when the notes folder is backed up. It never works on any other folder. */
export class BackupManager implements vscode.Disposable {
    private readonly getConfig: () => AutoScribeConfig;
    private readonly delayMs: number;
    private readonly disposables: vscode.Disposable[];
    private config: AutoScribeConfig;
    private intervals: NodeJS.Timeout[] = [];
    private changeTimer: NodeJS.Timeout | undefined;
    private retryTimer: NodeJS.Timeout | undefined;
    private deletions: { folder: string; watcher: vscode.FileSystemWatcher } | undefined;
    private running: Promise<void> | undefined;
    private queued: Request | undefined;
    private lastResult: { folder: string; result: SyncResult; at: Date } | undefined;
    private disposed = false;

    constructor(private readonly statusBar: StatusBarManager, private readonly options: BackupManagerOptions) {
        this.getConfig = options.getConfig ?? ConfigManager.getConfig;
        this.delayMs = options.delayMs ?? 10 * 1000;
        this.config = this.getConfig();
        this.disposables = [
            vscode.workspace.onDidSaveTextDocument(document => this.onFileEvent(document.uri)),
            vscode.workspace.onDidSaveNotebookDocument(notebook => this.onFileEvent(notebook.uri))
        ];
        this.reloadConfig();
    }

    public reloadConfig(): void {
        this.config = this.getConfig();
        this.clearIntervals();
        this.watchDeletions();
        this.showRestingState();
        if (!this.config.enabled) {
            return;
        }

        const { backupMode, intervalMinutes, gitAutoPush, pushStrategy, pushIntervalMinutes } = this.config;
        if (backupMode === 'interval' || backupMode === 'both') {
            this.intervals.push(setInterval(() => void this.triggerBackup(false), intervalMinutes * 60 * 1000));
        }
        if (gitAutoPush && pushStrategy === 'interval') {
            this.intervals.push(setInterval(() => void this.request({ manual: false, push: true }), pushIntervalMinutes * 60 * 1000));
        }
    }

    public async syncOnStartup(): Promise<void> {
        if (this.config.syncOnStartup && this.config.backupMode !== 'manual') {
            await this.triggerBackup(false);
        }
    }

    public notesChanged(): void {
        const { enabled, backupMode } = this.config;
        if (this.disposed || !enabled || (backupMode !== 'onSave' && backupMode !== 'both')) {
            return;
        }
        clearTimeout(this.changeTimer);
        this.changeTimer = setTimeout(() => void this.triggerBackup(false), this.delayMs);
    }

    public async triggerBackup(manual: boolean): Promise<void> {
        const { gitAutoPush, pushStrategy } = this.config;
        await this.request({ manual, push: gitAutoPush && (manual || pushStrategy === 'onCommit') });
    }

    public dispose(): void {
        this.disposed = true;
        this.clearIntervals();
        clearTimeout(this.changeTimer);
        clearTimeout(this.retryTimer);
        this.deletions?.watcher.dispose();
        this.disposables.forEach(disposable => disposable.dispose());
    }

    /** Deleting a file raises no save event, and it often happens outside VS Code. */
    private watchDeletions(): void {
        const folder = this.options.getNotesFolder();
        if (this.deletions?.folder === folder) {
            return;
        }
        this.deletions?.watcher.dispose();
        this.deletions = undefined;
        if (folder) {
            const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '**/*'), true, true, false);
            watcher.onDidDelete(uri => this.onFileEvent(uri));
            this.deletions = { folder, watcher };
        }
    }

    /** Events inside .git are not notes; reacting to them would make every backup trigger the next one. */
    private onFileEvent(uri: vscode.Uri): void {
        const folder = this.options.getNotesFolder();
        if (folder && uri.scheme === 'file' && isInside(folder, uri.fsPath)) {
            this.notesChanged();
        }
    }

    /** A request made during a backup is run afterwards, so no change is left behind. */
    private request(request: Request): Promise<void> {
        if (this.disposed || (!this.config.enabled && !request.manual)) {
            return Promise.resolve();
        }
        this.queued = {
            manual: request.manual || (this.queued?.manual ?? false),
            push: request.push || (this.queued?.push ?? false)
        };
        this.running ??= this.drain();
        return this.running;
    }

    private async drain(): Promise<void> {
        while (this.queued) {
            const next = this.queued;
            this.queued = undefined;
            await this.backUp(next);
        }
        this.running = undefined;
    }

    private async backUp({ manual, push: pushRequested }: Request): Promise<void> {
        // Sync may have been turned off since this backup was requested, for example while a retry was waiting.
        const push = pushRequested && this.config.gitAutoPush;
        const folder = this.options.getNotesFolder();
        if (!folder) {
            this.statusBar.setNeedSetup();
            if (manual) {
                void vscode.window.showWarningMessage('AutoScribe: Set up a notes folder first.', 'Set Up')
                    .then(choice => choice && vscode.commands.executeCommand('autoscribe.setup'));
            }
            return;
        }

        this.statusBar.setSyncing();
        const message = `${this.config.commitMessagePrefix.trim()} ${localTimestamp()}`.trim();
        const result = await new GitService(folder, this.options.getToken).sync({ message, push });
        if (this.disposed) {
            return;
        }
        if (result.status !== 'busy') {
            this.lastResult = { folder, result, at: new Date() };
        }
        this.showRestingState();
        this.scheduleRetry(result, push);
        if (manual) {
            this.notify(result);
        }
    }

    private showResult(result: SyncResult, at: Date): void {
        switch (result.status) {
            case 'synced': this.statusBar.setSynced(at); break;
            case 'local': this.statusBar.setSavedLocally(at, this.config.gitAutoPush); break;
            case 'pushFailed': this.statusBar.setPushFailed(result.message); break;
            case 'error': this.statusBar.setError(result.message); break;
        }
    }

    private scheduleRetry(result: SyncResult, push: boolean): void {
        clearTimeout(this.retryTimer);
        const delay = result.status === 'busy' ? BUSY_RETRY_MS : result.status === 'pushFailed' ? this.options.pushRetryMs ?? PUSH_RETRY_MS : undefined;
        if (delay) {
            this.retryTimer = setTimeout(() => void this.request({ manual: false, push }), delay);
        }
    }

    private notify(result: SyncResult): void {
        switch (result.status) {
            case 'synced':
                void vscode.window.showInformationMessage('AutoScribe: Your notes are saved on this computer and on GitHub.');
                break;
            case 'local':
                void vscode.window.showInformationMessage('AutoScribe: Your notes are saved on this computer. GitHub sync is off.');
                break;
            case 'busy':
                void vscode.window.showInformationMessage('AutoScribe: Another window is already backing up your notes.');
                break;
            case 'pushFailed':
                void vscode.window.showWarningMessage(`AutoScribe: Your notes are saved on this computer, but syncing with GitHub failed: ${result.message}`);
                break;
            case 'error':
                void vscode.window.showErrorMessage(`AutoScribe Error: ${result.message}`);
                break;
        }
    }

    private showRestingState(): void {
        const folder = this.options.getNotesFolder();
        if (!folder) {
            this.statusBar.setNeedSetup();
        } else if (!this.config.enabled) {
            this.statusBar.setDisabled();
        } else if (this.lastResult?.folder === folder) {
            this.showResult(this.lastResult.result, this.lastResult.at);
        } else {
            this.statusBar.setIdle();
        }
    }

    private clearIntervals(): void {
        this.intervals.forEach(timer => clearInterval(timer));
        this.intervals = [];
    }
}

function localTimestamp(now = new Date()): string {
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60 * 1000);
    return local.toISOString().slice(0, 19).replace('T', ' ');
}
