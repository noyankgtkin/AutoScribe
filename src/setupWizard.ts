import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { askForCapture } from './captureConsent';
import { ConfigManager } from './configManager';
import { GitHubRepoInfo, GitHubService } from './githubService';
import { GitService } from './gitService';
import { WorkspaceMemoryService } from './workspaceMemoryService';

/** Returns the problem, or undefined when the name is fine. The name is also used as a folder name. */
export function validateRepoName(input: string): string | undefined {
    const name = input.trim();
    if (!name) {
        return 'Repository name cannot be empty';
    }
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || /^\.+$/.test(name) || /\.git$/i.test(name)) {
        return 'Use up to 100 letters (a-z), digits, ".", "-" or "_"';
    }
    return undefined;
}

export class SetupWizard {
    public static async startWizard(context: vscode.ExtensionContext, onComplete: () => void): Promise<void> {
        const session = await GitHubService.signIn();
        if (!session) {
            void vscode.window.showErrorMessage('GitHub authentication was not completed.');
            return;
        }

        const selection = await vscode.window.showQuickPick([
            {
                label: '$(plus) Create new private notes repository & folder',
                description: 'Enter a name, pick a location, and everything is created for you',
                run: () => this.createNew(session)
            },
            {
                label: '$(repo) Connect an existing GitHub repository',
                description: 'Use notes you already have on GitHub, for example from another computer',
                run: () => this.connectExisting(session)
            }
        ], {
            placeHolder: `Connected as ${session.account.label}. How would you like to setup your notes backup?`
        });

        try {
            const target = await selection?.run();
            if (target) {
                await this.finish(context, session, target.repo, target.folder, onComplete);
            }
        } catch (error: any) {
            void vscode.window.showErrorMessage(`AutoScribe Setup Error: ${error.message || String(error)}`);
        }
    }

    private static async createNew(session: vscode.AuthenticationSession): Promise<{ repo: GitHubRepoInfo; folder: string } | undefined> {
        const input = await vscode.window.showInputBox({
            prompt: 'Enter a name for your private GitHub notes repository',
            value: 'autoscribe-notes',
            validateInput: validateRepoName
        });
        if (!input) {
            return undefined;
        }

        const name = input.trim();
        const folder = await this.pickNewFolder(name);
        if (!folder) {
            return undefined;
        }
        if (fs.existsSync(folder) && fs.readdirSync(folder).length > 0) {
            throw new Error(`${folder} already contains files. Choose another name or location, or connect an existing repository.`);
        }

        const repo = await GitHubService.createPrivateRepo(session, name);
        fs.mkdirSync(folder, { recursive: true });
        return { repo, folder };
    }

    private static async pickNewFolder(name: string): Promise<string | undefined> {
        const suggested = path.join(os.homedir(), name);
        const choice = await vscode.window.showQuickPick([
            { label: `$(home) ${suggested}`, description: 'Recommended', custom: false },
            { label: '$(folder-opened) Choose another location...', description: '', custom: true }
        ], { placeHolder: 'Where should your notes be kept on this computer?' });
        if (!choice?.custom) {
            return choice && suggested;
        }
        const parent = await this.pickFolder('Select Base Directory for Notes Folder');
        return parent && path.join(parent, name);
    }

    private static async connectExisting(session: vscode.AuthenticationSession): Promise<{ repo: GitHubRepoInfo; folder: string } | undefined> {
        const repos = await GitHubService.listUserRepos(session);
        if (repos.length === 0) {
            void vscode.window.showWarningMessage('No repositories found in your GitHub account.');
            return undefined;
        }

        const selection = await vscode.window.showQuickPick(
            repos.map(repo => ({ label: `$(repo) ${repo.fullName}`, description: repo.private ? 'Private' : 'Public', repo })),
            { placeHolder: 'Select a GitHub repository to connect' }
        );
        if (!selection) {
            return undefined;
        }

        if (!selection.repo.private) {
            const proceed = 'Use Public Repository';
            const answer = await vscode.window.showWarningMessage(
                `${selection.repo.fullName} is public`,
                { modal: true, detail: 'Everyone on the internet will be able to read your notes.' },
                proceed
            );
            if (answer !== proceed) {
                return undefined;
            }
        }

        const folder = await this.pickFolder('Select Local Notes Folder to Connect');
        return folder ? { repo: selection.repo, folder } : undefined;
    }

    private static async pickFolder(openLabel: string): Promise<string | undefined> {
        const picked = await vscode.window.showOpenDialog({
            canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel
        });
        return picked?.[0]?.fsPath;
    }

    private static async finish(
        context: vscode.ExtensionContext,
        session: vscode.AuthenticationSession,
        repo: GitHubRepoInfo,
        folder: string,
        onComplete: () => void
    ): Promise<void> {
        const result = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: `AutoScribe: Connecting ${repo.fullName}...` },
            () => new GitService(folder, async () => session.accessToken).connect(repo.cloneUrl, GitHubService.identityOf(session))
        );
        if (result.status === 'failed') {
            throw new Error(result.message);
        }

        await WorkspaceMemoryService.addKnownNotesWorkspace(context, folder);
        await ConfigManager.update('notesFolder', folder);
        await askForCapture(context, true);
        onComplete();

        if (result.status === 'connected') {
            void vscode.window.showInformationMessage(`AutoScribe: ${result.message}`);
        } else {
            void vscode.window.showWarningMessage(
                `AutoScribe: Your notes folder is ready on this computer, but syncing with GitHub failed. AutoScribe will keep trying. ${result.message}`
            );
        }
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: true });
    }
}
