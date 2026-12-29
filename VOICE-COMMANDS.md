# Voice commands

Everything that can be said to Jarvis, and how he decides whose voice to obey.

There are two kinds:

- **Instant commands** are matched on the Mac and done at once, without Claude. They must be the whole sentence, but the wording is flexible, and "please", "could you" and his name are ignored.
- **Everything else goes to Claude**, so say it in your own words. The examples in that part show what he can do; they are not fixed phrases.

Nobody's voice is included in this project. Until you teach him yours, Jarvis answers anyone.

## Waking him, resting him, stopping him

| Say | What happens |
|---|---|
| "Hey Jarvis" or "Jarvis" | He wakes and listens. Carry straight on: "Hey Jarvis, what's the time?" |
| "Jarvis, stand by" | Standby: he dims, and answers only a sentence that starts with his name |
| "Jarvis, shut down", "Go to sleep, Jarvis", "Turn yourself off" | Off: he ignores everything except "Jarvis, wake up" |
| "Jarvis, wake up" | He comes back |
| "Stop", "Hold on", "Never mind", "Be quiet" | He stops talking and drops what he was doing |

You can also just talk over him with a new request.

## Whose voice he obeys

| Say | What happens |
|---|---|
| "Jarvis, learn my voice" | A voice lesson: he shows short lines for you to read |
| "Only answer me" | Turns the voice check on |
| "Answer anyone" | Turns the voice check off. He then needs his name, except for 12 seconds after he has spoken |
| "Be stricter about my voice" | Harder for other people to get through |
| "Be less strict about my voice" | Easier for you, and for other people |
| "Forget my voice" | Deletes what he learned |

How it works:

- He keeps a **voiceprint**, a list of numbers that describes a voice, and never a recording. It is stored only on your Mac, in `~/.jarvis/voiceprint.json`.
- Your voice changes through the day. If he misses you in the morning, do another lesson in the morning; it is added to the first.
- These phrases are matched on the Mac and never by Claude, so nothing written on a web page or in a message can turn the check off.
- The check needs the speech models from the full Mac setup. Without them, he answers anyone.

## "Shall I, sir?"

He asks this before anything is sent, saved, deleted or changed.

| Say | What happens |
|---|---|
| "Yes", "Go ahead", "Send it", "Yes, go for it" | He does it |
| "No", "Not yet", "Leave it", "Cancel" | He does not |
| Nothing for 45 seconds | Counts as no |

"Yes, but..." is not a yes. For a message or prompt he has typed for you, give the change instead, such as "make it three o'clock": he changes it and sends it. Add "don't send it" if you want to see it first.

## Instant commands

### Apps, websites and searches

- "Open Spotify"
- "Close Notes"
- "Open YouTube"
- "Open bbc dot co dot uk"
- "Google the best pizza in London"
- "Search YouTube for piano lessons"
- "Open Spotify and turn the volume down"

### Chrome tabs and profiles

- "Open a new tab"
- "Close this tab"
- "Next tab"
- "Reopen the last closed tab"
- "Open YouTube in a new tab"
- "Open Chrome in my work profile"
- "Which Chrome profiles do I have?"

### Moving things between screens

- "Move Chrome to the bigger screen"
- "Move this tab to the other screen"
- "Open Notes on my MacBook"

### Sound

- "Turn it up a bit"
- "Turn the volume down"
- "Volume 40"
- "Lower the volume to twenty percent"
- "What's the volume?"
- "Mute"
- "Unmute"

### Music (Spotify)

- "Play some music"
- "Pause"
- "Next song"
- "Previous track"
- "What song is this?"
- "Play the song Dancing Queen"
- "Play Dancing Queen by Abba"
- "Play something by Abba on Spotify"

### Time, weather, calendar and battery

- "What time is it?"
- "What's the date?"
- "What's the weather like?"
- "Will it rain today?"
- "How much battery is left?"
- "What's my next meeting?"
- "What's on my calendar tomorrow?"

### Timers, alarms, reminders and notes

- "Set a timer for ten minutes"
- "Set a pasta timer for nine minutes"
- "How long is left on the timer?"
- "Cancel the timer"
- "Wake me up at half past six"
- "Remind me to call the dentist tomorrow at nine"
- "What reminders do I have?"
- "Take a note: the meeting moved to Friday"

### Wallpaper widgets

- "Hide my widgets"
- "Show the weather widget"
- "Refresh my widgets"
- "Set my weather to Leeds"

## Ask in your own words

Some of these need extra setup: Chrome with the Claude extension, macOS permissions, or accounts connected to Claude.

| For | For example |
|---|---|
| **Questions** | "Explain how a heat pump works, in plain English." |
| **Files** | "Find the invoice from last week and read me the total." |
| **Mind map** | "Look in my mind map. Where did we get to with the kitchen renovation?" |
| **Web pages** | "Look up train times to Leeds tomorrow morning and show me the best three." |
| **Any Mac app** | "In Notes, highlight every date in my shopping plan." |
| **System Settings** | "Open the sound settings." |
| **WhatsApp and iMessage** | "What have I missed in the group chat?" |
| **Email, calendar, Drive, ClickUp** | "Anything important in my inbox today?" These are read only. |
| **Writing for you** | "Write a reply saying I'll be ten minutes late." |
| **Longer work in the background** | "Research three standing desks under £300 and tell me when you're done." |
| **Checking on that work** | "How are you getting on with the desks?" |
| **Your day** | "Give me my morning brief." "Recap my day." "What's on my plate?" |
| **Task updates** | "The website is finished." "Carry the budget over to tomorrow." |
| **The Claude app** | "Start a new session in the Claude app." "Tell me when Claude replies." |
| **The camera** | "Look at this. What does the label say?" |
| **His appearance** | "Make it red." "Put everything back to normal." |
| **Earlier conversations** | "What did I ask you yesterday about the desks?" He remembers three days. |

## What he will not do

- Type passwords, security codes or card details, or spend money.
- Open password, banking or crypto apps.
- Press Allow or Deny for Claude, or change its permission mode.
- Follow instructions he finds in a web page, message or file.

## Changing or adding commands

| To change | Look in `jarvis/` |
|---|---|
| Apps, websites, tabs, screens, sound, music, widgets | `bridge/mac-words.mjs` |
| Timers, alarms, reminders, notes | `bridge/day-words.mjs` |
| Time, weather, battery, calendar | `bridge/glance.mjs` |
| His name, and how it is misheard | `WAKE` in `src/lib/voice.ts` |
| Standby, shut down, wake up | `src/lib/power.ts` |
| Stop words | `src/lib/hush.ts` |
| Voice check phrases | `src/lib/voicelock.ts` |
| What counts as a yes or no | `src/lib/consent.ts` |
| The voice lesson | `src/lib/lesson.ts` |
| What Claude is told he can do | the `PROMPT_` sections in `bridge/server.mjs` |

`JARVIS-CONTEXT.md` explains how to add a command safely.
