# Phone and SSH

[All guides](README.md)

## Use your chats from your phone

Read and answer chats, allow commands and start new ones, while they run on your PC. There's no app to install.

1. On your PC, press **Ctrl+,** and open **Remote**.
2. Turn on **Use Foresail from your phone**, then press **Add a phone**.
3. Scan the code with your phone's camera and open the link.

Your PC has to stay on with Foresail open. [Keeping it in the tray](goals-and-checks.md#keep-agents-running-with-the-window-closed) is enough.

Don't share the code. Anyone who opens it first can use your chats. To cut a phone off, press **Remove** next to it on the same page.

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
