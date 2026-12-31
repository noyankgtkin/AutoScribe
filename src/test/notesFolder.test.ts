import * as assert from 'assert';
import * as path from 'path';
import { chooseNotesFolder, isInside } from '../notesFolder';

const at = (...parts: string[]): string => path.resolve(path.sep, ...parts);

suite('Notes folder', () => {
    test('an unrelated open project never becomes the notes folder', () => {
        assert.strictEqual(chooseNotesFolder([at('company')], '', []), undefined);
        assert.strictEqual(chooseNotesFolder([at('company')], at('notes'), []), at('notes'));
    });

    test('an open folder that was set up for notes wins over the default', () => {
        assert.strictEqual(chooseNotesFolder([at('second')], at('notes'), [at('notes'), at('second')]), at('second'));
    });

    test('folders set up by earlier versions keep working without the setting', () => {
        assert.strictEqual(chooseNotesFolder([], '', [at('old'), at('newer')]), at('newer'));
    });

    test('a relative setting is ignored', () => {
        assert.strictEqual(chooseNotesFolder([], 'notes', []), undefined);
    });

    test('isInside accepts nested files only', () => {
        assert.strictEqual(isInside(at('notes'), at('notes', 'a', 'b.md')), true);
        assert.strictEqual(isInside(at('notes'), at('notes')), false);
        assert.strictEqual(isInside(at('notes'), at('notes-old', 'b.md')), false);
        assert.strictEqual(isInside(at('notes'), at('notes', '.git', 'COMMIT_EDITMSG')), false);
        assert.strictEqual(isInside(at('notes'), at('notes', '..draft.md')), true);
    });
});
