# Tokens and limits

[All guides](README.md)

## See what a chat uses

1. Click the token count at the top of the chat.
2. Press **See what uses them** for a list, largest first. Some have a link to where you can switch them off.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/tokens-dark.png">
  <img src="images/tokens-light.png" width="380" alt="The token count is open. It shows new, reused and written tokens, a limit, and how full the chat is.">
</picture>

## See how close you are to your limits

Look at the bottom of the sidebar. It shows how much of your Claude, Codex and Gemini limits you've used. Click it to see when they reset, plus any resets you've saved up in Codex.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/usage-dark.png">
  <img src="images/usage-light.png" width="300" alt="The bottom of the sidebar. Claude has used 80% of its week, Codex 26% and Gemini 34%.">
</picture>

## Stop a chat at a limit

Type `/limit` and a number, like `/limit 2M` or `/limit 500k`. The chat stops there and asks if it may go on. `/limit off` takes it away.

[Goals](goals-and-checks.md#keep-an-agent-going-until-its-done) and [bosses](several-agents.md#use-a-boss) have limits of their own, in **General** in Settings.

## See how full a chat is

Look at the small circle beside the send button. It fills up as the chat gets closer to what the model can hold, and turns red at 90%. Click it for the numbers, what takes up the space, and **Shrink now**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/context-dark.png">
  <img src="images/context-light.png" width="620" alt="The circle beside the send button is open. It shows that 43% of the context is used, 86k of 200k tokens.">
</picture>

With services you added, the size comes from the service's own list of models, or else from OpenRouter's public list. If neither has it, the circle uses what the agent says after its first reply.

The circle is there for Claude, Codex and services you added. Other agents don't say how much they've read.

## Shrink a long chat

An agent reads the whole chat again for every step, so long chats cost more. Type `/compact` to have it carry on from a short summary. You can still read everything.

Claude and Codex also do this by themselves when a chat is nearly full, so it doesn't run out of space. Foresail offers it sooner, when a chat gets long. Press **Shrink it** to accept.

**To have it done sooner, at a size you choose:**

1. Press **Ctrl+,** to open Settings.
2. In **General**, type a number next to **Shrink long chats at**, like `300k`, and press **Enter**. It can be anything from `70k`.

Claude and Codex then shrink the chat by themselves around that size, even halfway through a task. If the model can't hold that much, it happens sooner. Clear the number to leave it to the agent. It counts from your next message.

## Use cheap models for small work

Click the model and choose **Automatic**. The agent's cheapest model reads your message, and picks a cheap model for small work and a strong one for hard work. A chat that gets stuck moves up.

To choose which models it uses, press **Ctrl+,** and open **Models**.

## Carry on after a usage limit

You don't have to do anything. The chat waits, and carries on when your limit resets, as long as Foresail is open.

Don't want to wait? Press **Carry on now**, or **Use another agent** to hand it over.

## More ways to use fewer tokens

- Leave **Keep tools short** on, under **Tools** in Settings. Models from your own keys and OpenCode then read a short version of the tools you added, and look up the rest when they need it. Claude's and Codex's own models already work this way.
- Turn off tools and skills nobody uses, under **Tools** and **Skills** in Settings.
- [Run your tests by themselves](goals-and-checks.md#run-your-tests-by-themselves), so the agent doesn't have to.
- Point at files with `@`, so the agent doesn't have to look for them.
- Start a new chat for a new subject.
