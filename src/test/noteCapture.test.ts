import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { NoteCapture, NoteCaptureOptions } from '../noteCapture';
import { NoteStore } from '../noteStore';
import { until } from './testUtils';

async function type(document: vscode.TextDocument, text: string): Promise<void> {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(document.lineCount, 0), text);
    assert.ok(await vscode.workspace.applyEdit(edit));
}

suite('NoteCapture', function () {
    this.timeout(20000);
    let folder: string;
    let capture: NoteCapture | undefined;
    let saves: number;

    const inbox = (): string[] => {
        const dir = path.join(folder, 'inbox');
        return fs.existsSync(dir) ? fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')) : [];
    };
    const start = (overrides: Partial<NoteCaptureOptions> = {}): NoteCapture => {
        const values = new Map<string, any>();
        const store = new NoteStore({ get: (k, d) => values.get(k) ?? d, update: async (k, v) => { values.set(k, v); } });
        capture = new NoteCapture(store, {
            getNotesFolder: () => folder,
            captureUntitled: () => true,
            autoSaveNotes: () => true,
            onSaved: () => { saves++; },
            onError: message => assert.fail(message),
            delayMs: 100,
            ...overrides
        });
        return capture;
    };

    setup(() => {
        folder = fs.mkdtempSync(path.join(os.tmpdir(), 'autoscribe-capture-'));
        saves = 0;
    });
    teardown(async () => {
        capture?.dispose();
        capture = undefined;
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    });

    test('writes an unsaved tab to the notes folder without any save command', async () => {
        start();
        const document = await vscode.workspace.openTextDocument({ content: '' });
        await vscode.window.showTextDocument(document);
        await type(document, 'never saved by hand');
        await until(() => inbox().length === 1, 'the note file');
        assert.deepStrictEqual(inbox(), ['never saved by hand']);
        assert.strictEqual(document.isUntitled, true);
        assert.ok(saves > 0);
    });

    test('keeps the note when the tab is discarded right after typing', async () => {
        start({ delayMs: 60000 });
        const document = await vscode.workspace.openTextDocument({ content: '' });
        await vscode.window.showTextDocument(document);
        await type(document, 'typed then closed');
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        capture!.flush();
        assert.deepStrictEqual(inbox(), ['typed then closed']);
    });

    test('writes nothing while capture is off', async () => {
        start({ captureUntitled: () => false });
        const document = await vscode.workspace.openTextDocument({ content: '' });
        await vscode.window.showTextDocument(document);
        await type(document, 'private');
        capture!.flush();
        assert.deepStrictEqual(inbox(), []);
    });

    test('picks up tabs that were already open when capture starts', async () => {
        const document = await vscode.workspace.openTextDocument({ content: 'was already here' });
        await vscode.window.showTextDocument(document);
        start().captureOpenTabs();
        capture!.flush();
        assert.ok(inbox().includes('was already here'));
    });

    test('saves edited files inside the notes folder and leaves other files alone', async () => {
        const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoscribe-outside-'));
        const inside = path.join(folder, 'note.md');
        const outside = path.join(outsideDir, 'code.js');
        fs.writeFileSync(inside, '');
        fs.writeFileSync(outside, '');
        start();
        const [note, code] = [await vscode.workspace.openTextDocument(inside), await vscode.workspace.openTextDocument(outside)];
        await type(code, 'code');
        await type(note, 'note');
        await until(() => fs.readFileSync(inside, 'utf8') === 'note', 'the note to be saved');
        assert.strictEqual(fs.readFileSync(outside, 'utf8'), '');
        await vscode.window.showTextDocument(code);
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        fs.rmSync(outsideDir, { recursive: true, force: true, maxRetries: 5 });
    });
});
