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

## Work in a separate copy

The agent works in a copy of your project on a new branch, so your own files stay as they are.

1. Before you start a chat, press **+** and turn on **Separate copy**.
2. When you're happy with the result, right-click the chat and choose **Bring into project**.
3. Look over the changes and confirm.

**To get copies ready to run**, press **Ctrl+,** and open **Copies**. A copy starts without the things Git leaves out, like installed packages and `.env`. Give it a command to run first, such as `npm ci`, and tick the files to bring along.
