import * as path from 'path';
import * as vscode from 'vscode';
import { ConfigManager } from './configManager';
import { WorkspaceMemoryService } from './workspaceMemoryService';

function samePath(a: string, b: string): boolean {
    return path.relative(a, b) === '';
}

/** Only folders the user set up for notes are ever returned, never just any open project. */
export function chooseNotesFolder(openFolders: string[], configured: string, known: string[]): string | undefined {
    const open = openFolders.find(folder => known.some(candidate => samePath(candidate, folder)));
    return open ?? (path.isAbsolute(configured) ? configured : known.at(-1));
}

export function isInside(folder: string, file: string): boolean {
    const relative = path.relative(folder, file);
    const [first] = relative.split(path.sep);
    return relative !== '' && first !== '..' && first !== '.git' && !path.isAbsolute(relative);
}

export function getNotesFolder(context: vscode.ExtensionContext): string | undefined {
    const openFolders = (vscode.workspace.workspaceFolders ?? [])
        .filter(folder => folder.uri.scheme === 'file')
        .map(folder => folder.uri.fsPath);
    return chooseNotesFolder(
        openFolders,
        ConfigManager.getConfig().notesFolder,
        WorkspaceMemoryService.getKnownNotesWorkspaces(context)
    );
}
