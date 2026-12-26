<img src="src/assets/logo.svg" width="80" alt="">

# Foresail

Run Claude Code, Codex, Gemini and other coding agents side by side in one Windows app. It uses the agents already on your computer and the accounts you're signed in to.

**[Download for Windows](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="A chat with Claude in Foresail. Claude is asking whether it may run a command, while Codex works on something else in the sidebar.">
</picture>

## What it does

- **Several agents at once.** Give the same task to more than one and watch them in split view, or keep separate chats going in different projects.
- **Keep the winner.** Compare what each agent changed and bring one version into your project. It can be undone.
- **Search.** Ctrl+K finds chats, and words inside messages.
- **Teams.** One model plans, another writes the code and a third checks it. You pick who does what, and they can be from different companies.
- **Subagents.** See what each helper an agent starts is doing, step by step, and stop one of Claude's without stopping the rest.
- **You stay in charge.** Agents can ask before they change files or run commands, or plan first and wait for your go-ahead.
- **Alerts.** Windows tells you when a chat finishes, fails or needs you. Click the alert to open that chat.
- **Remote control.** Read and answer your chats from your phone while they run on your PC. Off until you switch it on in Settings, and encrypted so the server in between can't read them.
- **Changes and branches.** See what changed in the project, commit it, or give a chat its own copy of the project so agents don't get in each other's way.
- **Undo.** Put files back to how they were before any message, and redo it if you change your mind. Your own edits and git history are left alone. Needs [Git](https://git-scm.com).
- **A terminal in every chat,** already in the right folder.
- **Goals and swarms.** Type `/goal` to keep an agent going until the task is done and checked, or `/swarm` to split a big task between lots of subagents at once.
- **Side questions.** Type `/btw` to ask something in a second chat without interrupting the first.
- **Usage.** See how many tokens each chat used, and how close each account is to its limits.
- **Your own API keys.** Add any service that works with Claude Code or Codex. Keys are kept in Windows Credential Manager.
- **Import.** Bring in chats from Claude, ChatGPT, Codex and Gemini.

See [what changed in each version](CHANGELOG.md).

## Getting started

1. Install at least one agent and sign in to it:

   | Agent | Command it needs |
   | --- | --- |
   | [Claude Code](https://code.claude.com/docs/en/setup) | `claude` |
   | [Codex](https://developers.openai.com/codex/cli) | `codex` |
   | Gemini, through Google's Antigravity CLI | `agy` |
   | [OpenCode](https://opencode.ai) | `opencode` |

   Anything else you can start from a terminal can be added under Agents.
2. [Download Foresail](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe) and open it. It isn't signed, so Windows may warn you. Choose "More info", then "Run anyway".
3. Pick a project folder, or none, and say what you want done.

Foresail downloads new versions in the background and installs them when you close it.

### Shortcuts

| Keys | |
| --- | --- |
| Ctrl+N | New chat |
| Ctrl+K | Search |
| Ctrl+B | Show or hide the sidebar |
| Ctrl+J | Terminal |
| Ctrl+D | What changed in the project |
| Ctrl+, | Settings |

## Where your things are kept

Chats and settings stay on your computer, in `%APPDATA%\com.swagharness.app`. What you send goes to the agent you picked, under that company's terms. Foresail itself only contacts GitHub, to look for updates, and the relay if you switch on remote control. The relay passes on encrypted messages and doesn't keep them.

Copies of projects go in `~/.foresail/worktrees`, and chats without a project work in `~/.foresail/chats`.

## Building it yourself

You need [Node.js](https://nodejs.org) 24 and [what Tauri needs on Windows](https://tauri.app/start/prerequisites/#windows), which includes Rust.

```
npm install
npm run tauri dev      # the app
npm run dev            # only the interface, in a browser, with sample chats
npm run installer      # the installer, in release/
```

It's built with [Tauri](https://tauri.app), React and TypeScript. The interface is in `src`, the part that starts agents and handles files is in `src-tauri`, and the installer is in `installer`. To support a new kind of agent, start with `src/lib/adapters.ts`.

To release a new version, change `version` in `package.json` and push to `main`. GitHub builds the installer, tests it and publishes it.

### The relay

Remote control goes through a small relay, a Cloudflare Worker in [relay](relay) that also serves the phone page. `npm run phone` builds the page, and `npx wrangler deploy` in `relay` puts both online. To use your own, change the address in `.env.production` and in `connect-src` in `src-tauri/tauri.conf.json`.

## License

[MIT](LICENSE)
