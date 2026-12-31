# Phone and SSH

[All guides](README.md)

## Use your chats from your phone

Do nearly everything you do in Foresail from your phone, while the chats run on your PC. There's no app to install.

1. On your PC, press **Ctrl+,** and open **Remote**.
2. Turn on **Use Foresail from your phone**, then press **Add a phone**.
3. Scan the code with your phone's camera and open the link.

Your PC has to stay on with Foresail open. [Keeping it in the tray](goals-and-checks.md#keep-agents-running-with-the-window-closed) is enough.

Don't share the code. Anyone who opens it first can use your chats, change files through your agents and delete chats. To cut a phone off, press **Remove** next to it on the same page.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-list-dark.png">
  <img src="images/phone-list-light.png" width="240" alt="Chats on a phone, with one waiting for an answer, a pinned one, and folders with subchats under them.">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-chat-dark.png">
  <img src="images/phone-chat-light.png" width="240" alt="A chat on a phone, with the agent's steps, a subagent at work and a queued message.">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-changes-dark.png">
  <img src="images/phone-changes-light.png" width="240" alt="Changed files on a phone, with a box to describe and commit them.">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-subagents-dark.png">
  <img src="images/phone-subagents-light.png" width="240" alt="A chat's subagents on a phone, two working and two finished.">
</picture>
</p>

**To see what an agent did**, tap one of its steps. You get the whole command, what it printed and any page it looked at. Tap **Thought** to read its thinking.

**To see every subagent**, tap the tree button at the top of a chat. The number on it is how many are working. Tap one to follow all it does, or stop it.

**To see or commit changes**, tap the branch button at the top of a chat. Type what changed and tap **Commit all**.

**To change the agent, model, effort or permissions**, tap the line under the message box.

**To send photos or files**, tap the paperclip. 20 MB each is the most.

**To use a command**, type `/`, like on the PC.

**To ask on the side, rename, pin, archive, delete or shrink a chat**, tap the three dots at the top of it.

**To find a chat, or see how much of your limits is used**, tap the buttons at the top of the list. Archived chats are at the bottom of it.

These only work on the PC: the terminal and `!` commands, page previews, undo, bringing a separate copy into the project, team settings, and Foresail's own settings.

## Work on another computer

Agents can work on a Linux or macOS computer you reach over SSH. They stay on your PC, so nothing has to be installed there. Works with Claude, Codex and OpenCode.

1. In a new chat, press **+**, open **Runs on** and choose **Add SSH connection**.
2. Under **SSH host**, type its address, like `me@192.168.1.20`, or a name from your SSH settings.
3. Under **SSH key**, pick a key, or leave it to use the ones SSH normally does. Foresail asks if it needs a password or passphrase.
4. Press **Add SSH connection**.
5. The first time, check that the fingerprint is the right one and press **Trust and connect**.
6. Pick the folder to work in and press **Use this folder**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/runs-on-dark.png">
  <img src="images/runs-on-light.png" width="620" alt="The + menu with Runs on open beside it, listing this PC, a build server and Add SSH connection.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/ssh-dark.png">
  <img src="images/ssh-light.png" width="480" alt="The Add SSH connection window, with a name, address, port and key.">
</picture>

Files, the terminal, changes and page previews are all from that computer now.

**To move a chat you've already started**, press **+** in that chat, open **Runs on** and pick the computer. The agent is told the conversation so far. Files stay where they are, so the project has to be there already.

**To change or remove a connection**, press the gear next to it under **Runs on**.

Everything goes through one connection that stays open, so firewalls that limit how often you connect aren't a problem. [Undo](changes.md#undo-changes), comparing versions, watching app windows and [hidden keys](agents.md#give-agents-a-key-without-showing-it) only work on your own PC.
