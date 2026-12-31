import * as vscode from 'vscode';

export class StatusBarManager implements vscode.Disposable {
    private statusBarItem: vscode.StatusBarItem;

    constructor() {
        this.statusBarItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Right,
            100
        );
        this.statusBarItem.show();
        this.setIdle();
    }

    public getText(): string {
        return this.statusBarItem.text;
    }

    public getTooltip(): string | vscode.MarkdownString | undefined {
        return this.statusBarItem.tooltip;
    }

    public setIdle(): void {
        this.show('$(notebook) AutoScribe', 'AutoScribe: Ready. Click to back up now.');
    }

    public setSyncing(): void {
        this.show('$(sync~spin) AutoScribe: Backing up...', 'AutoScribe: Backing up your notes...');
    }

    public setSynced(time: Date): void {
        const timeStr = formatTime(time);
        this.show(`$(check) AutoScribe (${timeStr})`, `AutoScribe: Saved on this computer and on GitHub at ${timeStr}. Click to back up now.`);
    }

    public setSavedLocally(time: Date, syncEnabled = true): void {
        const timeStr = formatTime(time);
        this.show(`$(save) AutoScribe (${timeStr})`, `AutoScribe: Saved on this computer at ${timeStr}. ${syncEnabled ? 'Not uploaded to GitHub yet.' : 'GitHub sync is off.'} Click to back up now.`);
    }

    public setPushFailed(message: string): void {
        this.show(
            '$(cloud-upload) AutoScribe: Not on GitHub',
            `AutoScribe: Your notes are saved on this computer, but syncing with GitHub failed. AutoScribe will try again; click to retry now.\n\n${message}`,
            'statusBarItem.warningBackground'
        );
    }

    public setError(message: string): void {
        this.show('$(error) AutoScribe: Error', `AutoScribe Error: ${message} Click to retry.`, 'statusBarItem.errorBackground');
    }

    public setDisabled(): void {
        this.show('$(circle-slash) AutoScribe', 'AutoScribe: Auto-backup is disabled. Click to back up your notes folder manually.');
    }

    public setNeedSetup(): void {
        this.show('$(wand) AutoScribe: Setup Notes', 'AutoScribe: Click to run setup wizard and connect to GitHub.', undefined, 'autoscribe.setup');
    }

    public dispose(): void {
        this.statusBarItem.dispose();
    }

    private show(text: string, tooltip: string, background?: string, command = 'autoscribe.syncNow'): void {
        this.statusBarItem.text = text;
        this.statusBarItem.tooltip = tooltip;
        this.statusBarItem.command = command;
        this.statusBarItem.backgroundColor = background ? new vscode.ThemeColor(background) : undefined;
    }
}

function formatTime(time: Date): string {
    return time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
