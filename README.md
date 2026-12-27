# Mo's Incremental Everything

> **This is a personal fork of [Incremental RemNote](https://github.com/bjsi/incremental-everything)** (formerly *Incremental Everything*) by Jamesb, Hugomarins and Jonathangimeno. All credit for the plugin itself — incremental reading, prioritization, scheduling, analytics, and everything else it does — belongs upstream; read their README and [documentation site](https://hugomarins.github.io/incremental-remnote/) first. This fork is **unlisted** on RemNote, tracks upstream (currently synced to upstream v1.0.316, commit `87789a0` of 2026-12-18; this fork is version 1.0.320), and layers the changes described below on top.

This document only describes **what is different from upstream**. If a feature isn't mentioned here, it works exactly as in the original plugin.

---

## New properties on Incremental Rems

Both appear as visible properties under every Incremental Rem.

### Rotation

A plain-text scheduling override, written the way you would say it. Reviewing the Rem with **Next** then reschedules it by the rotation, bypassing the SRS scheduler entirely (a date you pick with the Reschedule button, below, wins for that one review). Leave it empty or write `Default` for normal scheduling — which is upstream's: the **Multiplier** scheduler by default (next interval = the item's current interval × 1.5) or the **Saturating Curve**, chosen in the settings window or per Rem in the Reschedule popup. A Rotation overrides either.

Two kinds of rotation:

- **An interval, counted from the day of the review:** `10` (days), `10 days`, `3 weeks`, `4.5w`, `1 week 2 days`, `1 week and 2 days`, `a week and a day`, `1w2d`, `6 months`, `daily`, `once a day`, `weekly`, `fortnightly`, `monthly`, `yearly`, `every 3 days`. Whole days, months and years are counted on the calendar: `1 month` on 31 January lands on 28 February, and `7` lands on the same weekday at the same time of day even across a daylight-saving change. A fractional or mixed length (`1.5 months`, `2 weeks 1 month`) is a plain span of days.
- **Days of the calendar** — the item comes back on the next such day after the review:
  - a weekday or several: `sunday`, `every sunday`, `mon, wed, fri`, `monday to friday`, `every weekday` (each one, Monday to Friday), `weekdays`, `weekends` (both days — Saturday *and* Sunday) — which two days are the weekend, Saturday and Sunday or Friday and Saturday, is the setting **Weekend Days** (Priority & Scheduling → Rotation); with Friday and Saturday, `weekdays`, `working days` and `last weekday of the month` mean Sunday to Thursday;
  - every N weeks on a day: `every 2 weeks on monday`, `every 2 weeks on saturday`, `every other friday`, `fortnightly on monday`, `every second tuesday`;
  - weekdays counted: `every 4 weekdays`, `every 2 weekdays`, `every other weekday`, `every 4 working days` — that many weekdays after the review, the weekend skipped (reviewed on a Wednesday, `every 4 weekdays` comes back the next Tuesday; on a Friday, the next Thursday);
  - once a week on a weekday: `once a week on weekdays`, `once a fortnight on weekdays` — a week (or two) after the review, moved to the next weekday if that falls on the weekend (reviewed on a Wednesday, the next Wednesday; on a Saturday, the Monday nine days on). The same with days you name: `once a week on mon, wed, fri` (reviewed on a Saturday, the Monday nine days on), `once a fortnight on tue or thu`, `once a month on monday` (a month on, then the next Monday);
  - a weekend is **both days** unless you write "once": `weekends`, `every weekend`, `on weekends`, `weekly on weekends` come back on Saturday *and* Sunday. For one day, name it (`saturday`) or say once — `once a week on weekends`, `once on a weekend`, `once a weekend`: the weekend's first day, so reviewed on a weekday the coming Saturday, and on a Saturday or Sunday the next Saturday;
  - every other weekend: `every fortnight on the weekend`, `every 2 weeks on weekends`, `every other weekend`, `every 2 weekends` — both days of every second weekend, keeping its rhythm like `every 2 weeks on monday` (due and reviewed on Saturday 21 November: Sunday the 22nd, then Saturday 5 and Sunday 6 December); `once a fortnight on weekends` or `once every other weekend` for one day (Saturday 5 December);
  - a day of the month: `1st`, `every 1st of the month`, `1st and 15th`, `the 15`, `last day of the month`, `end of month` (a day the month does not have, like the 31st in April, means its last day);
  - a weekday of the month: `first saturday of the month`, `last friday`, `second tuesday`, `first and third monday`, `last weekday of the month`, `second last friday` (the one before the last; also `second to last`, `penultimate`);
  - every N months: `every 3 months on the 1st`, `quarterly on the 15th`, `every 2 months on the first monday` (a skip can be up to 520 weeks or 120 months);
  - a date of the year: `3 march`, `march 3rd`, `first monday of january`.

**A rule that skips keeps its rhythm.** `every 2 weeks on monday` counts its weeks from the date the item was due on, not from the day you got round to it: due Monday 2 November and reviewed on Wednesday the 4th, it comes back on Monday the 16th. If the item's due date is not a day the rule could have produced — you have just written the rule — the series starts at the next matching day.

A rotation lands on a calendar day: anything *between* zero and one day (`2 hours`, `30m`, `0.5`) is rejected, because the next-review date is stored as a day reference and cannot hold less than a day.

**`Rotation: 0` is allowed and means "always due".** Each review reschedules the item to today, which is already in the past, so it comes back in every future session until you change the rotation — it is a permanent always-in-the-queue marker, not a one-off repeat. It will not reappear within the *same* session, since the queue does not show an item twice in one sitting.

