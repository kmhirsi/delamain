---
name: map-codebase
description: Write or update the map doc (`docs/MAP.md`) and the stories doc (`docs/STORIES.md`) of a repo from its code. Use when the user asks to map the codebase, write or fix the map or the stories, or place files that are not on the map.
---

# Map the codebase

Describe the code **as it is**: the parts of the product, their areas and files, what each part offers the others, and what a user does with the app. Start at the **surfaces** and walk **inward**. The map doc and the stories doc are the only files you write. A change to the code is the job of a review (`improve-codebase-architecture`), so a problem you see goes into your reply, never into the code or the docs.

The words are those of `GLOSSARY.md`: **Part**, **Area**, **Surface**, **Entry**, **Interface**, **Use**, **Use around the interface**, **Top**, **Outside**, **Operation**, **Door**, **Data**, **User**, **Story**, **Step**, **Frame**, **Front**, **Plumbing**, **Tier**, **Middle**, **Back**, **Support**. Name each part and area with a term of the glossary where one fits, and never with a word the glossary lists under _Avoid_.

## Modes

- **First map**: there is no map doc, or it is in another format. Do every step below.
- **Update**: you get a list of files that are not on the map, or that the map names and are gone. Place each new file in the area that its imports and its top comment point to, and remove each gone path. Leave every other line as it is. Done when the list is empty.

## Steps

1. **Read the context.** `GLOSSARY.md`, the ADRs, the rules file (`CLAUDE.md` or `AGENTS.md`), the map and the stories doc as they are, and the repo's docs on its layout. Done when you know the product words and every rule about which folder may import which.
2. **List the surfaces.** Every place where a user meets the app: each view or page route of a UI, each command of a CLI (the `bin` of the package manifest and its subcommands), each script of the manifest a person runs, each slash command of a skill. Find them in the code (a router, an argument parser, the manifest), not in the docs. Done when each surface has its entry file.
3. **Walk inward.** From each entry, follow the imports and the calls (an HTTP route, a spawned command, a file one side writes and the other reads) to the files that do the work. Note the order: it becomes the steps of a story. Done when every file you reach has an area.
4. **Cut parts and areas.** A part is a large piece of the product that a person would name; an area is one thing it does. Cut by what the code does, not by folder; when the product and the folders agree, the folder is the part. Done when every tracked source file is in one area, a test with the file it tests, and the files no surface reaches (fixtures, vendored code, docs) are in plumbing parts of their own.
5. **Count the uses between parts.** For each part, list the files of the part that other parts import today, and which parts import them. A short script over `git ls-files` and the import lines is enough. Done when each part has its list.
6. **Write the `Interface:` line** by the rule below, a `Contract:` line where two parts talk by another way than an import, and the `Tier:` line of each part by the rule below.
7. **List what is outside.** Every system the product relies on and the repo does not hold: a service or a tool it reaches by a command (search the code for the calls that spawn one), a package it imports for one, a database. For each one that the code reaches by a command, search the code for the operations it runs (the subcommands and the flags) and sort them into those that read, those that change, and those that are hard to undo. Done when each has a bullet in the `Outside` section, and the Structure lens of the Codebase view has no finding of an operation that the doc does not name.
8. **Write the map doc** in the format below, from the user inward.
9. **Write the stories doc** in the format below: at least one story for each surface.
10. **Check.** Every path in backticks of both docs is a tracked file, a tracked folder or a glob that matches one (`git ls-files`); every `Surface:` names a view, route or command that exists; every tracked source file is on the map. Then run `delamain findings`: it lists each step of a story that no step before it reaches, by an import up to 4 files away or a contract. Name the right file of the step, or write the `Contract:` line of a link that is real and no import. Done when the check prints nothing to fix.

## The `Interface:` line

The interface of a part is the files that other parts may import. Write the line when other parts import a **few** files of the part today and those files are **made for that use**: a registry, a library module, a pure model the server and the page share, a file whose top comment says others use it. Name them all.

