<img src="src/assets/logo.svg" width="88" alt="">

# Foresail

One Windows app for Claude Code, Codex, Gemini, OpenCode and any other coding agent you run from a terminal. It uses the agents already on your PC and the accounts you're signed in to.

**[Download for Windows](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe)** | **[How to use it](docs/README.md)** | [What's new](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark.png">
  <img src="docs/images/light.png" alt="A chat in Foresail where Claude has split a task between subagents. A panel on the right lists what each one is doing, and the sidebar shows chats with other agents.">
</picture>

## Get started

1. Install an agent, such as [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli), and sign in to it.
2. [Download Foresail](https://github.com/raicug/Foresail/releases/latest/download/Foresail-Setup.exe) and open the file. If Windows warns you, choose **More info**, then **Run anyway**. It does that because the installer isn't signed.
3. Pick a project folder, pick an agent, and say what you want done.

[Your first chat](docs/start.md) goes through this step by step.

## How do I...

| I want to | Guide |
| --- | --- |
| Give an agent work, and steer it | [Chats](docs/chats.md) |
| See, undo or commit what it changed | [Changes](docs/changes.md) |
| Use several agents at once | [Several agents](docs/several-agents.md) |
| Leave an agent working until it's done | [Goals and checks](docs/goals-and-checks.md) |
| See the page I'm building | [Previews](docs/previews.md) |
| Use fewer tokens | [Tokens and limits](docs/tokens.md) |
| Add agents, API keys, tools or skills | [Set up agents](docs/agents.md) |
| Use it from my phone, or on a server | [Phone and SSH](docs/phone-and-ssh.md) |
| Look up a command or shortcut | [Commands and shortcuts](docs/commands.md) |
| Fix something that isn't working | [Problems](docs/problems.md) |

## Privacy

Your chats and settings stay on your PC. What you send goes to the agent you picked, under that company's terms. [What's kept where, and when Foresail goes online](docs/privacy.md).

## Contributing

Pull requests are welcome. [Build it yourself](docs/develop.md) has what you need.

## License

[MIT](LICENSE)
