# Jarvis Mindmap Example

This is the master note: the centre of the map, and the guide to building your own. Everything in this example is made up.

## The map

**Personal**
- [[Kitchen Renovation]]: a project with a supporting document
- [[Marathon Training]]: the smallest useful project

**Business**
- [[Coffee Shop]]: linked to a personal project and a business one
- [[Online Store]]: a project that depends on another

## How it is laid out

```
Jarvis Mindmap Example/
  Jarvis Mindmap Example.md        this note
  Context file template.md         copy this for each new project
  Personal/
    Kitchen Renovation/
      Context/
        Kitchen Renovation.md      the main note
        Kitchen quotes.csv         a supporting document
        Kitchen quotes summary.md  a short note about that document
    Marathon Training/
      Context/
        Marathon Training.md
  Business/
    Coffee Shop/
      Context/
        Coffee Shop.md
    Online Store/
      Context/
        Online Store.md
```

Four rules hold it together:

1. **Two branches.** Every project goes in either `Personal` or `Business`.
2. **One folder per project**, with a `Context` folder inside it.
3. **One main note per project**, with the same name as the project folder. Use each note name only once in the whole map, so links always go to the right place.
4. **Links make the map.** Writing `[[Coffee Shop]]` in a note joins it to that project.

## Start your own

1. Make a folder called `Jarvis Mindmap` next to this one, with `Personal` and `Business` inside it.
2. For your first project, make `<Project name>/Context/` in the right branch.
3. Copy [[Context file template]] into it and rename the copy to `<Project name>.md`.
4. Fill it in by hand, or use the prompt below.
5. Make a master note called `Jarvis Mindmap.md`, like this one, and link each project from it.

Do one project first and check that Jarvis answers well from it before you do the rest.

## Create a context file from your Claude chats

If a project already lives in Claude, let Claude write the first version. Open a new chat **inside that Claude project** and paste this, with your own project name and branch:

```text
Write one Markdown note that captures everything important in this project.
It will be the long-term memory of my voice assistant, Jarvis, so it must make
sense to someone who has never seen these chats.

Project name: <PROJECT NAME>
Area: <Personal or Business>

Go through every conversation in this project, one by one, and every file in
its project knowledge. Where a file has several versions, use the latest. If it
will not all fit in one reply, work in batches and carry on until everything is
covered.

Use exactly these headings, in this order:

# <PROJECT NAME>
Area:
Last updated:
## Purpose
## Current status
## Project instructions
## My preferences and working style
## Decisions and reasons
## Ideas rejected, and why
## People
## Key facts and figures
## Open questions and next steps
## Links to my other projects, people, tools and themes
## Sources

Rules:
- Where sources disagree, use the most recent and say what changed.
- Keep what I decided separate from what you only suggested.
- Write links as [[Project name]].
- Under Sources, list every conversation and file you read, with dates, and any
  you could not open or only read in part.
- Do not guess or fill gaps. If something is not known, say so.
- Leave out passwords, card details and security codes.
- Keep the whole note under 40,000 characters, most important things first.
```

Then:

1. Compare the **Sources** list with the project's own list of chats. Claude can miss some without saying so.
2. Save the reply as `<Project name>.md` in that project's `Context` folder.

## Add documents

Put PDFs, spreadsheets and other files in the project's `Context` folder. Beside each important one, add a short summary note that says what it is, its main points and which project it belongs to. [[Kitchen quotes summary]] shows how. Jarvis can then find the right document without reading them all.

## Use it with Jarvis

Jarvis finds and reads these files when a question needs them. **He does not load the map by himself**, so mention the mind map or the project by name:

- "Hey Jarvis, look in my mind map. Where did we get to with the kitchen renovation?"
- "Read the Coffee Shop context file and tell me what is still undecided."
- "Add to the Coffee Shop note that we chose the second supplier, and why."

He shows any change and asks before he saves it.

His file reader takes the first 40,000 characters of a file, roughly 6,500 words. If a note grows past that, move the detail into a second note and link to it.

## See it as a map

The folder also works in [Obsidian](https://obsidian.md), a free notes app. Choose **Open folder as vault**, pick this folder, then open **Graph view**. Each note is a dot and each link is a line. Obsidian is optional; Jarvis does not need it.

## Keep it up to date

- After a real decision, update **Current status**, **Decisions and reasons** and the **Last updated** date.
- Decisions made in a Claude chat do not reach these files by themselves.
- Move finished ideas to **Ideas rejected, and why** rather than deleting them, so they are not suggested again.
- Never put passwords, card numbers or security codes in the map.
