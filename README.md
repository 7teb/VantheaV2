<h1 align="center">VantheaX</h1>

<p align="center">
  <b>A coding agent for Windows that works in your real project and shows you everything it does.</b><br>
  Bring your ChatGPT plan, your Claude plan or an OpenRouter key.
</p>

<p align="center">
  <a href="https://github.com/7teb/VantheaV2/releases/latest"><b>Download for Windows</b></a> ·
  <a href="#get-started">Get started</a> ·
  <a href="docs/guide.md">Full guide</a>
</p>

![A short demo: typing a task, the agent working through its steps, the answer and the diff](docs/images/demo.gif)

<p align="center"><sub>A shortened demo with a small example project.</sub></p>

You pick a folder and say what you want. VantheaX reads the code, edits files, runs commands and tests, and comes back with a result and a diff. It is a normal desktop app: no terminal needed, no account with us, no telemetry.

## Why you might like it

- **Use what you already pay for.** Sign in with your ChatGPT or Claude plan, or use an OpenRouter key. 25 models are built in, and you can switch in the middle of a chat.
- **You see every change.** Each answer ends with the files it touched. Look at the diff, or ask for an undo with one click.
- **You decide how much it may do.** Approve every step, let a second model check the risky ones, or let it run.
- **It is made for Windows.** PowerShell and Git Bash, a real terminal, a browser it can use, and even your desktop if you allow it.

![A finished task in VantheaX: the chat on the left, the changed files with their diff on the right](docs/images/diff.png)

## Give big jobs to a team

The main agent can start other agents that work at the same time and talk to each other. A lead splits up the work, checks the results and reports back. You can open every agent, read along and send it a message.

![Three groups of agents working on tests, performance and a security check at the same time](docs/images/agents.png)

## It asks before it does something risky

| Mode | What happens |
|---|---|
| **Ask** | Every command and every edit waits for you |
| **Choose for me** | A second model checks commands and other risky steps, and stops or asks you when needed |
| **Full** | It runs without asking |

Commands that would wreck your PC, like formatting a drive, are blocked in every mode.

<p align="center"><img width="680" src="docs/images/approval.png" alt="VantheaX asks before it pushes a release tag"></p>

## And also

- **Worktrees:** a chat can work on its own Git branch without touching your files
- **Git and GitHub:** commit, push, open a pull request and see its checks
- **Scheduled tasks:** a prompt that runs every hour, day or week
- **Phone:** scan a QR code and continue on your phone in the same Wi-Fi
- **Skills, MCP servers and hooks** when you want to extend it
- **SDK and command line** to use it from your own scripts or CI

Everything in detail: [the full guide](docs/guide.md).

## Get started

1. Download the zip from the [latest release](https://github.com/7teb/VantheaV2/releases/latest), unzip it and start `VantheaX.exe`. There is no installer.
2. Open Settings and sign in with ChatGPT or Claude, or paste an [OpenRouter key](https://openrouter.ai/keys).
3. Pick a project folder and tell it what to do.

> Windows may warn you at the first start, because the app is not code-signed. Choose **More info**, then **Run anyway**. The zip is built by GitHub from the code in this repository.

![The start screen of VantheaX with a drawing in the accent color you picked](docs/images/start.png)

## Your data

Chats, settings and keys stay on your PC, and keys are stored encrypted. What the model needs to see goes to the provider you picked. [Where everything is stored](docs/guide.md#where-your-data-goes)

## Build it yourself

You need Windows and Node.js 22.18 or newer.

```powershell
git clone https://github.com/7teb/VantheaV2.git
cd VantheaV2
npm ci
npm run package
```

The app is then in `outputs\electron\win-unpacked`. `npm run dev` starts it with live reload, `npm test` runs the tests.

Found a bug or missing something? [Open an issue](https://github.com/7teb/VantheaV2/issues). If VantheaX is useful to you, a star helps other people find it.

## License

[MIT](LICENSE). The licenses of the icon sets are in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
