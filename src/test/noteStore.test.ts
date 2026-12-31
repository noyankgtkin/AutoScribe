import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NoteStore, noteFileName } from '../noteStore';

class MemoryState {
    private values = new Map<string, any>();
    public get<T>(key: string, fallback: T): T { return this.values.has(key) ? this.values.get(key) : fallback; }
    public async update(key: string, value: any): Promise<void> { this.values.set(key, JSON.parse(JSON.stringify(value))); }
}

const TAB = 'untitled:Untitled-1';

suite('NoteStore', () => {
    let folder: string;
    let state: MemoryState;
    let store: NoteStore;

    const notes = (): string[] => fs.readdirSync(path.join(folder, 'inbox')).map(f => fs.readFileSync(path.join(folder, 'inbox', f), 'utf8')).sort();

    setup(() => {
        folder = fs.mkdtempSync(path.join(os.tmpdir(), 'autoscribe-store-'));
        state = new MemoryState();
        store = new NoteStore(state);
    });
    teardown(() => fs.rmSync(folder, { recursive: true, force: true }));

    test('names files after the date and time only, never after the content', () => {
        assert.strictEqual(noteFileName(new Date(2026, 11, 31, 9, 5)), '2026-12-31-0905-note.md');
        store.save(TAB, 'secret title', folder);
        assert.match(fs.readdirSync(path.join(folder, 'inbox'))[0], /^\d{4}-\d{2}-\d{2}-\d{4}-note\.md$/);
    });

    test('updates the same file while the same tab is edited', () => {
        store.save(TAB, 'first', folder);
        store.save(TAB, 'completely different', folder);
        assert.deepStrictEqual(notes(), ['completely different']);
    });

    test('reports whether anything was written', () => {
        assert.strictEqual(store.save(TAB, 'text', folder), true);
        assert.strictEqual(store.save(TAB, 'text', folder), false);
    });

    test('never replaces a note with blank text', () => {
        store.save(TAB, 'important', folder);
        assert.strictEqual(store.save(TAB, ' \n', folder), false);
        assert.deepStrictEqual(notes(), ['important']);
    });

    test('keeps the old note when a closed tab name is reused', () => {
        store.save(TAB, 'important old note', folder);
        store.release(TAB);
        store.save(TAB, 'something new', folder);
        assert.deepStrictEqual(notes(), ['important old note', 'something new']);
    });

    test('continues the same file when VS Code restores the tab after a restart', () => {
        store.save(TAB, 'important note', folder);
        new NoteStore(state).save(TAB, 'important note, continued', folder);
        assert.deepStrictEqual(notes(), ['important note, continued']);
    });

    test('keeps the old note when an unrelated tab has the same name after a restart', () => {
        store.save(TAB, 'important note', folder);
        new NoteStore(state).save(TAB, 'i', folder);
        assert.deepStrictEqual(notes(), ['i', 'important note']);
    });

    test('does not overwrite a note that was edited elsewhere', () => {
        store.save(TAB, 'draft', folder);
        const file = path.join(folder, 'inbox', fs.readdirSync(path.join(folder, 'inbox'))[0]);
        fs.writeFileSync(file, 'edited by hand');
        store.save(TAB, 'draft 2', folder);
        assert.deepStrictEqual(notes(), ['draft 2', 'edited by hand']);
    });

    const deleteNotes = (): void => fs.readdirSync(path.join(folder, 'inbox')).forEach(f => fs.rmSync(path.join(folder, 'inbox', f)));

    test('a deleted note does not come back while its tab is unchanged, not even after a restart', () => {
        store.save(TAB, 'unwanted', folder);
        deleteNotes();
        assert.strictEqual(store.save(TAB, 'unwanted', folder), false);
        assert.strictEqual(new NoteStore(state).save(TAB, 'unwanted', folder), false);
        assert.deepStrictEqual(notes(), []);
    });

    test('typing in the tab of a deleted note saves it again', () => {
        store.save(TAB, 'unwanted', folder);
        deleteNotes();
        store.save(TAB, 'unwanted, or maybe not', folder);
        assert.deepStrictEqual(notes(), ['unwanted, or maybe not']);
    });

    test('a new tab is saved even if its name and text match a deleted note', () => {
        store.save(TAB, 'same text', folder);
        deleteNotes();
        store.release(TAB);
        store.save(TAB, 'same text', folder);
        assert.deepStrictEqual(notes(), ['same text']);
    });

    test('gives two tabs written in the same minute separate files', () => {
        store.save(TAB, 'same', folder);
        store.save('untitled:Untitled-2', 'same', folder);
        assert.deepStrictEqual(notes(), ['same', 'same']);
    });
});
