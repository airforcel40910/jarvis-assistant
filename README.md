# Jarvis Assistant

A personal voice assistant for the Mac, with Claude as his brain. Say "Hey Jarvis" and he answers aloud, finds and reads files, works apps and web pages, plays music, and keeps timers and reminders. He asks "Shall I, sir?" before he sends, deletes or changes anything.

There is no API key to set up: he runs on your own Claude Code login, and counts towards that account's usage.

## Try it

You need [Node.js](https://nodejs.org) 20 or newer, Google Chrome, and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and logged in.

```bash
git clone https://github.com/airforcel40910/jarvis-assistant.git
cd jarvis-assistant/jarvis
npm install
npm run setup
npm start
```

`npm run setup` only checks your computer and says what is missing. Once Jarvis has started, open <http://localhost:5173> in Chrome, click **INITIALISE**, allow the microphone and say "Hey Jarvis".

This is the browser version, which uses the browser's own speech. The full Mac version adds a live wallpaper, his own voice and a check that it is you speaking. It needs speech models and a Mac app that are not included here, and there is no step-by-step guide for it yet. [JARVIS-CONTEXT.md](JARVIS-CONTEXT.md) describes the parts.

## Before you run it

- On a Mac, `npm start` lets Jarvis read files across the whole computer, apart from places that hold passwords and keys. To turn that off, start him with `JARVIS_WHOLE_MAC=0 npm start`.
- He can also read accounts you have connected to Claude: Gmail, Google Calendar, Google Drive and ClickUp. To turn that off, add `JARVIS_ACCOUNT_CONNECTORS=0`.
- What he reads to answer you is sent to Claude.
- Until you teach him your voice, he answers anyone in the room.
- This began as one person's setup. A fresh install on a second Mac has not been tested, so expect some rough edges.

## Find your way around

| File or folder | What it is |
|---|---|
| [CONTEXT.md](CONTEXT.md) | Start here: what each part is, and how the mind map works |
| [VOICE-COMMANDS.md](VOICE-COMMANDS.md) | What you can say, and how the voice check works |
| [Jarvis Mindmap Example](<Jarvis Mindmap Example/Jarvis Mindmap Example.md>) | A made-up example of how to give Jarvis a memory of your projects |
| [JARVIS-CONTEXT.md](JARVIS-CONTEXT.md) | How the code works, its safety rules, and how to change it |
| [jarvis](jarvis) | The code |

## Credits and licence

Built on [adewaskar/jarvis](https://github.com/adewaskar/jarvis) by Aditya Dewaskar and contributors, under the [MIT licence](LICENSE). The code in `jarvis/mac/kokoro` is under the [Apache 2.0 licence](jarvis/mac/kokoro/LICENSE). Music is by Kevin MacLeod, under Creative Commons Attribution 4.0: see the [audio credits](jarvis/public/audio/CREDITS.md).

This is a fan project. It is not connected to Marvel, Disney or Anthropic.
