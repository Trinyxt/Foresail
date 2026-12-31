# Your first chat

[All guides](README.md)

## Install an agent

Foresail runs agents that are already on your PC, so you need at least one.

1. Install one of these:

   | Agent | Command Foresail looks for |
   | --- | --- |
   | [Claude Code](https://code.claude.com/docs/en/setup) | `claude` |
   | [Codex](https://developers.openai.com/codex/cli) | `codex` |
   | Gemini, through Google's Antigravity CLI | `agy` |
   | [OpenCode](https://opencode.ai) | `opencode` |

2. Open a terminal, run its command and sign in.

Using something else? You can [add any agent](agents.md#add-an-agent) that starts from a terminal.

## Install Foresail

1. [Download the installer](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe) and open it.
2. If Windows warns you, choose **More info**, then **Run anyway**. It does that because the installer isn't signed.

[Git](https://git-scm.com) is worth having too. Seeing changes, undo and separate copies need it.

## Start a chat

1. Press **Ctrl+N**.
2. Under the message box, open the folder menu. Choose **Choose a folder** for a project, [**Clone from GitHub**](changes.md#get-a-project-from-github) to get one, or **No folder** to just chat.
3. Click an agent below. Its model and effort show up under its name, and you can change both.
4. Check the shield button, which says [what the agent may do](chats.md#choose-what-an-agent-may-do).
5. Type what you want done and press **Enter**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/home-dark.png">
  <img src="images/home-light.png" width="880" alt="A new chat in Foresail. Under the message box are the folder and what the agent may do, and below that the agents, with Claude picked.">
</picture>

Windows tells you when the agent is done or needs you, so you can do something else meanwhile.

## Bring in chats from other apps

1. Press **Ctrl+,** and open **Import**.
2. Pick the app: Claude, Codex and ChatGPT, agy, or Factory Droid.
3. Tick the chats you want and press **Import**.

Chats from claude.ai and chatgpt.com aren't on your PC, so you have to ask for a copy first. The Import page tells you where. Once the ZIP arrives by email, press **Choose the ZIP**. You don't need to unpack it.

## Update Foresail

Foresail looks for a new version every minute and downloads it by itself. It then switches over while you're away: once nothing is running and you haven't used it for a few minutes, it closes for a moment and comes back in the same place, with the same chat open and what you'd typed still there.

It waits while an agent is working, a terminal is running, a phone is connected, you've used SSH since opening it, or a chat has its own window. If it's been waiting, it installs when you close the app.

To update right away, press **Relaunch to update** in the sidebar. If you don't want it to switch by itself, turn off **Update while you're away** in **General** in Settings. Updates then go in when you close the app.

To look for one yourself, press **Ctrl+,** and choose **Check for updates** at the bottom of **General**. **What's new** in Settings lists what changed.
