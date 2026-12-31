import * as assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { WorkspaceMemoryService } from '../workspaceMemoryService';

class MockExtensionContext {
    private state: Record<string, any> = {};

    public globalState = {
        get: <T>(key: string, defaultValue?: T): T => {
            return (this.state[key] !== undefined ? this.state[key] : defaultValue) as T;
        },
        update: (key: string, value: any): Thenable<void> => {
            this.state[key] = value;
            return Promise.resolve();
        }
    };
}

suite('WorkspaceMemoryService Unit Tests', () => {
    test('remembers folders once, most recent last, and skips missing ones', async () => {
        const mockContext = new MockExtensionContext() as any;
        const base = fs.mkdtempSync(path.join(os.tmpdir(), 'autoscribe-mem-test-'));
        const [a, b] = ['a', 'b'].map(name => path.join(base, name));
        fs.mkdirSync(a);
        fs.mkdirSync(b);
        try {
            for (const folder of [a, b, a]) {
                await WorkspaceMemoryService.addKnownNotesWorkspace(mockContext, folder);
            }
            assert.deepStrictEqual(WorkspaceMemoryService.getKnownNotesWorkspaces(mockContext), [b, a]);
            fs.renameSync(a, a + '-gone');
            assert.deepStrictEqual(WorkspaceMemoryService.getKnownNotesWorkspaces(mockContext), [b]);
            fs.renameSync(a + '-gone', a);
            assert.deepStrictEqual(WorkspaceMemoryService.getKnownNotesWorkspaces(mockContext), [b, a]);
        } finally {
            fs.rmSync(base, { recursive: true, force: true });
        }
    });
});
