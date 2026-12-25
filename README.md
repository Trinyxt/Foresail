<img src="src/assets/logo.svg" width="88" alt="">

# Foresail

A desktop app that runs the coding agents already installed on your computer: Claude Code, Codex, and anything else you can start from a terminal.

**[Download for Windows](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe)**

The installer isn't signed, so Windows may warn you. Choose "More info", then "Run anyway".

## Working on it

```
npm install
npm run tauri dev      # the app
npm run dev            # just the interface, in a browser, with sample threads
npm run installer      # one file to share, in release/
```

## Releasing a new version

Change `version` in `package.json` and push to `main`. GitHub builds the installer, tries it out and publishes it as a release. Pushes that don't change the version don't release anything.

## Where things are

| | |
| --- | --- |
| `src-tauri/src/agents.rs` | Starts and stops agents, streams their output |
| `src-tauri/src/git.rs` | Branch, changes, separate copies, commits |
| `src-tauri/src/terminal.rs`, `src/lib/terminals.ts` | A shell for each thread |
| `src/lib/agy.ts` | The models and limits Gemini reports, through Google's `agy` |
| `src/lib/adapters.ts` | Turns each agent's output into thread entries. A new kind of agent goes here |
| `src/lib/runner.ts` | Turns, queueing, starting one task with several agents |
| `src/lib/commands.ts` | What `/` offers in the message box |
| `src/lib/claude.ts`, `src-tauri/src/extras.rs` | Your instructions, tools and skills for Claude |
| `src/lib/team.ts` | What the planner, coder and checker are told. `runner.ts` hands over between them |
| `src/lib/usage.ts`, `src/components/Usage.tsx` | Tokens per thread, and how much of each account's limits is used |
| `src/lib/providers.ts`, `src-tauri/src/providers.rs` | Services used with your own API key, through Claude Code or Codex. Keys are in Windows Credential Manager |
| `src/components/Panes.tsx`, `SideChat.tsx` | Split view, and the `/btw` chat |
| `src-tauri/src/saved.rs` | What's kept on disk: `state.json`, and a file for each conversation in `chats` |
| `src/lib/importer.ts`, `src-tauri/src/import.rs` | Copying chats in from Claude Desktop, or a claude.ai export |
| `src/lib/files.ts`, `src-tauri/src/files.rs` | Attached pictures and files |
| `src/components/Sidebar.tsx`, `LeadWire.tsx` | The wires |
| `installer/` | The app that installs, updates and removes Foresail. `build.mjs` packs the main app into it |
| `src/lib/folders.ts` | Sidebar folders, where each row goes, and dragging |

Chats are saved in the app's data folder as `state.json`, with attached pictures beside it in `uploads`. Separate copies go in `~/.foresail/worktrees`, and chats without a folder each work in one under `~/.foresail/chats`.

The app used to be called Swag Harness, then Patchbay, so older chats may still work in `~/.patchbay`. Its identifier is still `com.swagharness.app`, because that decides where threads are saved.
