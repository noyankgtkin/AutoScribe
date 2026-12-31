import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export const INBOX_FOLDER = 'inbox';
const STATE_KEY = 'autoscribe.untitledTabs';

interface SavedTab {
    file: string;
    /** Digest of the text last written for this tab; absent once the tab was closed. */
    digest?: string;
}

export interface KeyValueState {
    get<T>(key: string, defaultValue: T): T;
    update(key: string, value: unknown): Thenable<void>;
}

/** The content is deliberately left out: the name is fixed at the first pause, when the text is often half a word. */
export function noteFileName(when = new Date()): string {
    const two = (value: number): string => String(value).padStart(2, '0');
    const date = `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}`;
    return `${date}-${two(when.getHours())}${two(when.getMinutes())}-note.md`;
}

/** Whether `text` is plausibly an edit of `previous`: at least half of it is still there. */
function continues(previous: string, text: string): boolean {
    const limit = Math.min(previous.length, text.length);
    let prefix = 0;
    while (prefix < limit && previous[prefix] === text[prefix]) {
        prefix++;
    }
    let suffix = 0;
    while (suffix < limit - prefix && previous[previous.length - 1 - suffix] === text[text.length - 1 - suffix]) {
        suffix++;
    }
    return (prefix + suffix) * 2 >= previous.length;
}

function digestOf(text: string): string {
    return createHash('sha256').update(text).digest('hex');
}

function readIfExists(file: string): string | undefined {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (error: any) {
        if (error.code === 'ENOENT') {
            return undefined;
        }
        throw error;
    }
}

/**
 * Keeps one file per untitled tab. VS Code reuses names such as "Untitled-1", so a remembered file is
 * only overwritten when it still holds this tab's text. In doubt a new file is created: a duplicate
 * is better than a lost note. The exception is a note the user deleted: it stays deleted until its tab changes.
 */
export class NoteStore {
    private readonly written = new Map<string, string>();

    constructor(private readonly state: KeyValueState) { }

    /** Returns whether a file was written. */
    public save(tab: string, text: string, notesFolder: string): boolean {
        if (!text.trim()) {
            return false;
        }

        const inbox = path.join(notesFolder, INBOX_FOLDER);
        const known = this.savedTabs()[tab];
        if (known && path.dirname(known.file) === inbox) {
            const current = readIfExists(known.file);
            if (current === undefined && known.digest === digestOf(text)) {
                return false;
            }
            const last = this.written.get(tab);
            if (current !== undefined && (last === undefined ? continues(current, text) : current === last)) {
                if (current !== text) {
                    fs.writeFileSync(known.file, text, 'utf8');
                }
                this.remember(tab, known.file, text);
                return current !== text;
            }
        }

        this.remember(tab, this.create(inbox, text), text);
        return true;
    }

    /** The tab was closed, so its name may now be given to an unrelated tab. */
    public release(tab: string): void {
        this.written.delete(tab);
        const known = this.savedTabs()[tab];
        if (known) {
            void this.state.update(STATE_KEY, { ...this.savedTabs(), [tab]: { file: known.file } });
        }
    }

    private savedTabs(): Record<string, SavedTab> {
        return this.state.get<Record<string, SavedTab>>(STATE_KEY, {});
    }

    private remember(tab: string, file: string, text: string): void {
        this.written.set(tab, text);
        void this.state.update(STATE_KEY, { ...this.savedTabs(), [tab]: { file, digest: digestOf(text) } });
    }

    private create(inbox: string, text: string): string {
        fs.mkdirSync(inbox, { recursive: true });
        const { name, ext } = path.parse(noteFileName());
        for (let i = 1; ; i++) {
            const file = path.join(inbox, `${name}${i > 1 ? `-${i}` : ''}${ext}`);
            try {
                fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' });
                return file;
            } catch (error: any) {
                if (error.code !== 'EEXIST') {
                    throw error;
                }
            }
        }
    }
}
