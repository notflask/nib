# Calendar

A view over your notes: day, week, month and year. There is no calendar database. Events and dated tasks are lines in Markdown notes, and the files stay the only source of truth.

Open it with the calendar button in the sidebar, the command palette, or `Mod+Alt+C` (editable in Settings → Hotkeys).

## Events

A list item (not a task) that starts with `@` and an ISO date:

```markdown
- @2026-03-04 Dentist
- @2026-03-04 14:00 Dentist
- @2026-03-04 14:00-15:30 Dentist
- @2026-03-04..2026-03-06 Conference
- @2026-03-04 22:00-02:00 Night shift            (ends the next day)
- @2026-03-04 09:00..2026-03-07 11:00 Trip
- @2026-03-02 09:00 Stand-up !weekly
- @2026-03-01 Rent !monthly until 2026-12-01 #home
- @2026-03-02 Run !daily except 2026-03-04,2026-03-05
```

| Part | Meaning |
|---|---|
| `14:00`, `14:00-15:30` | start and end, 24 h, local wall-clock time |
| `..2026-03-06` | last day of a multi-day event |
| `!daily` `!weekly` `!monthly` `!yearly` | repetition |
| `until DATE` | last day a repetition may start |
| `except DATE,DATE` | occurrences left out |
| `#name` | the calendar. Its colour is the tag's colour |

A monthly event on the 31st, or a yearly one on 29 February, skips months and years without that day. Start a word with a backslash (`\#`, `\!daily`) to keep it as text.

## Tasks

Normal Markdown tasks with a due date, in the forms the app already understands:

```markdown
- [ ] Send the report @2026-03-04
- [ ] Send the report 2026-03-04
- [ ] Steuer due 4.3.2026        (also: bis, @, 📅)
```

Lines in code blocks and HTML comments are ignored, as are templates and the trash. A note titled `YYYY-MM-DD` is that day's daily note.

## Adding and changing

- Select a day, then type. `Enter` adds a task due that day. A leading time (`14:00 Zahnarzt`, `14-15:30 Review`, `2pm Call`) suggests an event; the Task/Event switch decides.
- Click or drag in the grid to create an event, drag it to move, drag its edge to resize, double click to open the note at that line.
- For a repeating event you are asked: only this one, or all.
- Delete can be undone from the toast or with `Mod+Z`.

Each change rewrites only its own line. If that line has changed since it was shown, nothing is written. An open note is changed through the editor, so editor undo works.

New entries go to the note set in Settings → General → Calendar (default `Calendar`, created at the first entry), or to the day's daily note if that option is on.

## Keys

| Key | Action |
|---|---|
| `Mod+1` … `Mod+4` | day, week, month, year |
| `Mod+←` `Mod+→`, `Mod+T` | previous, next, today |
| arrows, `Home`, `End`, `PageUp`, `PageDown` | select a day or move between entries |
| `Enter` or typing | go to the input of the selected day |
| `Space` | tick the task |
| `Alt+arrows`, `Alt+Shift+arrows` | move, resize the entry |
| `Mod+Enter` | open the note |
| `Delete`, `Mod+Z` | delete, undo |
| `Esc` | input → grid → close |

## .ics files

Import and export are in the calendar's menu. Imported text is treated as untrusted: at most 2 MB and 5000 events, control characters stripped, Markdown and HTML escaped. Time zones are converted to local time. Recurrence rules the line format cannot express are simplified and reported. Export writes events only, with floating (local) times.

Subscribing to external calendar URLs is not supported.

## For other modules

```js
import { eventsAndTasksBetween } from "./calendar/data.js"; // async, loads the vault
import { itemsBetween } from "./calendar/model.js";         // pure

await eventsAndTasksBetween(from, to);
itemsBetween(items, from, to);
```

`from` and `to` are `"YYYY-MM-DD"` (or day numbers), inclusive. One entry per occurrence: `{ note, line, raw, kind: "event" | "task", date, end, time, endTime, repeat, until, except, tags, title, rawTitle, done, start, last, on }`. `start` and `last` are day numbers, `on` is the occurrence's ISO start date. Sorted by day, time (all-day first), title.
