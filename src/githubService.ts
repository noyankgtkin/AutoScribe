import * as vscode from 'vscode';
import { GitIdentity } from './gitService';

const API = 'https://api.github.com';
const PAGE_SIZE = 100;
const MAX_PAGES = 20;

export interface GitHubRepoInfo {
    fullName: string;
    cloneUrl: string;
    private: boolean;
}

export class GitHubService {
    public static async signIn(): Promise<vscode.AuthenticationSession | undefined> {
        try {
            return await vscode.authentication.getSession('github', ['repo'], { createIfNone: true });
        } catch {
            return undefined;
        }
    }

    /** Token of an existing session. Never shows a sign-in prompt, so it is safe for background backups. */
    public static async getTokenSilently(): Promise<string | undefined> {
        try {
            return (await vscode.authentication.getSession('github', ['repo'], { silent: true }))?.accessToken;
        } catch {
            return undefined;
        }
    }

    public static identityOf({ account }: vscode.AuthenticationSession): GitIdentity {
        return { name: account.label, email: `${account.id}+${account.label}@users.noreply.github.com` };
    }

    public static async createPrivateRepo(session: vscode.AuthenticationSession, name: string): Promise<GitHubRepoInfo> {
        return toRepoInfo(await this.request(session, '/user/repos', {
            method: 'POST',
            body: JSON.stringify({
                name,
                private: true,
                description: 'Automated personal notes backup created by AutoScribe VS Code Extension',
                'auto_init': false
            })
        }));
    }

    public static async listUserRepos(session: vscode.AuthenticationSession): Promise<GitHubRepoInfo[]> {
        const repos: GitHubRepoInfo[] = [];
        for (let page = 1; page <= MAX_PAGES; page++) {
            const batch: any[] = await this.request(session, `/user/repos?per_page=${PAGE_SIZE}&sort=updated&page=${page}`);
            repos.push(...batch.map(toRepoInfo));
            if (batch.length < PAGE_SIZE) {
                break;
            }
        }
        return repos;
    }

    private static async request(session: vscode.AuthenticationSession, route: string, init: RequestInit = {}): Promise<any> {
        const response = await fetch(API + route, {
            ...init,
            headers: {
                'Authorization': `Bearer ${session.accessToken}`,
                'Accept': 'application/vnd.github+json',
                'Content-Type': 'application/json',
                'User-Agent': 'VSCode-AutoScribe-Extension'
            }
        });
        const data: any = await response.json().catch(() => ({}));
        if (!response.ok) {
            const details = Array.isArray(data.errors) ? data.errors.map((e: any) => e.message).filter(Boolean).join(' ') : '';
            throw new Error(`GitHub: ${[data.message || response.statusText, details].filter(Boolean).join(' ')}`);
        }
        return data;
    }
}

function toRepoInfo(repo: any): GitHubRepoInfo {
    return { fullName: repo.full_name, cloneUrl: repo.clone_url, private: repo.private };
}
