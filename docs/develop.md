# Build it yourself

[All guides](README.md)

Foresail is made with [Tauri](https://tauri.app), React and TypeScript, and most of the code was written with [Claude](https://claude.com/claude-code).

## Run it from the code

1. Install [Node.js](https://nodejs.org) 24 and [what Tauri needs on Windows](https://tauri.app/start/prerequisites/#windows), which includes Rust.
2. Get the code and start it:

   ```sh
   git clone https://github.com/raicug/Foresail.git
   cd Foresail
   npm install
   npm run tauri dev
   ```

| Run | To |
| --- | --- |
| `npm run tauri dev` | Start the app |
| `npm run dev` | Start only the interface, in a browser, with sample chats |
| `npm test` | Run the tests |
| `npm run installer` | Build the installer, in `release/` |

## Find your way around

| Folder | |
| --- | --- |
| `src` | The interface, and how each agent is run and read |
| `src-tauri` | The Rust part, which starts agents and handles files, Git and updates |
| `src/phone`, `phone` | The phone page |
| `relay` | The relay between PC and phone, a Cloudflare Worker |
| `installer` | The installer |
| `docs` | These guides |

To support a new kind of agent, start with `src/lib/adapters.ts`.

## Send a pull request

1. Run `npm test`. Add a test if you change how agents are run.
2. If you change what people see, change the guide for it too.
3. Open the pull request and say what it does.

## Use your own relay

1. Change `name` in `relay/wrangler.jsonc` if you like.
2. Put your address in `.env.production`, and in `connect-src` in `src-tauri/tauri.conf.json`.
3. Run `npm run phone`, then `npx wrangler deploy` in `relay`.

## Release a version

1. Change `version` in `package.json`.
2. Describe it at the top of `CHANGELOG.md`.
3. Push to `main`. GitHub tests it, builds the installer and publishes it.

In a version like 0.14.2, the middle number goes up when there's something new, and the last one when a release only fixes things. The middle number isn't a decimal, so 0.14 comes after 0.13 and 0.100 after 0.99. The first number stays at 0 until Foresail is ready to be called 1.0.
