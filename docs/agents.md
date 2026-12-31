# Set up agents

[All guides](README.md)

Everything in Settings opens with **Ctrl+,**. Not sure where something is? Type it in the search at the top left, then press Enter to go straight to it.

## Add an agent

Claude Code, Codex, Gemini and OpenCode show up by themselves once they're installed. For anything else:

1. In a new chat, press **Add** next to the agents.
2. Press **Add an agent**.
3. Type its name and the command that starts it, such as `aider`.
4. Under **How it talks**, choose **Plain text**, unless it takes the same options as Claude Code or Codex.
5. Press **Add agent**.

## Use your own API key

This works with any service made for Claude Code or Codex, such as OpenRouter.

1. In a new chat, press **Add** next to the agents, then **Add a provider with your key**.
2. Pick the provider. For one that isn't listed, choose **Another** and type its server address.
3. Paste your key and press **Add provider**.
4. Pick the model it uses unless you choose another.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/provider-dark.png">
  <img src="images/provider-light.png" width="620" alt="The form for a provider, with OpenRouter picked and an empty field for the key.">
</picture>

Its models are found by themselves if the service lists them. If they have no effort button, look in the service's documentation for the address that lists reasoning levels, and put it under **Reasoning levels address**.

Your key is kept in Windows Credential Manager and only sent to that service. You still need Claude Code or Codex installed, because they do the work.

Models made for other programs often get tool names slightly wrong, such as `webfetch` where Claude Code has `WebFetch`. Foresail puts those right on your PC before Claude Code or Codex sees them, so the model doesn't waste a turn. You're still asked before anything runs, as usual. If it isn't clear what the model meant, the call fails and the model is told why.

Searching the web needs a service that offers it, so that can still fail with some.

## Tell Claude how to act

1. Open **Instructions** in Settings.
2. Pick **Every chat** or one project.
3. Write what you want, such as "Keep answers short" or "Ask before deleting anything".

It counts from your next message, in chats you've already started too. For other agents, use a [profile](#save-a-setup-as-a-profile).

## Save a setup as a profile

A profile is an agent, model, effort and instructions under one name, like "Reviewer".

1. Open **Profiles** in Settings and press **Add a profile**.
2. Fill it in and save.
3. In a new chat, press **+**, open **Profile** and pick it. In a chat you've started, click the agent's name.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/profile-dark.png">
  <img src="images/profile-light.png" width="700" alt="A new profile called Reviewer, which looks for bugs and doesn't change files.">
</picture>

## Give agents a tool

Add an MCP tool once, and Claude, Codex and OpenCode can all use it.

1. Open **Tools** in Settings and press **Add a tool**. **Copy one from Claude** takes one you already have there.
2. Choose whether it's a program on this computer or a service on the web.
3. Paste the command or address from its documentation. Put keys under **Add a key** or **Add a header**, not in the command.
4. Press **Add tool**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/tool-dark.png">
  <img src="images/tool-light.png" width="700" alt="The Tools page in Settings, with the form for a new tool.">
</picture>

Every tool that's on can cost tokens in every message. Foresail points out the ones nobody uses.

## Let other models search the web

Claude and Codex search the web by themselves. Services you added mostly can't do that for other models, so Foresail does it for them, in chats and subagents. It uses [Exa](https://exa.ai)'s free search, so there's nothing to set up.

Exa sees what is searched for. To stop that, turn off **Search for other models** under **Tools** in Settings. Searches then come back empty unless the service can search itself.

## Give agents a skill

A skill is a set of instructions an agent picks up when a job calls for it.

1. Put the skill's folder in `.claude\skills` in your user folder.
2. Start a new chat. Every agent can use it by itself, or when you type `/` and its name.

Turn off the ones you don't need under **Skills** in Settings.

## Give agents a key without showing it

For keys that commands need, such as a test key for Stripe.

1. Type `/key`, or open **Keys** in Settings.
2. Pick **Every chat** or one project.
3. Type a name, such as `STRIPE_TEST_KEY`, paste the key and press **Add key**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/keys-dark.png">
  <img src="images/keys-light.png" width="700" alt="The Keys page in Settings. The key itself shows as dots.">
</picture>

Agents are only told the name, and the commands they run can use the key. If it gets printed, the chat shows `[hidden]`. An agent can still read it when it runs something with it, so only add keys it may use.

