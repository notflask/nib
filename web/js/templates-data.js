// Each entry pairs a title with a first question and the remaining Markdown.
export const TEXT = {
  library: {
    Debugging: [
      ["Bug-fix write-up", "What did the user see?", "## Root cause\nWhich assumption failed?\n\n## Fix\nWhy does the patch address the cause?\n\n- [ ] Add a test that failed before the patch\n- [ ] Verify on the affected version"],
      ["Bug report", "Expected behavior", "## Actual behavior\n\n## Minimal reproduction\n1. Start with a clean profile\n2. \n\n**Build / OS** · \n**Frequency** · "],
      ["Incident review", "Impact and duration", "## Timeline · {{date}}\n| Time | Signal | Response |\n|---|---|---|\n| {{time}} | | |\n\n## Prevention\n- [ ] Assign a follow-up owner and due date"],
    ],
    Planning: [
      ["Implementation plan", "What must be true when we ship?", "## Sequence\n1. Confirm dependencies\n2. Build the smallest working path\n3. Test failure modes\n\n## Rollout\n- [ ] Define a rollback trigger\n- [ ] Choose a success metric"],
      ["Project brief", "Who needs this, and why now?", "## Outcome\nHow will we measure improvement?\n\n## Scope\n- Essential · \n- Deferred · \n\n## Milestones\n| Date | Deliverable | Owner |\n|---|---|---|\n| | | |"],
      ["Weekly review", "Week ending {{date}}", "## What moved forward?\n- \n\n## What drained time?\n- \n\n## Next week\n- [ ] Protect time for one priority\n- [ ] Drop or delegate one commitment"],
      ["Project spec", "Goal", "## Non-goals\n\n## Approach\nDescribe the happy path and one edge case.\n\n## Open questions\n- \n\n## Acceptance criteria\n- [ ] "],
    ],
    Brainstorming: [
      ["Idea sprint", "How might we…", "## Three directions\n1. The cheapest solution\n2. The opposite of today\n3. No constraints\n\n## First experiment\nWhat could we learn in an hour?"],
      ["Assumption map", "What are we betting on?", "| Assumption | Evidence | Cost if wrong |\n|---|---|---|\n| | | |\n\n## Riskiest assumption\n- [ ] Design a test that could disprove it"],
      ["Pre-mortem", "Imagine the project failed. What happened?", "## Warning signs\n- \n\n## Countermeasures\n| Risk | Early signal | Owner |\n|---|---|---|\n| | | |"],
    ],
    Learning: [
      ["Reading summary", "Source and author", "## Argument in one sentence\n\n## Best evidence\n- Include a page or timestamp\n\n## My response\nWhat changed my mind? What remains unclear?"],
      ["Concept deep dive", "Explain it without jargon", "## How it works\n1. \n\n## Example and counterexample\n- Fits · \n- Breaks · \n\n## Recall test\nCan I reconstruct it tomorrow?"],
      ["Practice log", "Skill · {{date}}", "## Drill\n- Repetitions · \n- Accuracy · \n\n## Feedback\nWhere did I hesitate?\n\n## Next session\n- [ ] Repeat the hardest part slowly"],
    ],
    Documentation: [
      ["Meeting notes", "Agenda · {{date}}", "## Attendees\n\n## Notes\n- \n\n## Decisions\n- \n\n## Action items\n- [ ] Owner · task · due date"],
      ["Decision record", "Context", "**Status** · Proposed · {{date}}\n\n## Options considered\n| Option | Benefit | Cost |\n|---|---|---|\n| A | | |\n| B | | |\n\n## Decision and consequences\nWhen should we revisit this?"],
      ["Runbook", "When to use this procedure", "## Prerequisites\n- [ ] Confirm access and environment\n\n## Steps\n1. \n\n## Verification\nWhat signals success?\n\n## Recovery\nHow do we undo each change?"],
    ],
    Productivity: [
      ["Daily note", "Today · {{date:YYYY-MM-DD}}", "## Priorities\n- [ ] \n- [ ] \n\n## Log\n- {{time}} · \n\n## Tomorrow\nWhat deserves another hour?"],
      ["To-do list", "Must finish", "- [ ] \n\n## If time allows\n- [ ] \n\n## Waiting on\n- [ ] Follow up with · "],
      ["Focus session", "One outcome", "**Start** · {{time}}\n\n## Distractions to revisit\n- \n\n## Wrap-up\nWhat is the very next action?"],
    ],
    Publishing: [
      ["Blog post", "Opening hook", "## The problem\nTell a specific story.\n\n## The idea\nShow a worked example.\n\n## Takeaway\nWhat can the reader try today?\n\n- [ ] Verify sources and links"],
      ["Release notes", "Highlights · {{date}}", "## Added\n- \n\n## Fixed\n- \n\n## Upgrade guide\nWho needs to take action?"],
      ["Editorial pitch", "Working headline", "## Reader and promise\n\n## Why now?\n\n## Reporting plan\n- [ ] Find a primary source\n- [ ] Seek a dissenting view"],
    ],
    "Web development": [
      ["Code snippet", "Use case", "~~~\n\n~~~\n\n## Inputs and output\n\n## Constraints\nList dependencies and supported browsers."],
      ["Page audit", "Page URL", "## Baseline\n| Device | Load time | Layout shifts |\n|---|---|---|\n| Mobile | | |\n\n## Checks\n- [ ] Keyboard navigation\n- [ ] Contrast and zoom\n- [ ] Slow network\n\n## Highest-impact fix"],
      ["API contract", "Method and path", "## Request\n~~~json\n{}\n~~~\n\n## Responses\n| Status | Meaning | Client action |\n|---|---|---|\n| 200 | Success | |\n| 400 | Invalid input | |\n\n## Authentication and limits"],
    ],
  },
  // Sub-notebook, initial note, tag, library entry
  starters: {
    Empty: [],
    "Knowledge base": [["Topics","My first concept","knowledge","Concept deep dive"],["Sources","Source notes","reference","Reading summary"]],
    "Product development": [["Discovery","Product vision","product","Project brief"],["Delivery","First milestone","engineering","Implementation plan"],["Decisions","First trade-off","decision","Decision record"]],
    "Side projects": [["Ideas","Possibilities","idea","Idea sprint"],["Active","Weekend build","project","Project spec"]],
    Website: [["Content","Homepage copy","writing","Editorial pitch"],["Development","Launch checks","web","Page audit"]],
    "Daily journal": [["Days","Today","journal","Daily note"],["Reflections","First week","review","Weekly review"]],
    "Reading list": [["Queue","Read next","unread","To-do list"],["Finished","First book","books","Reading summary"]],
  },
};