- **Inheritance:** when a Rem is made incremental, it inherits the Rotation of its closest incremental ancestor. Set `Rotation: 1 week` on a project note, and every extract created under it rotates weekly.
- The **Next** button shows the time until the rotation date under its word (e.g. `7 days`), and its tooltip says how the rotation was understood (`Rotation: every 2 weeks on Mon`).
- **A rotation that cannot be read is said so, never guessed at.** A typo (`evry sunday`, `2 weeks on mnday`) turns Next amber with `invalid rotation` (and Open's outline amber), the chip under the document's title shows it in red, and reviews fall back to the normal scheduler until you fix it. The same goes for a comma between digits that could mean two things: `1,000 days` is a thousand days and `1,5 weeks` one and a half weeks, but `1,15` on its own is refused — write `1st and 15th`, or `1.15`. Nor is a word quietly dropped: "once" with several days in each week, month or year and nothing to make them one — `Weekdays once`, `once on mon and fri`, `once a month on the 1st and 15th` — is not understood either; write `weekdays` for every weekday, or `once a week on weekdays` for one a week. In the chip a long rotation that is not understood is shortened; the whole of it is in the property and in the tooltip.

**The 📚 Inc Rems chip** under a document's title shows, when the document is itself an Incremental Rem, its facts on one line: its priority (in its colour), the rotation in words (`🔁 every 2 weeks on Mon`), when it is next due (`next Mon 23 Nov (in 9 days)`, or `due now`), and its reviews and the time spent on them (`2 reps, 0.6 min`). Hover a fact for more — the rotation's tooltip says on which day a review today would land. The chip comes first under the title, above other plugins' widgets there such as Remzot's on-page menu: RemNote draws those in the order the plugins register them, and this plugin registers the chip before anything else when it starts. (Remzot, from its version 0.4.2, moves its menu below the chip itself when it happens to start first.)

### First Added

A date property recording the day the Rem was first made incremental in this knowledge base. A Rem you dismiss and later make incremental again keeps that first day: it is read back from the review history the Rem kept (its earliest entry, not counting sessions you added by hand or reviews imported from a flashcard). Rems made incremental before this property existed have it empty. Purely informational — the Rems Table (below) shows it, sorts and filters by it, and lets you change it.

### A tag you paste or type

`Some text #[[Incremental]]`, pasted or typed, gives a Rem the tag and nothing else: upstream then treats it as priority 50, with no date of its own. Here it gets its properties a moment later, as if you had pressed `Opt+X` on it: the priority and the rotation of its closest incremental ancestor (also one pasted together with it), else the defaults, with a first date and *First Added*. A priority or a rotation you wrote with it stays, and if you undo the properties they stay away.

This needs the plugin to be running where you add the tag. For Rems tagged before, run **"Incremental: Fill In Empty Properties"** once: it finds every Incremental Rem that has no properties, fills them in the same way and says how many there were. Their *First Added* is then the day you ran it, since RemNote does not record when a tag was added.

Removing the tag by hand takes the Rem out of the queue, the counters and the tables at once.

### The review history stays

A Rem keeps its reviews when it stops being incremental, whichever way that happens: dismissed, its `#Incremental` tag taken off by hand (also while the plugin is busy with something else), or **Remove from Queue** in the Change Priority popup, where upstream throws them away. They move to its *Dismissed* tag, and come back when you make it incremental again. When RemNote refuses a write half-way, the Rem is left as it was, and the **Not saved** notice says so.

## The Rems Table

The table of all Incremental Rems (**Open Rems Table**, `inc`, `Opt+Shift+I`, or **View All** on the 📚 chip) and the list of one document's Incremental Rems (a click on the 📚 chip) show each item's properties and let you change them where they are:

- **Under each title:** the Rotation in words (`🔁 every 2 weeks on Mon`; in red when it is not understood; `🔁 none` without one), `Added 27 Mar 2026` (First Added), then the reviews, the time spent and when it was last reviewed.
- **Click to change it:** the Rotation, the Added date, the next date on the right of the row, and — as before — the priority badge. Each opens a small editor under the row; Enter saves, Escape closes it.
  - The **Rotation** editor reads your text as you type (`every 2 weeks on Mon — reviewed today, back on Mon 7 Dec`) and will not save a text it cannot read. **Clear** sets it back to `Default` (no rotation). A new rotation applies from the next review.
  - A new **next date** (today or later) is recorded the way **Reschedule** in the editor (`Ctrl+J`) records it: a *Rescheduled in Editor* entry in the item's history, not a review.
- **Filter by Rotation:** with a rotation, without one, not understood, one kind (every N days or months, days of the week, days of the month, dates in the year), or one rule — each with its count.
- **Sort by Rotation:** most frequent first (or last, with ↓); items whose rotation is not understood, then items without one, always come at the end. **First Added** replaces upstream's *Created At* in the sort and in the date filters (*Added*); when First Added is empty, the date the Rem was made incremental is used.
- **Reviews are reviews:** the count, the *Reviews* sort, *last reviewed* and the *Last Review* filter count only reviews — not priority changes, reschedules in the editor or the "made incremental" marker, which upstream counted as well. In the Rems Table *last reviewed* was missing altogether, so its sort and filter did nothing.

## The queue review bar

The answer-button row is rebuilt into eight buttons, with **Another** in the middle:

**Previous · Next · Open ↗** | **Another** | **Reschedule · Dismiss · Options · Skip**

Left of Another each button is an icon over its word, and as wide as its word; right of it each is its icon alone (hover for its name). The two sides take equal halves of the row, so Another stays in the middle of the card; only when one side does not fit in its half does it move aside. Under **Next** you see when the item will next be due if you press it — just the time, e.g. `5 days` or `11.4 months`. While an action runs the whole row greys out, so a double press cannot fire twice. Where upstream has the same action (Reschedule, Dismiss, the new tab, the Options panel's tools), the icon is upstream's, so the two plugins read alike.

**On a phone** the same eight buttons show their icons alone, on one line, in the same order, with Another in the middle (a phone has no tooltips to name them), and **Next** keeps the time under its arrow. The Options panel shows its tools' icons alone, the date picker's three buttons say just **Next**, **Open** and **Skip**, and the already-reviewed row reads ← · the status · Open · →. A phone has no new-tab part: RemNote's app has no tabs to open.

- **Previous** steps back to the last card. Going back to something you just reviewed shows it in the *already-reviewed* state described below. Going back to one you skipped and pressing Next records an ordinary review — upstream would delete the item's previous review in that case.
- **Next** (blue outline) — record a review, advance. The review is saved **before** the queue moves on, and whole or not at all. If RemNote refuses it, the item stays on screen and stays due, a note you typed with it is kept, and a notice at the top right titled **Not saved** says so until you close it. Upstream has since made its own Next move on at once and save in the background; this fork keeps the save-first order for Next, Open, Skip-with-offset and the offset picker.
- **Open** (green outline; its keyboard command keeps the name *Open Editor*) — records the review **and opens the Rem in RemNote**, so you can process it immediately. Scheduling happens before navigation, so the review is never lost. The Rem opens straight from the item, with no other card showing in between; RemNote starts the queue afresh when you come back to it. Its **↗** part (on a computer; `Ctrl+Shift+G` from the keyboard) does the same but opens the Rem in a **new browser tab**, so the queue carries on in this one: the review is recorded and the queue moves on, as with Next. An `(OpenLink)` item opens its link(s) instead, as Open does.
- **Another** (it was 🔄) — sets this Incremental Rem aside (no review, no reschedule — it stays due) and **immediately shows a different due Incremental Rem in its place**. Each press draws from a **new shuffle** of everything due in this queue: any of them can come, a more important one more often, whatever your Sorting Criteria's randomness is. The one you set aside goes back in, so it can come up again later — not straight away: the last few set aside (up to five, fewer in a small queue) wait until something else has been shown. In **Practice in Order** there is no shuffle: Another goes on to the next item in the document, and starts over at the end. If this is the only Incremental Rem due in the queue, a message says so. **Skip** leaves an item the same way, but it does not come back in this visit, and what follows is whatever RemNote already lined up next, usually a flashcard; Another gives you another Incremental Rem now. Keyboard priority changes (`Ctrl+Opt+↑/↓`) and **Copy Rem ID** (`Ctrl+Opt+I`) act on the Incremental Rem Another brought in, not on the one set aside.
- **Reschedule** — opens the date picker under the row (see *Custom scheduling* below).
- **Dismiss** (red outline) — dismisses the item, recording the review that is ending.
- **Options** toggles a second row holding the power-user tools: Change Priority, Review Note, the Web-Clipper URL button (when the item has one), and Help. Review with Timer, Scroll to Highlight / Bookmark and Read point join the row only when their subsystems are switched on (see *Options, off by default* and *Slimmed down* below). Reschedule is no longer here — it has its own button — but `Ctrl+J` still opens upstream's Reschedule popup.
- **Skip** (purple outline, last in the row) — advances **without recording a review or rescheduling** (the item stays due).

### Custom scheduling: the Reschedule button

**Reschedule** opens a picker row beneath the buttons: a −/+ stepper with a typeable number, a **Days / Weeks / Months** toggle (months are calendar-aware) and a live preview of the landing date — and under them three buttons that read back your choice: **Next in 3 weeks** records a review with that date, **Open, next in 3 weeks** does the same and opens the Rem, and **Skip to 3 weeks** moves the date with **no** review recorded. Enter in the number field is *Next*; Escape closes. (Until version 1.0.252 each of Next, Open and Skip had a ▼ that opened the picker for its own action.)

A review recorded this way is a normal review — with its review time — only the landing date is yours.

A picked date is a **one-off**. On the Multiplier scheduler the item keeps growing from the interval it already had, so *Next in 3 weeks* does not turn a 5-day item into a 3-week one — upstream's Reschedule popup is the place to set a new base interval. A Skip-with-offset likewise moves only the date and leaves the item's rhythm alone.

### `(OpenLink)` titles

If a Rem's visible title ends with `(OpenLink)` (case-sensitive), **Open** (and `Ctrl+G`) opens the Rem's extracted external URL(s) in browser tabs **instead of** the Rem document — one tab per URL. If no URL is found, the Rem document opens as usual. Without the suffix, only the Rem document opens and URLs are never auto-opened. Useful for link-queue items you want to read at the source.

A click on **Open** may open a tab by itself. The keyboard (`Ctrl+G`, `Ctrl+Shift+G`) and the omnibar may not: they run in the plugin's own frame, which never gets your key press's permission to open a tab, so they need **pop-ups allowed for remnote.com** in your browser (in Chrome: Settings → Privacy and security → Site settings → Pop-ups and redirects → *Allowed to send pop-ups and use redirects* → Add `https://www.remnote.com`; or, after a blocked try, the blocked-pop-up icon at the right of the address bar → *Always allow*). A click allows one tab, so a title with more than one URL needs that setting too. When the browser blocks the keyboard's tab, a message says so and the item stays on screen with nothing recorded — click **Open** instead.

## Keyboard shortcuts (rebindable in RemNote → Settings → Shortcuts)

| Shortcut | Action |
|---|---|
| `Ctrl+G` | The full **Open** flow from the keyboard: records the review and opens the Rem straight from the item, including `(OpenLink)` handling, whose link tabs need pop-ups allowed for remnote.com (omnibar: "Incremental: Open Editor") |
| `Ctrl+Shift+G` | **Open in a new tab** — Open's ↗ part from the keyboard: records the review, moves the queue on and opens the Rem in a new browser tab — its link(s) for an `(OpenLink)` title (omnibar: "Incremental: Open Editor in a New Tab"). It needs pop-ups allowed for remnote.com, as `(OpenLink)` does; when the browser blocks the tab, the item stays and nothing is recorded |
| `Opt+T` | Next item in queue (alternate binding, same as upstream's `Cmd/Ctrl+Right`). On an item that is a PDF, RemNote's PDF viewer uses `Opt+T` itself: use `Cmd/Ctrl+Right` there, or clear RemNote's PDF shortcut |
| `Opt+B` | Skip — advance without recording a review |
| `Opt+R` | **Another** item — show a different due Incremental Rem now, drawn from a new shuffle, no review |
| `Ctrl+E` | **Edit Item in Queue** — opens the **✎ Edit** panel over the Incremental Rem on the queue screen; the same key (also while typing in the panel), ✓ Done or Esc closes it. Outside the queue it does nothing, but it does take `Ctrl+E` there (on a Mac, end-of-line in text fields). To use another key, or none, change it in RemNote → Settings → Keyboard Shortcuts → **Plugins** ("Incremental: Edit Item in Queue"), as for every shortcut in this table. A bare `E`, RemNote's *Edit Flashcard Now* key, cannot be used: a plugin's single-letter shortcut would also take the letter from everything you type |
| `Ctrl+P` | **Preview Item** — the Incremental Rem on the queue screen (or the focused Rem) in a popup where it can be edited; the same key, or Esc, closes it. On Windows and Linux Ctrl+P is RemNote's *Search All Notes*: rebind one of the two |
| `Opt+X` | **Toggle Incremental** — make the Rem (or the selected Rems) incremental, or dismiss it if it already is. A selected piece of text becomes an extract; you can type on in the line at once. In the queue, with nothing selected, it acts on the item on screen |

On a flashcard these keys leave the card alone — even when its Rem is itself an Incremental Rem — and `Opt+T`, `Opt+B` and `Opt+R` say they work on Incremental Rems only. Rate flashcards with RemNote's own keys. (`Opt+X` does work there, on the card's Rem: see below.) Upstream's **Reschedule** (`Ctrl+J`) on such a flashcard reschedules the Rem's incremental schedule and leaves the card on screen to be rated. **Change Priority** (`Opt+P`, `Ctrl+Opt+P`, `Ctrl+Opt+↑/↓`) on something that is not an Incremental Rem says so, instead of opening an empty window. While the queue is between two items — a button or a key has just moved it on, and the next item is not there yet — a key never lands on the item you left: those that move the queue on are ignored, and those that open a window wait for the next item. Upstream's **Copy Rem ID** (`Ctrl+Opt+I`) copies the Incremental Rem on screen when nothing is focused or selected; upstream's version only knew flashcards there and said "No Rem focused or selected".

**Opt+X replaces upstream's two keys** (`Opt+X` to make incremental, `Ctrl+D` to dismiss). It acts on what you have selected, else on the Rem your cursor is in — in the queue, else on the item on screen. A selection of several Rems is dismissed only when all of them are incremental; otherwise the rest are made incremental. **In the queue a dismissal needs a second Opt+X:** the first press only says so, on a small card at the top of the window, and the second counts for as long as that card is up — six seconds, or less if you move on. Opt+X does nothing on RemNote's own screens (e.g. the finished screen) or on the "Already reviewed" row. On a flashcard it makes the card's Rem incremental, or dismisses it. Words you select on a flashcard cannot be extracted, because RemNote does not tell a plugin which words they are: `Opt+X` says so, and a second press makes the card's whole Rem incremental. It cannot extract text from a PDF either: RemNote does not tell plugins about a selection inside its PDF viewer. Both original commands are still in the omnibar ("Incremental: Extract / Tag Rem", "Incremental: Dismiss Rem"), without a key.

A dismissal from the keyboard (Opt+X, or the omnibar's Dismiss Rem) and upstream's **Reschedule** now work as they do upstream since v1.0.164: the queue moves on at once and the change is written in the background a moment later. If that write fails, a notice at the top right says which Rem was not saved, and a note typed with it is kept for the item's next review. For that moment the queue's keys (Next, Skip, Another Item, Open) ignore a press, so a quick second key cannot land on the item you just left.

Two upstream defaults collided with Chrome DevTools, which matters when RemNote runs in a browser tab, and were moved: **Review in Editor** `Ctrl+Shift+J` → `Ctrl+Shift+E` (a command that is off by default here now, see below), and **Toggle Ignore Tag** `Ctrl+Shift+I` → `Ctrl+Shift+Y` (it was `Ctrl+Shift+G` until version 1.0.252, which now opens the queue item in a new tab).

## Queue behaviour

### Items are shown as the Rem, not the source document

- A queue item renders **the Rem itself in the queue body**, using RemNote's real document renderer — actual formatting and powerup properties — not a plugin-drawn approximation. It opens **at its top**, also when RemNote remembers that you last left that document scrolled half-way down. It is **read-only for the keyboard** — see *Writing into an item* below. Three exceptions: a RemNote video Rem (*Upload File › YouTube URL*) plays in RemNote's own video player, and — from upstream unchanged — an Incremental Rem with exactly one source that is an ordinary Rem shows that source Rem (tag it `#extractviewer` to show the Rem itself), or, when that source is a highlight, the highlight's card. Other video items (a Rem that is a YouTube link, a Video Extract) are shown as the Rem; upstream's own video players are off here — see *Video* under *Slimmed down*.
- An IncRem with a PDF/HTML source attached shows this outline too — the source reader is disabled entirely in this fork (see below), so there is no 📄 Read document button. Highlight-type items keep upstream's isolated view.
- The breadcrumb above the item (in the document view and the isolated card) shows each ancestor with the **icon RemNote gives it**: a folder's or document's own emoji or coloured folder picture — e.g. **📒 Zotero › 📄 Items** — RemNote's folder picture for a folder without one, and RemNote's page icon for a document without one. It stays on one line: when the names do not fit, crumbs fold to their icon (the middle ones first, then the top one) and the item's parent is shortened with an ellipsis. Hover a crumb for its full name; click it to open it.
- The notes sidebar **never opens on its own**. The footer under the item (type + child/descendant/flashcard counts, without the properties of the tags on it, and taken again after an edit) ends with a small **✎ Edit** button (see *Writing into an item*).
- Clicking the breadcrumb row, the footer, the info bar, the priority chip, the isolated card or the margin around the item leaves keyboard focus with RemNote, so the queue's shortcuts keep working after the click. The isolated card's text can still be selected and copied. A review note you left unfinished reopens with its item without taking the keyboard; click into it to type.
- An Incremental Rem's review time counts from the moment it appears on screen, not from when the queue lined it up (which is while you are still on the card before it).
- If the plugin restarts while you are in the queue (an update), or you reload the page there, the session carries on: items you have already seen are not served again, what Another brought in stays on screen, and a document's queue stays that document's — its counter, and only its Incremental Rems.
- **A document's queue waits for its own items.** While the plugin is still reading which Rems belong to it — seconds, or half a minute for a folder of tens of thousands — flashcards come up and the counter has no `+ N`. Upstream fills that time with the figures and the items of the whole knowledge base.
- RemNote's **Learn New** queue is a queue here too: the counter, the plugin's shortcuts and that document's own Incremental Rems. Upstream takes it for an ordinary page.
- Leaving the queue by navigating away (**Open**, a link, a document) ends its session as closing it does. When you come back, nothing the queue had lined up before is mixed into the new session, and no Incremental Rem is shown twice in it unless you set it aside with Another.
- **Skipping quickly** (Skip, `Opt+B`) does not run the queue dry: it keeps a few Incremental Rems ready and refills them as soon as they run out, so they keep coming however fast you go, and a queue with no flashcards left does not end while some are still due.
- A queue in which **only Incremental Rems are due** used to stop on RemNote's "finished" screen. Upstream's fix for that is in: after a brief flash of that screen the first Incremental Rem appears.
- A document's **Practice All** and **Practice in Order** show only the Incremental Rems that are due, as the normal queue does; upstream shows every Incremental Rem in the document there. Its flashcards are RemNote's business — Practice All still shows them all.
- **Scrolling a long item from the keyboard:** the arrow keys do not scroll an item (or a flashcard) taller than the screen — RemNote never gives its scroll area keyboard focus, and plugins have no way to. Click into the text and use **Page Up / Page Down** (`fn+↑` / `fn+↓` on a Mac).

### Writing into an item

In RemNote's queue, the queue's own keys stay live while the caret is inside a document that a plugin shows there: with the caret in a bullet, `H` skips the item, so does `→`, and whatever letters you have bound to answers rate it. RemNote only holds its queue keys back when its own focus tracking says a text editor is focused, and it does not enter such a document in that tracking; a plugin, which runs sandboxed, can neither see those keys nor set that focus.

So in this fork **the queue view does not take the caret at all**: nothing can be half-typed, half-shortcut. Text can still be selected (for an extract with `Opt+X`), links and checkboxes still work. To write into the item, use one of two places where typing is safe — both checked with the same keys:

- **✎ Edit** (or `Ctrl+E`) in the footer under the item (upstream's editor over the card): RemNote's own editor in a panel laid exactly over the item, with formatting, clozes, `/` commands and `[[` references. It sits outside the queue, so the queue's keys are off while you type there. **✓ Done** (the panel's bar, or the same footer button), `Ctrl+E` or Esc brings the queue view back, and the queue's keys with it; the panel also closes when the queue moves on, or ends. For an item that is shown as its one source (above) it opens what you see: the source. `[[` search results and the plugin's own popups (Change Priority, Reschedule) are drawn above the panel; in upstream's version such a popup still opens behind it in RemNote 1.30.18.
- **`Ctrl+P` — Preview Item:** the item in a popup, as the same document page, editable. The queue's own view of the item steps aside while the popup is open (two editors of one page would move each other's cursor and scramble what you type). Esc (or `Ctrl+P` again, also while you type in it) closes it and you are back on the item; an Esc for a list over the text (`[[`, `/`) closes only the list.

One exception, where the queue view stays editable and RemNote's queue keys therefore stay live while you type in it: **RemNote's phone and tablet apps**, which have no `Ctrl+P`. **✎ Edit** is offered there too (upstream lays its panel over the top of the screen, above the keyboard). On a phone the panel shows a **Document** as its outline, as the queue does, because RemNote's own page stays empty for it there (see *On the phone*): you can write in its Rems, but not change its name or its properties. So far ✎ Edit has been tried only in Chrome made to show RemNote's phone and tablet layouts.

**A RemNote video Rem** follows the same rule: its page in the queue (RemNote's own video page — the player, its outline and its flashcard buttons) is read-only for the keyboard as well. In RemNote 1.30 that page has nothing to type into in any case, and `Ctrl+P` shows the same page.

### Items you've already reviewed

When you go back with **Previous** to something you have already reviewed, it appears with a different, deliberately harmless set of buttons:

**Previous · ✓ Already reviewed, due in 4 days · Tue, Aug 18 · Open ↗ · Next**

**An item reviewed on another device** (or anywhere else since this device read its list) is not shown: the queue re-reads each item just before it hands it to RemNote and passes over one that is no longer due, so it never comes up. When RemNote had already been given it (it takes the next item one step ahead), or the other device's review synced in only moments before — right after RemNote starts, typically — the item is skipped the moment it appears, with a message such as *Skipped “Weekly (OpenLink)”: already reviewed — next Sat 12 Dec.* After **Previous** it stays, with the row above. The counter, the tables and the 📚 chip catch up with what other devices changed each time you open a queue and, on a computer, every five minutes.

**None of these buttons changes the item's schedule.** *Next* simply moves on, *Previous* steps back, and *Open* takes you to the Rem without recording a review (its **↗** opens the Rem in a new tab and moves on, also without a review — as `Ctrl+Shift+G` does on this row) — which is why Previous and Next look identical here. The keyboard behaves the same way: `Opt+T` / `Cmd/Ctrl+→` only move on, `Ctrl+G` opens the Rem like the row's *Open*, and `Opt+X` and `Opt+R` do nothing here (Opt+R says why). The row offers no way to re-review, reschedule or dismiss the item; the point is that "already done" is visible and safe to click through. If you do mean to dismiss it, the omnibar's **"Incremental: Dismiss Rem"** still works — without recording a second review.

You should only meet this row when you went back, or when another device's review arrives while the item is already on screen. An item you have just reviewed is not handed to RemNote a second time, and if RemNote shows it again right after its review all the same, the queue moves on by itself. Should that ever happen, **"Incremental: Copy Queue Diagnostics"** copies what the queue did in the last minutes.

A third way to meet this row: you change an item's **Next Rep Date** by hand while it is on screen. The queue picks up the new date straight away, so the item is not served again until it is due.

### Info bar under every queue item

Upstream shows its info bar under Incremental Rems, plus a card bar under flashcards that carry a card priority (removed here — see *Slimmed down*). Here one info bar appears under **every** queue item, flashcards included, and leads with the **due-IncRem priority distribution**: a stacked bar across the plugin's ten priority bands (0s, 10s, … 90s), coloured on a fixed scale by priority value — red for the 0s (most urgent) through blue for the 90s. A band's colour can therefore differ from the priority chip's and from the bar's own left border, which are coloured by where that priority sits among all your Incremental Rems (below).

Band widths are proportional to their counts, so the shape of your backlog reads at a glance; every band shows its number, zeros included; and the band holding the current item's own priority is ringed, so you can see where what you're reviewing sits against the rest. Hover for the exact figure and share of each band.

After the distribution the bar shows the item's own repetitions and review time. Priority is not repeated here — it lives in the chip at the top of the queue (below).

Control it under **General → Queue → Queue Info Bar**: all items / Incremental Rems only / all items but Incremental Rems only on mobile (the default) / off.
On a phone or tablet the distribution can be left out, keeping only the repetitions and time: **General → Queue → Priority Distribution on Mobile** (on by default).

### The queue counter

Upstream appends the number of due Incremental Rems to RemNote's card counter (`30 + 1620`). This fork adds, in parentheses, how many of those have a **priority below 10** — the red 0-band of the distribution bar — so the counter reads **`30 + 1620 (1064)`** in Compact and **`30 Left + 1620 (1064)`** in Beautiful. Both figures say how many Incremental Rems of this queue are **still due**: they fall when you review, reschedule or dismiss one, and not when an item merely passes by — **Skip** and **Another** leave them as they are, because such an item is still waiting. In the queue of the whole knowledge base, the distribution bar's first band and the figure in parentheses count the same items; in a document's queue the counter covers that document, while the bar still shows the whole knowledge base.

### Priority chip in the queue's top bar

The `P50 (92.5%)` chip at the top right is the one place priority is shown, for Incremental Rems and flashcards alike.

The percentage says **where that priority stands** among all your Incremental Rems, from the most important end (0%) to the least (100%): `92.5%` is close to the least important end. Items with the same priority share one place, the **middle of their group**: with 8 Incremental Rems more important than P5, 1,058 at P5 and 562 less important, every P5 item reads `33%` (up to version 1.0.318 it read the end of the group, `65.5%`). So the number changes only when the item's priority or the rest of your collection does. The Rems Table, the 📚 list, the History tab and the **Change Priority** popup (`Opt+P`: the *Relative* line under its slider, new in upstream v1.0.295) rank the same way. Hovering gives the three counts behind the figure and names where the priority came from. In a document's queue the popup also gives the rank within that document.

The chip's **colour** is upstream's: since upstream v1.0.193 every priority colour in the plugin — the badges in the editor, the tables, this chip, the info bar's left border — comes from one map, so a priority has the same colour everywhere. The map places a priority where the written percentage does, at the middle of the group of items that share it, on a ramp that changes fastest across the most important third. Each knowledge base has its own map. It is built when the plugin starts: priorities you change during a session move the percentage at once, but the colours only at the next start, or when you run **"Incremental: Refresh Rem Cache"**.

Under a flashcard the chip shows the priority of the card's Rem if that Rem is (or was) an Incremental Rem, otherwise **its document's** (inside a Card Cluster it follows the card that is on screen, not the cluster's first card) — and only that one document's: the lookup stops there and never walks further up, so a card inside a document you haven't prioritised shows no chip at all. If the source has been dismissed, the chip shows the last priority its review history recorded; if a priority cannot be read at all, it shows a grey **P?**. Clicking opens the priority editor only when the number is the item's own live Incremental-Rem priority; for a document's priority, or a dismissed Rem's, the chip does nothing. On RemNote's own screens — the finished screen, checkpoints — there is no item, and no chip.

Set it under **General → Queue → Priority Chip in Queue Top Bar**: always show (the default) / always hide / only on web / only on mobile. In a window narrower than 800 px it is hidden all the same, because there it would lie on RemNote's card counter or the deck's name (its place stays while a *No Inc Rem* countdown runs there, or the notice that Incremental Rems are switched off on this device).

### Both queue variants

Everything here works in RemNote's **Compact** and **Beautiful** queue variants, and with either of Beautiful's card styles (*Focused* and *Editor-like*; RemNote 1.30.24 has them, and the switch between the variants, in Settings → Queue). The queue-pause countdown (*No Inc Rem Mode*, with its ✕) appears left of the priority chip — upstream now draws it inside its own badge, which this fork replaces with the chip. In Beautiful: the priority chip sits in the top bar's action row (next to the +, ✎ and ⋯ icons), on the bar itself, with no box around it; the info bar under flashcards is docked just above the answer buttons, below RemNote's AI Explanation, exactly as upstream docks its own bar; and the counter reads **`N Left + M (U)`** (upstream's suffix only appears in Compact). An Incremental Rem fills the card down to the button row, and the Options row and offset picker grow the button area while the item shrinks to make room. **Collapse Queue Top Bar** (for Incremental Rems; it takes effect when RemNote is reloaded) works in both variants: upstream's does nothing in Beautiful; here that header folds to a thin strip which opens when you point at it. On touch screens, where nothing could open it, the bar stays in both.

### On the phone

In RemNote's phone app the queue body stayed white for many Incremental Rems. The cause is RemNote's: the document page it draws for a plugin fails for a **Document** on a phone (while drawing its Share button) and is left empty. What follows applies **only in RemNote's phone app** (and its tablet app, if that identifies itself as RemNote's app) — desktop, the web app and iPad browsers are unchanged. It has been seen on an iPhone, except for what version 1.0.318 corrected there and for ✎ Edit: the card starting below the top bar, the outline ending at the footer line, no button staying grey after a tap, and the ✎ Edit panel have so far been checked only in Chrome made to show RemNote's phone layout. Each part can be switched off on its own in `src/lib/mobile_experiments.ts` (the code is marked `MOBILE-EXPERIMENT`).

- **A Document is drawn as RemNote's own outline, under its name.** In place of the document page the queue body shows the Document's name and, right below it, RemNote's outline of its Rems — real formatting, editable. What it leaves out is the table of properties RemNote lists under a title (Priority, Next Rep Date, a tag's properties…). A long name keeps to three lines until you tap it. Anything that is not a Document keeps RemNote's page, and so does a Document that is a PDF, a web link, a video or an audio recording: RemNote's page works for those.
- **The breadcrumb looks as it does on desktop** — the parent documents with their icons, on one line, with no box and no rule under it. Where RemNote draws its own page (an Extract, a PDF…), RemNote's phone page header ("‹ Tag(s)", or ☰ and a breadcrumb) is hidden so this breadcrumb shows instead; with it goes RemNote's bottom tab bar (home, search, +, calendar, cards), which that page used to bring up over the answer area (in the ✎ Edit panel as well). A tag's "Properties · Templates · View Configuration" line wraps instead of being cut off at the right edge.
- **A smaller queue top bar** (Beautiful queue): its two rows take 54 px instead of 68 (below the iPhone's own status bar), with smaller buttons and a 14 px card counter. Nothing is removed from it.
- **The answer buttons are icons on one line** (see *The queue review bar*), which leaves the item most of the screen. Under them, the info bar's priority distribution can be switched off for phones and tablets — **General → Queue → Priority Distribution on Mobile** — leaving only the repetitions and review time.
- **The footer is one line** — "Document • Incremental Rem" — with no statistics, and with **✎ Edit**. The outline above it scrolls inside the card and ends at that line.
- The queue body and the answer buttons carry their own layout and fallback colours, because RemNote's stylesheet does not reach the plugin in the phone app (without the colours, grey text and icons are black in dark mode). Since upstream v1.0.294 the plugin's other windows — Change Priority, Reschedule, the Rems Table and the rest — carry their styles as well; until then they came out as bare, unspaced text there. That has been checked on a computer with RemNote's stylesheet taken away, not yet on a phone.

### Deterministic ordering among equal priorities

When several due items share a priority, the **most overdue comes first** (both in the live queue and in the IncRem table's "Queue Order" view). Upstream's priority-weighted randomness lottery still applies on top (default 20%; set Sorting Criteria → randomness to 0 for strictly deterministic order).

## Intentionally different / removed

- Upstream's green **🎯 Target Incremental Rem** boxed read-only queue view is replaced by the editable document view described above.
- Upstream's **New Tab** button is folded into **Open**: its ↗ part opens the Rem in a new browser tab — but, unlike upstream's, it also records the review and moves the queue on, as Open does.
- Upstream redesigned its answer bar (v1.0.235–240: icon buttons, a compact bar under 520 px). This fork keeps its own rows but follows that look: upstream's line icons over one-word labels and its flatter button style (no shadows, slightly shorter) — with the icons alone on a phone (told by the device, not by the pane's width).
- Upstream's drag gesture on **Next** (drag up to repeat tomorrow, drag down to repeat today) is gone; the Reschedule button's date picker replaces it. Upstream's dashed "P Edit" hint (press P for RemNote's pop-up previewer) is not shown either.
- Upstream's `×1.5` / `curve` scheduler chip on the Next button is not shown; Next shows only the time until the next review.
- Upstream's **← Back to isolated view** button, which floated over every item shown in context, is removed. Items still start in the isolated card according to *Use Isolated Card View in Queue for* (highlights, by default), and the card's **View in Context** still switches to the full view — there is just no way back for that item.
- **A document's queue covers what it always did.** Since v1.0.295 upstream's Light Mode opens a document's queue faster by leaving out the Incremental Rems that belong to it only through a source or a tag of a Rem **inside** the document, or a link to one; there they wait for the queue of the whole knowledge base. This fork always runs in Light Mode and keeps the full coverage, so the queue of a very large document may take a moment longer to open (`quickDocumentScope` in the flags file, below, switches to upstream's way).
- **A queue opened while the plugin is still starting** gets its Incremental Rems as soon as they are loaded, also when no flashcards are due. Before, it could stay on "No flashcards are due" until you left it and came back.
- Upstream's spoiler protection (**Hold Back Spoiler IncRems**, which holds an Incremental Rem back while one of its own flashcards is due) is **off** by default here — upstream ships it on. Switch it on under General → Queue.
- The translated READMEs (ES, PT-BR) are removed in this fork; see upstream for translations.

## Slimmed down in this fork

This fork disables the upstream subsystems its owner doesn't use (everything remains in the code behind a single flags file, `src/lib/fork_gates.ts` — any of it can be re-enabled by flipping one boolean):

- **All PDF/reader tooling** — the in-reader highlight toolbar (bookmark / extract / tag-as-incremental / peek), PDF Control Panel, source popups (Opt+O / Opt+Shift+O), reading-position memory, source pins (Pin Source Quote, also for a whole subtree; AI transcribe), *Follow the Queue's Sources* in a second window and *Open in Another Window*, the Logos Bible Software bridge, the tag-rems-with-images scan, and the in-queue reader itself: queue items always show the rem outline (no 📄 Read document button). Read sources with RemNote's own reader.
- **Flashcard features** — the card info bar, batch card priority, card-maintenance commands (the flashcard-prioritisation engine was already off), True/False cards (with *Judge by Emoji*), the scissors and True/False answer sheet on multiple-choice cards, *Recognition First*, the FSRS scheduler-data import, the bridges that let other plugins set card priorities or link card videos, the Card Enablement Audit and empty-Extra-Card-Detail cleanup, the hidden-slot migration commands, the Hide Front Extras command, the flashcard repetition-history popup (so no 🃏 Cards History button in the repetition-history popup), cloze-creation commands, and upstream's *Card Cluster Extra Details* (the tested member's Extra Card Detail in a Card Cluster) with the read-back of cluster ratings into the Flashcard History. The editor's priority widget is on/off here rather than upstream's three modes, since its third mode existed only to add a card-priority editor beside rems with flashcards. The **Change Priority** popups (⚡ in the queue, and `Opt+P`) no longer offer a *Card Priority* section either: this fork never creates `CardPriority` tags, so the section had nothing to act on. *Batch Priority Change* lists and changes Incremental Rem priorities only, and its *Reps* column counts reviews, not priority changes.
- **Analytics** — Priority/Weighted Shields, Practiced Queues and its per-card session tracking. (The Study Dashboard is kept.)
- **Editor utilities** — heading/outline restructuring, listify/bulletize, text-case converter, Convert Extracted Markup, reference finder, read points.
- **Video** — upstream rebuilt Incremental Video: its own players for YouTube links, Video Extracts and local video files, a choice between its player and RemNote's for a RemNote video Rem, and transcripts, snapshots and card videos around them. All of it is off here (`videoSurface`), the players included. A YouTube player can no longer run inside a plugin's frame (upstream's finding), so upstream's player **creates a document in your knowledge base** — "▶️ Incremental RemNote video player", holding an Embed Website Rem that it re-points at each video — and loads a player page hosted on upstream's site in it; its transcript and snapshot buttons also look for a helper program on your computer. Here a RemNote video Rem plays in RemNote's own player, exactly as before, and a YouTube-link item or a Video Extract is shown as the Rem (open the video from there). Before this sync such an item showed the old in-plugin YouTube player, which upstream reports as a black box in current RemNote.
- **Outside helpers** — everything that needs a program of upstream's running on your computer, or a browser extension: the Chrome Companion extension's listener; the media tools — *Store linked images & audio in RemNote* (one Rem, or with descendants), *Cycle Image Size*, the Local Media Bridge, *Upscale image with ChatGPT*, *Redraw image as SVG with Claude*, *Read aloud* and *Add pronunciation*; **Search & Browse** and the Search Engine (upstream's command took `Ctrl+D`); **Find Sources**, **Check Statement**, **Ask Your Sources** and **Find Interference**, with the corpus provider behind them and the *AI Helper & Your Library* settings (so the parent selector shows no 📚 suggestion), the **Corpus Reader** commands (open in it, follow the queue in it, play the passage) and the book-figure tools, whose three hidden tags are registered but never used; and, in the Study Dashboard, the count of deleted Rems' reviews and the Corpus Reader's time (no request goes to the helper, and neither the "Include deleted Rems" box nor the Corpus ones are shown).
- **Audio Playlist** and **Send Pane to Another Window** (upstream's `Opt+Shift+Z`) — off.
- **Misc** — upstream's stall diagnostics, all debug/repair commands, Priority Review Documents and the Priority Queue, the Plugin Hub sidebar panel and onboarding tips, queue cooling, upstream's own queue-toolbar priority badge (the fork's chip replaces it), and the card-priority badge upstream added to *Visited Rem History* (its Incremental Rem badge is kept).
- **Modes** — Full performance mode is retired (the fork always runs Light; upstream lets you choose Full) and the startup "running in Light Mode" banner is gone. Upstream's **Super Light Mode on Phones**, which puts no Incremental Rems in the phone's queue at all, is off and not offered (`superLightMode`). Upstream's warm start is on, as it is upstream: start-up loads the Incremental Rem cache from a copy kept on the device and re-reads only what changed since. The command **"Incremental: Refresh Rem Cache"** re-reads everything on demand, and rebuilds the priority colours with it.
- **Migration commands** — Import-with-History, Transfer IncRem Data to Parent, and Copy/Paste Rem Sources (upstream groups the latter with the PDF tooling).

**Options, off by default** — merged from upstream but switched off; each is one boolean in the same flags file (or one setting):

- **Review with Timer** — the 📝 button in the queue's Options row, the *Review in Editor* buttons in the IncRem table and list, the `Ctrl+Shift+E` command, and upstream's *Recover Interrupted Editor Review* (`editorReviewTimer`).
- **↪ Move a review's time to another Rem** — upstream's button on each record of the Repetition History popup, which gives a review's study time to the Rem your cursor is in without changing either schedule; off here (`historyMove`).
- **Duplicate-source check** — upstream warns when you make incremental a Rem whose web page already has an Incremental Rem, and adds an *Incremental Rems by Website* list; off here (`duplicateSources`).
- **Toggle Text to Speech** — upstream's `Opt+Shift+T`, which turns RemNote's Text to Speech on or off for the card on screen or the selected Rems; off here (`textToSpeechToggle`).
- **Hold Back Spoiler IncRems** — a setting, visible under General → Queue, off by default (on upstream).
- **Priority Bands (badges in tables)** — a setting under General → Appearance, off by default. Upstream gives every Incremental Rem that can appear as a table row (one carrying a tag of yours that has properties) a hidden *PriorityBand0–9* tag for its priority range, and draws a coloured badge such as "10s" in its table cell, since plugins cannot draw inside RemNote tables. With the setting off, nothing is tagged or drawn, and both band commands — *Refresh Priority Badges (Tables)* and *Remove All Priority Band Tags* — are hidden. To clear band tags written earlier, switch the setting on, reload, run **"Incremental: Remove All Priority Band Tags"** (it asks first, and loses no data — the tags only mirror the priority), then switch it off again.

**Changed:** the three history sidebar tabs (Incremental / Flashcard / Visited Rems) are merged into **one "History" tab** with collapsible sections. Kept: the 📚 Inc Rems counter under document titles, the No-IncRem queue timer, Sorting Criteria, all IncRem priority tools, and repetition history (Ctrl+Shift+H). **Sorting Criteria** no longer shows *Flashcard Randomness* (only Priority Review Documents used it, and they are off), and its card ratio is titled **Incremental Rem Frequency** ("One Incremental Rem after every N flashcards") — same setting, same stored value.


## Settings, in one window

As upstream, every setting lives in the plugin's own window — here the command is **"Incremental: Settings"** (quick code `is`). Where upstream leaves RemNote's plugin-settings panel empty, this fork puts one row there that points to the window.

The window is reorganised into **three sections** holding the 21 settings that still do something here (settings belonging to disabled subsystems are hidden, not deleted — their stored values survive). Also not listed: upstream's **per-type schedulers and initial intervals** (documents / videos / highlights / rems) — the general scheduler and interval apply to every type — **Mastery Drill**'s switch, which is opt-in upstream, so the drill stays off here, and the settings upstream has added since for features that are off here. One of those does act here, at upstream's default: **Ignore Same-Day Reviews** (on) — a second review of an item on the same day, before it is due again, keeps its next date. In this fork's queue that cannot happen (an item already reviewed is not served again, and after Previous it has the "Already reviewed" row), so it matters only for reviews recorded outside the queue.

1. **General** — split into *Queue* (queue info bar, priority distribution on mobile, priority chip, collapse top bar, isolated card view, spoiler hold-back) and *Appearance* (priority widget in the editor, the two left-border indicators, hiding the Dismissed tag, priority bands — off by default).
2. **Priority & Scheduling** — *Priority* (default IncRem priority, step size), then *Scheduling* (initial interval, the Default Scheduler switch — Multiplier or Saturating Curve — the multiplier, and the curve's first-review and max intervals), then *Rotation* (Weekend Days).
3. **Advanced** — Hide-in-Queue integration, flashcard response-time limit.

The Hide-in-Queue warning about duplicate powerups — the one thing here that can genuinely break the plugin — renders as a red callout rather than a sentence buried in the description.

## Commands in the omnibar

Every command this plugin registers is prefixed **`Incremental: `** in the omnibar, so they group together and are findable (upstream's one prefixed command, "Incremental RemNote: Settings", becomes "Incremental: Settings"). Several are also renamed (upstream → here):

- Make Incremental (Extract) → Extract / Tag Rem
- Dismiss Incremental Rem → Dismiss Rem
- Reschedule Incremental Rem → Reschedule Rem
- Open Incremental Rems Main View → Open Rems Table
- Preserve history & remove → Delete Rem, Keep Study History
- Cancel No Inc Rem Timer → Cancel Queue Pause Timer
- Quick Increase / Decrease Priority Number → Make Less / More Important
- Remove Parent / Remove Grandparent → Remove Parent / Grandparent from Card
- Open Sorting Criteria → Open Queue Sorting Criteria

Fork-only commands: **Toggle Incremental (Make / Dismiss)**, **Edit Item in Queue**, **Another Item in Queue**, **Skip Item in Queue**, **Next Item in Queue (alt shortcut)**, **Open Editor**, **Open Editor in a New Tab**, **Preview Item**, **Fill In Empty Properties** (see *A tag you paste or type*), and **Copy Queue Diagnostics** (the queue's recent decisions, for a bug report).

Quick codes are unchanged.

**Copy Rem ID** (`Ctrl+Opt+I`, upstream's) copies the Incremental Rem on the queue screen when nothing is selected; upstream's finds nothing there and says so.

### The ⋯ menus

The document's and the queue's **⋯** menus have one plugin entry, **Incremental RemNote…**, which opens upstream's Menu Hub, a small panel of actions under the menu. Here it lists only the actions of features that are on. A document's hub has Make Incremental Rem (or, on an Incremental Rem, Remove Incremental Rem tag), Set Priority, Batch Priority Change and Study Dashboard. The queue's hub has Sorting Criteria, Study Dashboard, No Inc Rems for 15 min and Disable Inc Rems on this device.
