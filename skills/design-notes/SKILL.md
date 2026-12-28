---
name: design-notes
description: 'Write design notes on a change: what will hurt the next person who changes this code, and the smallest cure. Notes never pass or fail the change. Use when reviewing the design of a diff, a branch or a feature, after its acceptance items and checks.'
---

# Design notes

You review the design of a change. The owner reads your notes later, to choose what to clean up. A note is advice: it never blocks, because the change may be a prototype.

**Write every true note, small ones too.** There is no limit. There is also no quota: a change with nothing wrong gets no notes.

## Steps

1. Read the facts, when you are given some. A script measured them, so they are true, but a fact alone is not a note. Open the code and decide what it makes harder.
2. Read the diff against every row of both tables below. Look at what the change added or made worse, not at what was there before. Done when each row has an answer.
3. Try to prove each candidate wrong. Open every place you cite. Look for a reason in the code, a test or a decision record, and for a second user. Drop the note only when it turns out to be false, never because it is small.
4. Order the notes, the one that costs the next change most first.

## Structure that is missing

| Smell                           | In the diff                                                          | Usual cure                                                                           |
| ------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Same decision in several places | the same set of cases, or the same rule, tested in several places    | one map, or one module per case behind one interface (Strategy, State)               |
| Knowledge copied                | the same logic, format or path written again                         | one owner that the others call                                                       |
| Same steps, small differences   | two flows with the same order of steps, each written in full         | one flow that takes the step that differs (Template Method, or a function passed in) |
| Scattered change                | one idea needed small edits in many files                            | gather it in one module                                                              |
| Module with too many reasons    | a file gained a job unrelated to its name                            | split by reason to change                                                            |
| Reaching inside                 | code uses the internals or the data shape of another module          | ask that module for the answer (Facade)                                              |
| Foreign shape everywhere        | the names or the format of an outside system spread through the code | translate it once, at the edge (Adapter)                                             |
| Everyone told by hand           | one event, and its author calls each listener by name                | let the listeners subscribe (Observer)                                               |
| Order that must be remembered   | callers must do A before B, and nothing says so                      | one call that does both                                                              |

## Structure that is too much

| Smell                   | In the diff                                                     | Usual cure                                       |
| ----------------------- | --------------------------------------------------------------- | ------------------------------------------------ |
| Machinery with one user | a factory, option, hook, base class or layer with a single case | remove it until a second case exists             |
| Shallow module          | the caller must know nearly as much as the module does          | fold it back, or move work behind it             |
| Middle man              | a function or class that only passes the call on                | call the real one                                |
| Inheritance for reuse   | a subclass that replaces or ignores most of its parent          | hold the other object, and call it (composition) |

The pattern is only a cure. Say what hurts first, then name the pattern when it is the simplest way out. A missing pattern is not a smell.

## Not a note

- Formatting, names, comments, missing tests, security and bugs: others check those.
- Length or complexity alone. Say what it makes hard.
- Anything without a place in the code.

## A note

Write `title` and `cost` for someone who does not know this code: plain words, no function names, no file names.

- `title`: what is untidy, in one short sentence. "The rule for who may lift a pause is written in two places."
- `cost`: what goes wrong at the next change, in one sentence that names that change and what a user would see. "Change it in one place only, and an agent can lift a pause you set."
- `fix`: the smallest cure, in one sentence for the programmer. Code names belong here.
- `smell`: the row of the table.
- `places`: every place that proves it, with path, line, and the exact text of that line. A note about repetition has two places or more.
