# Privacy

[All guides](README.md)

Your chats and settings stay on your PC. What you send goes to the agent you picked, under that company's terms.

## Where things are kept

| What | Where |
| --- | --- |
| Chats and settings | `%APPDATA%\Foresail` |
| API keys, hidden keys and SSH passwords | Windows Credential Manager |
| Separate copies of projects | `.foresail\worktrees` in your user folder |
| Files from chats without a folder | `.foresail\chats` in your user folder |
| Files you attach to a chat over SSH | `.foresail/files` on that computer |

## When Foresail goes online

- **GitHub:** to look for updates and download them. Also for checks on a pull request a chat opened, and for issues and pull requests when you open **From GitHub**, and when you put a project there or clone one, all through GitHub's own `gh`.
- **Where a project is kept online:** opening the changes panel checks there for new commits, at most every five minutes. It uses Git and your own sign-in.
- **The phone relay:** only if you turn on **Remote**. Messages are encrypted between your PC and phone, so the relay can't read them, and it doesn't keep them. What a command printed, changes and pictures are only sent when you open them on the phone.
- **Services you added an API key for:** to list their models. If a service doesn't say how much its models hold, Foresail looks that up in OpenRouter's public list, at most once a day while it's open. It doesn't send your key or say which models you use.
- **Exa:** when a model that isn't Claude searches the web through a service you added. It gets the words that are searched for, and nothing else from the chat. You can turn this off under **Tools** in Settings.
- **Pictures from the web:** when an agent puts one in a reply.
- **Computers you add over SSH:** when you work on them.

Agents go online by themselves too, and so do tools you add.
