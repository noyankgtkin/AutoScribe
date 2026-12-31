# Change Log

All notable changes to the "AutoScribe" extension will be documented in this file.

## [0.1.0] - 2026-12-31

### Added
- **Untitled tab capture:** Optionally saves unsaved tabs of every window to the `inbox` folder of your notes. Off until you turn it on.
- **GitHub sync toggle:** "AutoScribe: Toggle GitHub Sync" keeps notes on this computer only until you turn it back on.
- Files inside the notes folder are saved while you type.
- Notes from other computers are fetched and merged; conflicting notes are kept in both versions.
- Setup suggests a folder, warns before connecting a public repository and lists more than 100 repositories.
- Uploads use the GitHub sign-in of VS Code, so Git needs no separate credentials.

### Changed
- AutoScribe works on your notes folder only, from every window. "Backup Now" no longer commits the project you have open.
- The `.autoscribe` marker file is no longer used. Folders created by the setup keep working.
- `autoscribe.syncOnStartup` is now on by default, and settings can only be changed in user settings.

### Fixed
- Setup could change the remote of a surrounding repository and upload its code to the notes repository.
- Setup could overwrite the `main` branch of an existing repository.
- Failed uploads and failed setups were reported as successful.
- Notes changed during a running backup were skipped until the next save.
- Deleting a note was not backed up until another note was saved.
- Unresolved merge conflicts were committed.
- A Git command that never finished blocked all later backups.
- On Windows, a `git.exe` inside the opened folder could be run instead of the installed Git.

## [0.0.4] - 2026-07-31

### Changed
- Updated official modern logo icon for VS Code Marketplace release.

## [0.0.3] - 2026-07-31

### Changed
- Updated Marketplace categories to `SCM Providers` and `Notebooks` for better discoverability.

## [0.0.2] - 2026-07-31

### Added
- Official modern logo icon for VS Code Marketplace release.

## [0.0.1] - 2026-07-31

### Added
- **Zero-Setup GitHub Onboarding:** Built-in OAuth integration and automated private repository creation.
- **Company Project Protection:** Smart `.autoscribe` workspace detection that safely disables auto-backup on non-notes repositories (`AutoScribe: Ignored`).
- **Isolated Workspace Opening:** Automatically opens notes workspaces in a new, independent VS Code window (`forceNewWindow: true`).
- **Global Notes Memory:** Persistent memory of user's notes workspaces across VS Code sessions.
- **Flexible Backup & Push Modes:** Configurable backup triggers (`onSave`, `interval`, `both`, `manual`) and GitHub push interval controls.
- **Status Bar Indicator:** Live status updates, time of last backup, and clickable wizard controls.