They stay on your PC, so chats over SSH don't get them.

## See what agents remember

Type `/memory` in a chat, or open **Memory** in Settings and pick the project. It shows:

- What Claude and Codex wrote down for themselves.
- Instruction files, such as `CLAUDE.md` and `AGENTS.md`.
- Foresail's notes about the project, and the instructions you wrote in Settings.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/memory-dark.png">
  <img src="images/memory-light.png" width="560" alt="The memory page, with what Claude remembers about a project and how much of it every chat reads.">
</picture>

Click one to read all of it. What every chat starts with also says roughly how many tokens that costs.

To remove Foresail's notes about the project, press **Clear** beside them. To change or remove anything else, press **Show file** and edit it, or ask the agent to forget it. For a project on another computer, instruction files there aren't shown.

## Read or change project notes

Agents write down what they find out about a project, and every new chat there starts with it.

Open **Notes** in Settings and pick the project. Change or remove any line, or add your own. **Clear** removes all of that project's notes, and **Clear all** does it for every project. You can turn notes off there too.

## Change the look

Type `/theme`, or open **Themes** in Settings. Pick one for light and one for dark. Foresail can use the same one as Windows, or always stay on one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/themes-dark.png">
  <img src="images/themes-light.png" width="700" alt="The Themes page in Settings, with five light themes and six dark ones.">
</picture>

### Make your own theme

1. Pick the theme that's closest to what you want and press **Customise**.
2. Click **Background**, **Text** or **Accent** and mix a colour, or type its code. The whole app changes as you go.
3. Under **More colours**, change anything that shouldn't follow those three.
4. Pick a font, a code font and how round the corners are.
5. Press **Done**. It's already saved. **Undo changes** goes back to how it was when you opened it.

If you pick colours that are too close together, Foresail shifts them a little so you can always read everything.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/theme-dark.png">
  <img src="images/theme-light.png" width="700" alt="A theme being made. The background is being mixed, and the whole window shows it.">
</picture>

### Use a theme from VS Code

1. In **Themes**, press **From VS Code**. Foresail finds the ones on this PC by itself, and those in Cursor, Windsurf and VSCodium.
2. Click one. It's yours now, so you can change it with **Edit**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/vscode-dark.png">
  <img src="images/vscode-light.png" width="700" alt="Themes found in VS Code, each shown as a tiny chat in its own colours.">
</picture>

Foresail takes a theme's main colours, not the ones for each kind of code. If you only have a theme's file, copy everything in it and use **Paste a theme**.

### Use your own font

1. Open one of your themes with **Edit** and go down to **Shape and text**.
2. Under **Font** or **Code font**, pick any font on this PC.
3. If yours isn't there, press **Add a font** and pick its file. Pick its bold and italic files at the same time if it has them.

When you share a theme, only the font's name goes with it. Someone who doesn't have that font sees Foresail's own.

### Share a theme

- **Send yours:** open it with **Edit** and press **Copy to share**. Paste the text wherever you like.
- **Use someone else's:** press **Paste a theme**, paste the text and press **Add theme**.

### Change other things

- **Size:** open **General** in Settings.
- **An agent's wire:** in a new chat, press **Add** next to the agents, then click a wire.

## What works with which agent

Foresail can only do what each agent's own command allows.

| | Claude | Codex | Gemini | OpenCode | Others |
| --- | :---: | :---: | :---: | :---: | :---: |
| Chats, split view, undo, goals | Yes | Yes | Yes | Yes | Yes |
| Side questions, profiles, skills | Yes | Yes | Yes | Yes | Yes |
| Stops to ask you first | Yes | No | No | No | No |
| Teams | Yes | Yes | Yes | No | No |
| Subagents | Yes | Yes | No | No | No |
| Stop a single subagent | Yes | No | No | No | No |
| Can be a boss | Yes | Yes | No | No | No |
| Starts subchats, messages other chats | Yes | Yes | No | Yes | No |
| Tools set up in Foresail | Yes | Yes | No | Yes | No |
| Work over SSH | Yes | Yes | No | Yes | No |
| Shows your account's limits | Yes | Yes | Yes | No | No |
| Your instructions from Settings | Yes | No | No | No | No |
