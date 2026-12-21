# Flashcards

Spaced repetition from lines in your notes such as `Ableitung von sin:: $\cos x$` (no space before `::`, one after it).
Code blocks, inline code, math and tables are skipped, so `std::vector` is not a card.
Copy this folder to `<app config dir>/plugins/flashcards/` and enable it in settings (or "Add" in the web version).
Grants required: `notes.read`, `ui`, `storage` (review schedule).

From the command palette: "Review due cards", then "Show answer", then "I knew it" or "Again". The card is shown in the
sidebar panel (as plain text; formulas are not typeset). Intervals: 1, 3, 7, 16, 35, 90 days. "Practise the open note"
ignores and keeps the schedule. Renaming a note or editing a question starts that card afresh.
