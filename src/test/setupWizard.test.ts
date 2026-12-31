import * as assert from 'assert';
import { validateRepoName } from '../setupWizard';

suite('SetupWizard', () => {
    test('accepts names GitHub keeps unchanged', () => {
        assert.strictEqual(validateRepoName('autoscribe-notes'), undefined);
        assert.strictEqual(validateRepoName(' My.Notes_2 '), undefined);
    });

    test('rejects names that would leave the chosen folder or be rewritten by GitHub', () => {
        for (const name of ['', '  ', '..', '.', '../x', 'a\\b', 'my notes', 'notlarım', 'notes.git', 'x'.repeat(101)]) {
            assert.ok(validateRepoName(name), `'${name}' should be rejected`);
        }
    });
});
