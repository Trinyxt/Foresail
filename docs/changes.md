# Changes

[All guides](README.md)

These need [Git](https://git-scm.com). Seeing changes, committing and separate copies only work in a project that uses it.

## See what changed

Press **Ctrl+D**. A panel lists every file with uncommitted changes, and what's different in each.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/changes-dark.png">
  <img src="images/changes-light.png" width="420" alt="The changes panel, with removed lines in red, added lines in green, and a box to commit them.">
</picture>

## Comment on a line

1. In the changes panel, point at a line and press the button that shows up.
2. Say what should change and press **Add comment**.
3. Comment on more lines if you like, then press **Send comments**.

The agent gets them all in one message, so it knows exactly which lines you mean.

## Undo changes

1. Point at the message you sent before things went wrong.
2. Press **Undo changes from here**.
3. Check the list of files and confirm.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/undo-dark.png">
  <img src="images/undo-light.png" width="480" alt="The undo window lists four files. The one that someone else also changed isn't ticked.">
</picture>

Files you or another chat also changed aren't ticked, so you don't lose those by accident. You can redo it if you change your mind.

Undo doesn't take back commits, files that Git ignores or files over 25 MB. It only works on your own PC, not in chats [over SSH](phone-and-ssh.md#work-on-another-computer).

## Get a second opinion

1. When an agent has changed files, press **Second opinion** below its reply.
2. Pick another model, such as GPT to check Claude's work.
3. If it finds something, press **Have it fixed** to send that back to the chat's agent.

It only gets your messages and the changes, so it uses few tokens. `/second-opinion` does the same.

## Commit, or open a pull request

- **Yourself:** press **Ctrl+D**, describe the changes and press **Commit all**.
- **By the agent:** type `/commit`. It writes the message itself unless you add one.
- **As a pull request:** type `/pr`.

If GitHub's checks fail afterwards, [the agent can fix that too](goals-and-checks.md#have-githubs-failed-checks-fixed).

## Put a project on GitHub

You need GitHub's own program for this. Install [gh](https://cli.github.com) and run `gh auth login` in a terminal once. Foresail uses that sign-in and never sees a password or key.

1. Press **Ctrl+D** in a chat that works in the folder.
2. Press **Put on GitHub** at the bottom.
3. Check the name, pick **Private** or **Public**, and press **Put on GitHub**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/publish-dark.png">
  <img src="images/publish-light.png" width="480" alt="The window for putting a folder on GitHub, with its name, and Private picked over Public.">
</picture>

If the folder doesn't use Git yet, Foresail sets that up and puts everything in a first commit, apart from folders that tools fill themselves, such as `node_modules`. If there are files that usually have passwords or keys in them, such as `.env`, it asks before anything leaves your PC.

If the project already has commits, those are what goes online. Changes you haven't committed stay on your PC.

## Push and pull

The bottom of the changes panel says how many commits are waiting on each side.

- **Push** puts your commits online. If there are new ones there that you don't have, pull first. A push never overwrites them.
- **Pull** gets the new ones. If you and someone else changed the same lines, nothing is changed, and **Have it sorted out** gives the job to the chat's agent.

This works with any place Git can push to, not just GitHub. In a chat [over SSH](phone-and-ssh.md#work-on-another-computer) it uses the sign-in on that computer.

## Get a project from GitHub

1. Before you start a chat, open the folder menu and choose **Clone from GitHub**.
2. Pick one of your repositories, or paste a link to someone else's.
3. Check where it goes and press **Clone**.

It's added as a project, and picked for your next chat.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/clone-dark.png">
  <img src="images/clone-light.png" width="480" alt="The window for cloning, with a list of repositories to search and the folder the copy goes in.">
</picture>

## Work in a separate copy

The agent works in a copy of your project on a new branch, so your own files stay as they are.

1. Before you start a chat, press **+** and turn on **Separate copy**.
2. When you're happy with the result, right-click the chat and choose **Bring into project**.
3. Look over the changes and confirm.

**To get copies ready to run**, press **Ctrl+,** and open **Copies**. A copy starts without the things Git leaves out, like installed packages and `.env`. Give it a command to run first, such as `npm ci`, and tick the files to bring along.
