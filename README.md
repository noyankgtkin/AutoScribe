# AutoScribe

AutoScribe backs up your notes from VS Code to a private GitHub repository.

Turn on untitled tab capture, open a tab and type. The note is saved to a folder on your computer and to your own repository, so it is still there after a restart.

## What it does

- Saves untitled tabs to the `inbox` folder of your notes, if you turn this on. The file stays there when you close the tab or restart.
- Saves files in your notes folder while you type.
- Commits your notes locally and pushes them to GitHub. You can turn GitHub sync off and keep everything on your computer.
- Fetches notes you wrote on another computer. If the same note was changed in both places, you get both versions.
- Retries failed uploads, and shows in the status bar whether a note has reached GitHub.

It only commits and pushes your notes folder, not the project you have open.

## Getting started

You need [Git](https://git-scm.com) and a GitHub account.

1. Click `AutoScribe: Setup Notes` in the status bar.
2. Sign in to GitHub.
3. Create a private repository for your notes, or connect an existing one.
4. Choose whether untitled tabs should be saved too.

To use the same notes on another computer, run the setup there, choose to connect an existing repository and pick an empty folder.

## Before you turn on untitled tab capture

Capture is off by default. When you turn it on, it applies to untitled tabs in every VS Code window, whichever project is open.

With GitHub sync on, the content of those tabs is uploaded to your repository. That includes passwords, access keys, company code and customer data if you type or paste them there. Uploaded text stays in the Git history even after you delete the note.

AutoScribe does not check or filter what you write. You are responsible for what you put in these tabs and for following your employer's rules. The software comes without warranty, see the [license](LICENSE).

You can turn capture on or off at any time with `AutoScribe: Toggle Untitled Tab Capture`.

## Commands

| Command | What it does |
| :--- | :--- |
| `AutoScribe: Setup Notes Backup` | Runs the setup. |
| `AutoScribe: Backup Now` | Backs up the notes folder right away. |
| `AutoScribe: Toggle Auto-Backup` | Turns automatic backup on or off. |
| `AutoScribe: Toggle Untitled Tab Capture` | Turns saving of untitled tabs on or off. |
| `AutoScribe: Toggle GitHub Sync` | Turns GitHub sync on or off. Notes written while it is off are uploaded when you turn it back on. |

## Deleting notes

Delete the file from the notes folder. With GitHub sync on, it is also removed from the repository and from your other computers the next time they sync.

Closing or emptying an untitled tab does not delete its note. If the tab of a deleted note is still open, the note stays deleted until you type in that tab again.

A deleted note can still be found in the Git history. If you saved a password by mistake, change the password.

## Status bar

| Text | Meaning |
| :--- | :--- |
| `AutoScribe (14:30)` with a check mark | Saved on this computer and on GitHub. |
| `AutoScribe (14:30)` with a disk icon | Saved on this computer only. |
| `AutoScribe: Not on GitHub` | Saved on this computer, but the upload failed. Hover to see why. |
| `AutoScribe: Error` | The backup failed. Hover to see why. |

Click the status bar item to back up immediately.

## Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `autoscribe.enabled` | `true` | Turns all automatic behaviour on or off. |
| `autoscribe.notesFolder` | | Path of your notes folder. The setup fills this in. |
| `autoscribe.captureUntitled` | `false` | Save untitled tabs from every window. |
| `autoscribe.autoSaveNotes` | `true` | Save files in the notes folder while you type. |
| `autoscribe.backupMode` | `onSave` | When to back up: `onSave`, `interval`, `both` or `manual`. |
| `autoscribe.intervalMinutes` | `15` | Minutes between backups in `interval` and `both` mode. |
| `autoscribe.gitAutoPush` | `true` | Sync with GitHub. |
| `autoscribe.pushStrategy` | `onCommit` | When to sync: `onCommit`, `interval` or `manual`. |
| `autoscribe.pushIntervalMinutes` | `15` | Minutes between syncs when the strategy is `interval`. |
| `autoscribe.commitMessagePrefix` | `AutoScribe Backup:` | Start of each commit message. |
| `autoscribe.syncOnStartup` | `true` | Back up and fetch notes when VS Code starts. |

## License

[MIT](LICENSE)
