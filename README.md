<img src="src/assets/logo.svg" width="88" alt="">

# Foresail

One Windows app for Claude Code, Codex, Gemini, OpenCode and any other coding agent you run from a terminal. It uses the agents already on your PC and the accounts you're signed in to, so there's no new account to make.

**[Download for Windows](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe)** or see [what's new](CHANGELOG.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="A chat in Foresail where Claude has split a task between subagents. A panel on the right lists what each one is doing, and the sidebar shows chats with other agents.">
</picture>

## Get started

1. Install at least one agent and sign in to it.

   | Agent | Command it needs |
   | --- | --- |
   | [Claude Code](https://code.claude.com/docs/en/setup) | `claude` |
   | [Codex](https://developers.openai.com/codex/cli) | `codex` |
   | Gemini, through Google's Antigravity CLI | `agy` |
   | [OpenCode](https://opencode.ai) | `opencode` |

   Add anything else that starts from a terminal under **Agents**.
2. [Download Foresail](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe) and open it. The installer isn't signed, so Windows may warn you. Choose **More info**, then **Run anyway**.
3. Pick a project folder, or none, and say what you want done.

New versions download in the background and install when you close the app.

### What the version numbers mean

In a version like 0.14.2:

- **The middle number** goes up when there's something new. It isn't a decimal, so 0.14 comes after 0.13, and 0.100 would come after 0.99.
- **The last number** goes up when a release only fixes things. It starts again at 0 with the next new feature.
- **The first number** stays at 0 until Foresail is ready to be called 1.0.

## What you can do

### Run several agents

- **Side by side.** Give one task to several agents and watch them in split view. In a Git project, each works in its own copy.
- **Keep the winner.** Compare what each one changed and bring the version you like into your project.
- **Teams.** One model plans, another writes the code and a third checks it. They can be from different companies.
- **Subagents.** `/swarm` splits a big task between lots of subagents. A panel on the side shows what each is doing, step by step. They can use a cheaper model than the chat, which you pick in Settings.
- **Subchats.** Start a chat under another one, and they stay together in the sidebar. Agents can start them too, for work that can happen at the same time, and hear back when it's done.
- **Workspaces.** Put project folders together, such as an app and its website, and one chat can work in all of them.
- **Boss chats.** Give one chat a big job. It splits it between other chats, checks their work and puts it together, and only asks you what it has to. They share a token limit, and the boss reads their replies in one go to use less of it.
- **Skills for every agent.** Set up a skill once, for Claude or Codex, and every agent can use it.
- **Hidden keys.** Agents can use a key without it being in the chat. They only get its name, and Windows keeps the rest.
- **Chats in their own window.** Put one on your other screen while you work in the rest.
- **Second opinions.** Have another company's model check what an agent changed, with one click. It only gets your messages and the changes, so it's cheap, and the agent can fix what it finds.
- **Chats that talk to each other.** An agent can look up your other chats, read them and send them messages, whichever agent they use. It can't get another chat to do something it isn't allowed to do itself. There's a switch for it in Settings.
- **On another computer.** Pick a folder on a Linux or macOS computer you can reach over SSH, and agents work on its files, terminal and Git. Nothing has to be installed there, because the agents stay on your PC. Everything goes through one connection that stays open, so firewalls that limit how often you connect aren't a problem. Pick it under "Runs on", for a new chat or one you've already started. Keys, passphrases and passwords all work.
- **Goals.** `/goal` keeps an agent going until the task is done and checked, for as many rounds as you allow.

### Stay in charge

- **Permissions.** Choose whether an agent asks first, edits freely, decides for itself or never asks. Or have it agree on a plan with you before it starts.
- **Changes.** See what changed in the project and commit it.
- **Previews.** Watch the page or app you're building next to the chat, and attach a picture of it to your message with one click.
- **Point and change.** Click a part of the page in the preview and say what should be different. The agent gets the exact part, so it doesn't have to look for it.
- **Agents see their work.** Agents open the page they're building, look at it, try it and fix what's wrong. They only get to pages on your computer.
- **Token limits.** `/limit 2M` makes a chat stop and ask you when it gets there. Goals can have a limit too, in Settings.
- **Undo.** Put files back to how they were before any message, and redo it if you change your mind. Files you edited too are left alone unless you say otherwise. Needs [Git](https://git-scm.com).
- **Alerts.** Windows tells you when a chat finishes, fails or needs you.
- **Usage.** See how many tokens each chat used and how close your accounts are to their limits, plus any resets you have saved in Codex.
- **Runs in the tray.** Turn on "Keep running when closed" in Settings, and agents carry on after you close the window, without using your graphics card.
- **Free checks.** Give a project its test command in Settings, and Foresail runs it whenever an agent has changed files. A pass costs no tokens, and a failure sends the agent only the errors to fix. `/goal` keeps going until they pass.
- **GitHub's checks.** When they fail on a pull request a chat opened, the agent gets the errors, fixes them and pushes again. Nothing is ever merged. This needs GitHub's own program, `gh`.
- **Project notes.** Agents write down what they find out about a project, and every new chat there starts with it instead of working it out again. You can read and change them in Settings.
- **Copies ready to run.** Choose a setup command and the files a separate copy of your project needs, like `.env`, and Foresail gets it ready before the agent starts.
- **Send now.** Correct an agent while it works, instead of waiting until it's done.
- **Point at files.** Type `@` and part of a name to show an agent which file you mean, in the project or anywhere on your PC.
- **Comment on changes.** Point at a changed line, say what's wrong, and send all your comments together.
- **Carry on after limits.** A chat that hits a usage limit waits, and carries on by itself when the limit resets. You can also cancel, or hand it to another agent straight away.
- **No going in circles.** When the same thing keeps failing in the same way, Foresail tells Claude to try something else, or warns you with other agents.
- **Shorter chats.** Long chats use more tokens for every message. Foresail offers to shrink one to a summary the agent carries on from, and you can still read all of it.
- **What uses your tokens.** Click a chat's token count to see what fills it, and where to switch off what you don't need.
- **Automatic models.** Small work goes to a cheap model and hard work to a strong one. A chat that gets stuck moves up.

### Work your way

- **Profiles.** Save an agent, model, effort and instructions under a name like "Reviewer", then pick it with one click.
- **Tools set up once.** Add an MCP tool in Settings and Claude, Codex and OpenCode can all use it. Foresail points out the ones nobody uses, since they can cost tokens in every message.
- **Six looks.** Pick one for light and one for dark in Settings, from soft green to true black. Each agent's wire can be any colour too.
- **From your phone.** Read and answer chats, allow commands and start new ones while they run on your PC. Switch it on in Settings, under **Remote**, and scan the code. Your PC has to stay on with Foresail open.
- **Side questions.** `/btw` asks something in a second chat without interrupting the first.
- **Terminal.** Every chat has one, already in the right folder.
- **Find anything.** Ctrl+K searches your chats and the words inside them.
- **Bring your chats.** Import them from Claude, ChatGPT, Codex, Gemini and Factory Droid.
- **Your own API keys.** Add any service that works with Claude Code or Codex, such as OpenRouter. Give it the address where the service lists reasoning levels, and each model gets the right effort selector.

### What works with which agent

Foresail can only do what each agent's command allows.

| | Claude | Codex | Gemini | OpenCode and others |
| --- | :---: | :---: | :---: | :---: |
| Chats, split view, undo, `/goal` | Yes | Yes | Yes | Yes |
| Can stop and ask you first | Yes | No, "Ask first" makes it read-only | No, uses its own settings | No, uses its own settings |
| Teams | Yes | Yes | Yes | No |
| Shows subagents, `/swarm` | Yes | Yes | No | No |
| Stop a single subagent | Yes | No | No | No |
| Account limits | Yes | Yes | Yes | No |
| `/btw`, profiles | Yes | Yes | Yes | Yes |
| Tools set up in Foresail | Yes | Yes | No | OpenCode only |
| Start subchats, message other chats, boss chats | Yes | Yes | No | OpenCode only |
| Work on another computer | Yes | Yes | No | OpenCode only |
| Your own instructions | Yes | No | No | No |
| Your own skills | Yes | Yes | Yes | Yes |

## Commands

Type `/` in the message box to see them all, along with the agent's own.

| Command | |
| --- | --- |
| `/goal` | Keep going until it's done and checked. `/goal stop` ends it |
| `/swarm` | Split a big task between lots of subagents. Say how many if you want a certain number |
| `/limit 2M` | Stop and ask you after this many tokens. `/limit off` takes it away |
| `/loop 5m` | Send the same message every five minutes, or however often you like. `/loop stop` ends it |
| `/plan` | Agree on a plan before anything is changed |
| `/grill-me` | Have the agent ask you questions before it starts |
| `/review` | Look for bugs in the changes |
| `/window` | Open the chat in its own window, or put it back |
| `/key` | Give agents a key without putting it in the chat |
| `/second-opinion` | Have another model look at the changes |
| `/commit`, `/pr` | Have the agent commit the changes or open a pull request |
| `/diff`, `/branch` | Show the changes, or list and start branches |
| `/compact` | Shrink a long chat to a summary, to save tokens |
| `/btw` | Ask something on the side |
| `/fork` | Carry on from here in a new chat |
| `/export` | Save the chat to your Downloads folder |

Start a message with `!` to run a terminal command yourself, like `!git status`.

`/goal`, `/swarm` and `/loop` can use up your limits quickly. Settings has limits for how many rounds and tokens a goal may take.

### Shortcuts

| Keys | |
| --- | --- |
| Ctrl+N | New chat |
| Ctrl+K | Search |
| Ctrl+B | Sidebar |
| Ctrl+J | Terminal |
| Ctrl+D | Changes |
| Ctrl+, | Settings |
| Esc | Stop the agent, from the message box |

## Privacy

Your chats and settings stay on your PC, in `%APPDATA%\Foresail`. API keys, and the ones you hide from chats, are kept in Windows Credential Manager. An agent can still read a hidden key when it runs something with it, so only give it ones it may use. What you send goes to the agent you picked, under that company's terms.

Foresail itself only goes online for these:

- **GitHub,** to look for updates and download them.
- **The remote control relay,** only if you switch that on. Messages are encrypted between your PC and phone, so the relay can't read them, and it doesn't keep them.
- **Services you added an API key for,** to list their models.
- **Pictures from the web,** when an agent puts one in a reply.

- **Computers you add over SSH,** when you work on them. Foresail uses the `ssh` that comes with Windows, with your own keys and settings. Passwords you have it remember are kept in Windows Credential Manager. Agents, their sign-ins, API keys and tools all stay on your PC.

Undo and comparing versions only work on your own PC. Files you attach to a chat on another computer are copied to `.foresail/files` there.

Chats that work in a copy of a project keep it in `.foresail\worktrees` in your user folder. Chats without a project work in `.foresail\chats`.

## Build it yourself

You need [Node.js](https://nodejs.org) 24 and [what Tauri needs on Windows](https://tauri.app/start/prerequisites/#windows), which includes Rust.

```sh
npm install
npm run tauri dev    # the app
npm run dev          # only the interface, in a browser, with sample chats
npm test             # the tests
npm run installer    # the installer, in release/
```

It's made with [Tauri](https://tauri.app), React and TypeScript, and most of the code was written with [Claude](https://claude.com/claude-code).

| Folder | |
| --- | --- |
| `src` | The interface, and how each agent is run and read. To support a new kind of agent, start with `src/lib/adapters.ts` |
| `src-tauri` | The Rust part, which starts agents and handles files, Git and updates |
| `src/phone`, `phone` | The phone page |
| `relay` | The relay between PC and phone, a Cloudflare Worker |
| `installer` | The installer |

### Use your own relay

1. Change `name` in `relay/wrangler.jsonc` if you like.
2. Put your address in `.env.production`, and in `connect-src` in `src-tauri/tauri.conf.json`.
3. Run `npm run phone`, then `npx wrangler deploy` in `relay`.

### Release a version

Change `version` in `package.json`, describe it in `CHANGELOG.md` and push to `main`. GitHub tests it, builds the installer and publishes it.

## Contributing

Pull requests are welcome. Run `npm test` before you send one, and add a test if you change how agents are run.

## License

[MIT](LICENSE)
