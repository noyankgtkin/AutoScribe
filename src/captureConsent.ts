import * as vscode from 'vscode';
import { ConfigManager } from './configManager';

const ASKED_KEY = 'autoscribe.captureQuestionAsked';
const TURN_ON = 'Turn On';

export const CAPTURE_NOTICE =
    'AutoScribe can save everything you type in untitled tabs, in every VS Code window and whichever project is open, '
    + 'to your notes folder and upload it to your GitHub repository. This includes any password, company code or customer data '
    + 'you type or paste there. You are responsible for what you put in these tabs. '
    + 'You can change this at any time with the command "AutoScribe: Toggle Untitled Tab Capture".';

/** Capture stays off until the user has read what it does and turned it on. */
export async function askForCapture(context: vscode.ExtensionContext, modal: boolean): Promise<void> {
    if (context.globalState.get<boolean>(ASKED_KEY, false) || ConfigManager.getConfig().captureUntitled) {
        return;
    }
    const choice = modal
        ? await vscode.window.showInformationMessage('Save untitled tabs automatically?', { modal, detail: CAPTURE_NOTICE }, TURN_ON)
        : await vscode.window.showInformationMessage(`Save untitled tabs automatically? ${CAPTURE_NOTICE}`, TURN_ON, 'Keep Off');
    await context.globalState.update(ASKED_KEY, true);
    if (choice === TURN_ON) {
        await ConfigManager.update('captureUntitled', true);
    }
}

export async function toggleCapture(): Promise<void> {
    const turnOn = !ConfigManager.getConfig().captureUntitled;
    if (turnOn) {
        const choice = await vscode.window.showInformationMessage('Save untitled tabs automatically?', { modal: true, detail: CAPTURE_NOTICE }, TURN_ON);
        if (choice !== TURN_ON) {
            return;
        }
    }
    await ConfigManager.update('captureUntitled', turnOn);
    void vscode.window.showInformationMessage(`AutoScribe: Untitled tab capture is now ${turnOn ? 'on' : 'off'}.`);
}
