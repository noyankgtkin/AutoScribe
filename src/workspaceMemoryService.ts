import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class WorkspaceMemoryService {
    private static readonly GLOBAL_STATE_KEY = 'autoscribe.knownNotesWorkspaces';

    /** Folders that are missing right now are skipped but remembered: a drive may just be disconnected. */
    public static getKnownNotesWorkspaces(context: vscode.ExtensionContext): string[] {
        return this.getAll(context).filter(folder => fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory());
    }

    public static async addKnownNotesWorkspace(context: vscode.ExtensionContext, folderPath: string): Promise<void> {
        const normalized = path.normalize(folderPath);
        const others = this.getAll(context).filter(folder => folder !== normalized);
        await context.globalState.update(this.GLOBAL_STATE_KEY, [...others, normalized]);
    }

    private static getAll(context: vscode.ExtensionContext): string[] {
        return context.globalState.get<string[]>(this.GLOBAL_STATE_KEY, []);
    }
}
