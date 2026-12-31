# Commands and shortcuts

[All guides](README.md)

Type `/` in the message box to see every command, along with the agent's own.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/commands-dark.png">
  <img src="images/commands-light.png" width="620" alt="The list of commands that shows up after typing a slash.">
</picture>

## Commands

**Get work done**

| Type | To |
| --- | --- |
| `/plan` | Agree on a plan before anything is changed |
| `/grill-me` | Have the agent ask you questions before it starts |
| `/goal <task>` | Keep going until it's done and checked. `/goal stop` ends it |
| `/swarm <task>` | Split a big task between lots of subagents. Claude and Codex only |
| `/loop 5m <message>` | Send the same message every five minutes. `/loop stop` ends it |
| `/btw <question>` | Ask something on the side |

**Check and finish it**

| Type | To |
| --- | --- |
| `/changes` | See what changed in the project |
| `/diff` | Show the changes as a git diff |
| `/review` | Have the agent look for bugs in the changes |
| `/second-opinion` | Have another model look at the changes |
| `/commit` | Have the agent commit the changes |
| `/pr` | Have the agent open a pull request |
| `/branch` | List branches, or start one with `/branch <name>` |

**Change the chat**

| Type | To |
| --- | --- |
| `/model`, `/effort` | Choose the model, or how hard it thinks |
| `/limit 2M` | Stop and ask you after this many tokens. `/limit off` takes it away |
| `/compact` | Shrink a long chat to a summary, to save tokens |
| `/fork` | Carry on from here in a new chat |
| `/clear` | Start fresh in a new chat, and keep this one |
| `/rename` | Rename the chat |
| `/export` | Save the chat to your Downloads folder |

**Open something**

| Type | To |
| --- | --- |
| `/terminal` | Open the terminal |
| `/subagents` | See what the subagents are doing |
| `/window` | Open the chat in its own window, or put it back |
| `/resume` | Find another chat |
| `/memory` | See what your agents remember about the project |
| `/theme` | Change the colours, or make a theme of your own |
| `/key` | Give agents a key without putting it in the chat |
| `/login` | Sign in to Claude or Codex |

## In the message box

| Type | To |
| --- | --- |
| `@` | Point at a file |
| `!` | Run a terminal command yourself, like `!git status` |

## Shortcuts

| Press | To |
| --- | --- |
| Ctrl+N | Start a new chat |
| Ctrl+K | Search chats and actions |
| Ctrl+, | Open Settings |
| Ctrl+B | Show or hide the sidebar |
| Ctrl+D | Show or hide changes |
| Ctrl+J | Show or hide the terminal |
| Esc | Stop the agent, from the message box |
| F2 | Rename the chat you're on in the sidebar |
| Delete | Delete the chat you're on in the sidebar |
| Ctrl+click | Select a chat |
| Shift+click | Select every chat up to one |

Prefer **Ctrl+Enter** to send? Change **Send with** in **General** in Settings.