Write **no** line when other parts reach into most of the files of the part, or into many that are no more made for it than the rest: the view then says `No interface`, and that is the truth to show. Never pick files to make a part look modular. A part with a surface that no part imports is a **top**; it needs no line.

## The `Tier:` line

The tier of a part is how far it is from the user. Write it from the uses you counted, not from the folder names:

- `front`: the part has a surface and the user touches it.
- `middle`: it serves the front and builds on the back.
- `back`: the others build on it, it serves no surface of its own, and it reaches what is outside. A library with a small command that most parts import is of the back.
- `assets`: it ships with the product and other parts read it as text or run it as a tool: skills, prompts, templates, a gate script. The view puts each of its areas beside the part that uses it most, so an area holds files of one use.
- `support`: it is no part of the running product: fixtures, vendored code, docs and config, and the tools that only the developers of the repo run.

A part that uses a part of a tier before its own is a problem for your reply: say which use goes outward.

## The map doc

`docs/MAP.md`, read like this:

- A `#` title, then a short paragraph that links the glossary and the ADRs on layout.
- A `##` heading is a part. The first paragraph under it is its purpose, in one or two sentences, and holds the lines of the part:
  - `Surface: <text>` names what the user touches: `Surface: the Plan view (#plan)`, `Surface: delamain health`.
  - `Interface: <paths>` names the interface files, by the rule above.
  - `Tier: <front|middle|back|assets|support>` names its tier, by the rule above.
  - `Contract: <kind>, <where>, for <part>` names what the part offers by another way than an import. The kinds are `HTTP routes`, `commands`, `messages` (an event, a queue, a worker or a socket) and `files on disk`: `Contract: HTTP routes, webui/server/webui-routes.mjs, for Pages`.
- A bullet that starts with bold text is an area: `- **Name**: purpose sentence. Surface: <text>. <paths>`. The bold text is its name and the first sentence its purpose. Each path in backticks is a tracked file, a tracked folder (with a trailing `/`) or a glob that matches one; the first file is the **entry**. Text in brackets after a path is the purpose of that file; a file with none takes the first sentence of its top comment.
- The last section is `## Outside`. It is no part and holds no file: each bullet is a system outside the repo, `- **Name**: what it is.` then how the code reaches it: `Commands: <names>.` for a command it runs (a call whose first argument is that name), `Packages: <names>.` for a package it imports for it, or `Used by: <parts>.` when the code does not show the use, such as a command whose name is in a config. Then its interface, each key only where it applies: `Reads: <operations>.`, `Changes: <operations>.` and `Hard to undo: <operations>.` with each operation in backticks as the code passes it (`` `issue view` ``, `` `pr merge` ``, `` `--force` ``); `Door: <part>.` when one part is meant to be the only one that reaches it; `Brings in: <text>.` when it returns text or files that someone outside the repo can write, such as issue comments.
- Order: the parts with a surface first (the **front**), then the **plumbing**; inside a part, the areas with a surface first. So the doc reads from the user inward.
- Backticks hold paths, globs and code names only. Write a command, a route or a view in plain text, so every backticked path can be checked.

## The stories doc

`docs/STORIES.md`, read like this:

- A `##` heading is a surface (`The Web UI`, `The command line`), and the paragraph under it names its part of the map.
- A `###` heading is a story, named for what the user does (`Plan a feature from an idea`), and the paragraph under it is the story in one or two sentences.
- A numbered list is the steps, in the order they happen, one file each: ``1. The owner presses Start. `webui/v2/views/plan/plan.mjs` ``. The path in backticks is the file of the step.
- `Frame: <caption>` at the end of a step names what the user sees then. A step in the plumbing has no frame.
- A story with no steps is allowed: it is in the product and not in the code.

The owner corrects what the app should do; you correct which files do it. When a story the doc names has no path in the code, keep it with no steps and say so in your reply.
