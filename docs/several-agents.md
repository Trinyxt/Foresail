# Several agents

[All guides](README.md)

## Which one should I use?

| I want | Use |
| --- | --- |
| The best of a few attempts | [Several agents on one task](#give-one-task-to-several-agents) |
| More care on one task | [A team](#use-a-team) |
| A big job done with little help from me | [A boss](#use-a-boss) |
| Lots of similar small parts done fast | [Subagents](#split-a-task-between-subagents) |
| Something related done separately | [A subchat](#start-a-subchat) |

All of them use more of your limits than one chat does.

## Give one task to several agents

1. In a new chat, click every agent that should have a go.
2. Send your task. They work side by side, each in its own copy if the project uses Git.
3. When they're done, press **Keep** above one of them.
4. Compare what each one changed, pick a version and confirm. That one goes into your project.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/several-dark.png">
  <img src="images/several-light.png" width="620" alt="A new chat with Claude, Codex and OpenCode picked. A wire runs from the message box to each of them.">
</picture>

## Use a team

One model plans, one writes the code and one checks it. They can be from different companies, like Claude for the plan and GPT for the code.

1. Press **+** and turn on **Team**.
2. Click **Team** under the message box to choose the model for each part, and what happens if the check finds problems.
3. Send your task. Look over the plan and press **Go ahead**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/team-dark.png">
  <img src="images/team-light.png" width="760" alt="A team chat. One model has planned, a second has written the code, and a third is checking it.">
</picture>

Works with Claude, Codex and Gemini. To set your usual team, press **Ctrl+,** and open **Team**.

## Use a boss

A boss splits a big job between other chats, checks their work and puts it together. It only comes to you for what you have to decide.

1. In a new chat, pick one agent, press **+** and turn on **Boss**.
2. Describe the whole job.
3. Follow along in the sidebar, where its chats are tucked in below it. Press **Stop all** in the boss's chat to stop everything.

The boss and its chats share a token limit. Change it under **Boss token limit**, in **General** in Settings. The boss has to be Claude or Codex.

## Split a task between subagents

Type `/swarm` and your task. Say how many if you want a certain number:

> /swarm check every page for spelling mistakes, with 8 subagents

A panel on the right shows what each one is doing. Click one to see its steps. With Claude, you can stop a single one there too.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/subagents-dark.png">
  <img src="images/subagents-light.png" width="420" alt="The subagents panel. Five are working on parts of a translation, and one is finished.">
</picture>

To save tokens, press **Ctrl+,**, open **Team** and pick a cheaper model under **Swarms**. Works with Claude and Codex.

## Start a subchat

Right-click a chat and choose **New subchat**. It sits below that chat in the sidebar, and is archived and deleted along with it.

To move a chat you already have, open the chat it should go under, then right-click the other one and choose **Put under the open chat**.

Agents can start subchats too, for work that can happen at the same time.

## Let chats talk to each other

Just ask, in any chat:

> Ask the chat about the login page which address it settled on

An agent can find your other chats, read them and send them messages. It can't get another chat to do something it may not do itself. Works with Claude, Codex and OpenCode.

Messages and replies show as one small line. Click it to read them. Claude and Codex hear them while they work. Other agents, and teams, hear them when they're done.

To turn this off, press **Ctrl+,** and switch off **Let chats work together** in **General**.

## Work in several projects at once

Put folders that belong together in a workspace, such as an app and its website. One chat can then read and change all of them.

1. In a new chat, open the folder menu and choose **New workspace**.
2. Give it a name and tick at least two folders. **Add a folder** adds one that isn't listed.
3. Press **Start here** next to the folder agents should start in.
4. Press **Make workspace**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/workspace-dark.png">
  <img src="images/workspace-light.png" width="480" alt="The New workspace window, with a name and two folders ticked. Agents start in the first one.">
</picture>

**To add a chat you already have**, drag it onto the workspace in the sidebar. It keeps its whole conversation. You can drag a whole folder onto it too: the folder stays together inside the workspace, and all its chats join. Drag it to the list of chats at the bottom to take it out again.

**To change or remove it**, right-click it in the sidebar. Removing a workspace keeps its folders and chats.
