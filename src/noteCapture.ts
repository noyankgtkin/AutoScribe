import * as vscode from 'vscode';
import { NoteStore } from './noteStore';
import { isInside } from './notesFolder';

/** Someone typing without a pause still gets saved this often. */
const MAX_WAIT_FACTOR = 5;

export interface NoteCaptureOptions {
    getNotesFolder: () => string | undefined;
    captureUntitled: () => boolean;
    autoSaveNotes: () => boolean;
    /** Called after untitled tabs were written; regular saves already raise a VS Code event. */
    onSaved: () => void;
    onError: (message: string) => void;
    delayMs?: number;
}

interface Pending {
    since: number;
    timer: NodeJS.Timeout;
    run: () => void;
}

/** Puts what the user types on disk without a save command: untitled tabs and files in the notes folder. */
export class NoteCapture implements vscode.Disposable {
    private readonly pending = new Map<string, Pending>();
    private readonly disposables: vscode.Disposable[];
    private readonly delayMs: number;

    constructor(private readonly store: NoteStore, private readonly options: NoteCaptureOptions) {
        this.delayMs = options.delayMs ?? 1500;
        this.disposables = [
            vscode.workspace.onDidChangeTextDocument(event => this.onChanged(event.document)),
            vscode.workspace.onDidCloseTextDocument(document => {
                if (document.isUntitled) {
                    const tab = document.uri.toString();
                    this.runNow(tab);
                    this.store.release(tab);
                }
            })
        ];
    }

    /** Tabs restored by VS Code or opened before capture was turned on. */
    public captureOpenTabs(): void {
        vscode.workspace.textDocuments.filter(document => document.isUntitled).forEach(document => this.onChanged(document));
    }

    public flush(): void {
        [...this.pending.keys()].forEach(key => this.runNow(key));
    }

    public dispose(): void {
        this.flush();
        this.disposables.forEach(disposable => disposable.dispose());
    }

    private onChanged(document: vscode.TextDocument): void {
        const key = document.uri.toString();
        const folder = this.options.getNotesFolder();
        if (!folder) {
            return;
        }

        if (document.uri.scheme === 'untitled') {
            if (!this.options.captureUntitled()) {
                return;
            }
            const text = document.getText();
            if (text.trim()) {
                this.schedule(key, () => this.saveTab(key, text, folder));
            } else {
                // Discarding a tab may empty it first; what was there before must still be written.
                this.runNow(key);
            }
        } else if (document.uri.scheme === 'file' && document.isDirty
            && this.options.autoSaveNotes() && isInside(folder, document.uri.fsPath)) {
            this.schedule(key, () => {
                if (document.isDirty && !document.isClosed) {
                    void document.save();
                }
            });
        }
    }

    private saveTab(tab: string, text: string, folder: string): void {
        try {
            if (this.store.save(tab, text, folder)) {
                this.options.onSaved();
            }
        } catch (error: any) {
            this.options.onError(`Could not save an untitled tab: ${error.message || String(error)}`);
        }
    }

    private schedule(key: string, run: () => void): void {
        const previous = this.pending.get(key);
        clearTimeout(previous?.timer);
        const since = previous?.since ?? Date.now();
        const remaining = since + this.delayMs * MAX_WAIT_FACTOR - Date.now();
        const timer = setTimeout(() => this.runNow(key), Math.max(0, Math.min(this.delayMs, remaining)));
        this.pending.set(key, { since, timer, run });
    }

    private runNow(key: string): void {
        const entry = this.pending.get(key);
        if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(key);
            entry.run();
        }
    }
}
