# ADO Team Explorer

ADO Team Explorer is a client-side Azure DevOps dashboard for team standup, quality-assurance tracking, and saved-query review. It helps a team review current sprint work, monitor work-item flow, spot recently changed items, review Azure DevOps queries, and surface pull requests that are not already attached to visible work items.

The app is a browser-based React + TypeScript single-page app. It does not have a backend service; it calls the Azure DevOps REST API directly from the browser using a personal access token (PAT).

## What the app does

### Pull requests

The Pull requests page sits between Queries and Backlog. Its toolbar **View** selector offers
**Team PRs**, **My PRs**, and **To review**, and follows the global setting for remembering your last view.
All three views are scoped to active PRs in the selected team's configured repository. **Team PRs**
and **To review** cover the review queue: PRs that have either the configured Azure DevOps team or
the signed-in user assigned as a reviewer. The app resolves the team's identity from its configured
team name and the user's identity from the PAT, then unions two `searchCriteria.reviewerId` queries
and a `searchCriteria.creatorId` query for your own PRs, removing duplicates before loading PR details.
**My PRs** shows all of your active PRs in the repository, including drafts and PRs with no reviewers
yet (Azure DevOps adds required reviewers when a draft is published). Drafts appear only in **My PRs**.
There is no target-branch, area-path, or sprint restriction, and PRs without linked work items are
included. If the current user cannot be identified, the team queue is shown with a warning
that personal assignments are unavailable; an unresolved team is reported as an error.
Only those PRs' checks and linked work-item details are loaded; there is no work-item area scan.

**To review** lists every published PR that has you as a reviewer, directly, through the configured
team, or through another reviewer group, and that you haven't approved, whatever its validation
state. A Wait for author or Reject vote keeps a PR in the list. Configured-team assignments don't
require Graph membership access for that team. Direct membership in other reviewer groups is
checked when available (Azure DevOps Graph read access is required); lookup failures show a warning
but do not exclude configured-team assignments. Drafts and your own PRs are excluded.

To review starts with the **Ready for your review** chip pressed, highlighting the PRs worth opening
now. Every required check must be passing; a pass that has since expired counts. Reviewer policies
(minimum or required reviewers) don't block, since they wait on the review itself. A failing Comment
requirements policy blocks only while an open thread waits on the author: one of yours with nothing
new since your feedback (see below), or someone else's whose latest comment isn't the author's.
Threads the author answered last, or that only the author commented in, don't hold the PR back, so
another reviewer's slow resolving or the author's own notes never hide it from you. The Inbox's To
review section uses the same rule. Anything you're waiting on must also have
been answered. That covers your open
(Active or Pending) threads you commented in and a Wait for author or Reject vote. They count as
answered when, after your latest comment, vote, or Wait for more updates, someone else pushed, the
PR's author commented anywhere, or anyone replied in a thread you commented in. With all your threads
resolved and no Wait for author or Reject vote, nothing is waiting. Until then the row is dimmed and
**Next step** reads "Waiting on author" with your vote or open thread count; once answered it reads
"Updated since your review · You · review again". This reuses the threads loaded for latest activity;
if they cannot be read, your feedback doesn't hold the PR back, but a failing Comment requirements
policy does.

**Mentions you** highlights others' published PRs where someone @mentioned you in an open thread
since your latest comment, vote, or push there, whether or not you're a reviewer and whatever its
checks. **Next step** reads "Mentioned you · You · reply in Azure DevOps". These PRs also appear in the
Inbox's To review section, and a newer mention brings back one you put away. **Could use your input**
highlights PRs you review where a required check (other than Comment requirements or Work item
linking) has been failing for 3+ days, by when Azure DevOps last evaluated it, or where nobody has
voted 3+ days after the PR was published and you have no open feedback on it. It shows on the Pull
requests page only, in Team PRs and To review.

To mute any PR you review until it changes, whatever its checks or comments, press the hourglass
**Wait for more updates** toggle at the end of its **Next step** cell. Say a small push left your
comments open, a required check is failing, or other reviewers' comments are still unanswered. The
toggle shows on row hover or keyboard focus (always on touch screens) and stays pressed while you
wait. It is offered in To review and on your review rows in Team PRs, not on drafts, your own PRs, or
PRs you approved. The row reads "Waiting on author · You're waiting for more updates" and leaves the
chip until the next push by someone else, author comment, or reply in your threads, compared by Azure
DevOps timestamps rather than your clock. A mention of you newer than the one you'd seen when you
chose to wait ends it too. If a required check other than Comment requirements was
failing when you chose to wait, the wait also ends once required checks pass (an expired pass counts;
a re-run still in progress doesn't). Press the toggle again to stop waiting. The choice is saved in
this browser only. A wait is forgotten once it no longer holds (newer activity, your own comment or
vote, or the failing checks passing), or, for a PR that no longer loads (completed or abandoned), 30
days after you chose it. Resolving threads alone doesn't end it. While thread data can't be read, the
wait is kept but not applied.

The toolbar has a quick filter beside the page title, as on Backlog and Triage; `/` and Ctrl/Cmd+F
focus it. The page shows no PR count; while the filter has text, screen readers hear one ("3 of 8 PRs").
The filter keeps the PRs whose displayed text contains what you type, ignoring case and surrounding
spaces: the title, `PR id`, repository, target branch, the Draft and Work items unavailable markers,
each linked work item's type, ID, and title, the author ("Unknown author" when missing), the
required-check summary and each check in its tooltip (such as "CI: Expired"), and the next step with
who acts next. **Open for** is left out because the age and latest activity change on their own, so a
filter on them would stop matching; so is the approval count. The text is kept when you switch views
or refresh, and clears when you change teams or leave the page. The Needs attention chips count the
PRs the filter leaves, while the queue snapshot still describes the whole view, like the Backlog's
summary ribbon. A message appears when no PR in the view matches.

The table lists PRs oldest first, about two lines each, in five columns: **Pull request** (title,
with a Draft badge on drafts, `PR id · repository → target branch`, and a separate linked-work-item row beneath
the PR metadata, with each item shown by type icon, bold ID, and title as on Development cards),
**Author**, **Open for** (age over the latest activity, such as "Pushed 2h ago", whose tooltip names
who acted and when), **Completion gates** (the Development card's checks →
approvals → ready strip and approval count, over a one-line required-check summary whose tooltip
lists each check), and **Next step** (what blocks the PR and who acts next). Multiple failing,
pending, or expired checks are summarized by count, with check names in the tooltip rather than
a wrapping list. Unlike the Development card, an expired required check or a draft keeps the
strip short of ready. Latest activity is read from each PR's discussion threads (one extra request
per PR) and is the newest push, review vote, comment, or draft publish; vote resets, reviewer changes,
and policy updates are ignored. If the threads cannot be read, the line shows "Activity unavailable".
**Needs attention** highlights validation problems, PRs open 14+ days, missing reviewers (drafts excluded), PRs
waiting for their first review (no reviewer has voted yet and every required check is passing; a
pass that has since expired counts; failing, pending, or unknown checks and drafts do not), and PRs
**Ready for your review**, **Mentions you**, and **Could use your input** (described under To review;
Team PRs offers them too). A view leaves out chips that can never match there: Ready for your review,
Mentions you, and Could use your input on My PRs, and No reviewers on To review. Each view
remembers its own chip in this browser, including a cleared one, whether or not the last view is remembered.
The queue snapshot follows the selected PR view, showing author/repository totals, an age
distribution (under 3 days, 3-6 days, and 7+ days), and the oldest PR. Displayed ages use
hours (table only), then days, weeks, months, and years as they grow; sorting and attention thresholds retain exact ages. A shared-check watch
summarizes repeated required-check failures and can highlight validation issues in the table.
It ignores Comment requirements and Work item linking policies, which fail on routine author
follow-up rather than environment or pipeline problems, and it does not treat repeated policy
failures as proof of a system outage. The standard sync status and
refresh control reload the team scope; automatic refresh follows the global setting. All three PR views
show snapshot and table skeletons during the initial load and each refresh instead of displaying stale rows.
Each PR row also has a **Reload** button in its Pull request cell, shown on hover or keyboard focus
(always on touch screens). It reloads only that PR's status, reviews, checks, activity, and linked work items;
other rows stay untouched. A failed manual reload keeps the row and shows its error there; use the same
button to retry. A PR that has merged, been abandoned, or otherwise left the inbox is removed.
Queueing validation, publishing, or completing reloads only that PR's row, with a spinner in its
**Next step** while it does, rather than the whole view; the row updates in place, or leaves the table once
Azure DevOps no longer lists the PR (for example after it merges). If the row can't be read again, the view reloads.
Expired required build validations can be queued with the **Queue validation** button in **Next step** after confirmation, provided
the previous build has finished. This requires Code (Read & write) and permission to queue the build.
A draft's next step is **Publish draft** (unless a required check is failing), with a **Publish** button
beside any **Queue validation** button. After confirmation it publishes the PR in Azure DevOps, which
adds required reviewers, evaluates branch policies, and opens voting.
Publishing requires Code (Read & write).
When one of your own PRs is **Ready to complete** (every required check passing and current, the
review policy satisfied, and Azure DevOps' trial merge of the latest push succeeded without conflicts),
**Next step** shows a **Complete** button. The confirmation dialog offers the merge types the target
branch's "Limit merge types" policy allows, deleting the source branch, and, when work items are
linked, completing them (off unless the PR saved otherwise). The merge type and branch deletion start
from any choice saved on the PR, then the ones you last completed a PR with in this browser (kept in
localStorage; a remembered merge type the branch doesn't allow is skipped, and a merge type the policy
forced isn't remembered), otherwise the first allowed merge type with the branch deleted. Completing sends the source commit of that
trial merge, so a newer push makes Azure DevOps refuse; the dialog stays open with the error. Azure DevOps may finish the
merge shortly after accepting it, shown as **Completing**. Completing never
bypasses branch policies, and other people's ready PRs still say to complete them in Azure DevOps.
Completing requires Code (Read & write) and permission to contribute to the target branch.

### Team assignments view

The default view is a standup-style Kanban board that:

- loads team members and sprint work items from Azure DevOps
- groups work items by assignee and status
- shows sprint context and delivery progress in a compact board layout
- applies quick text filters, member filters, hidden-tag rules, and type filters
- highlights recent changes or project-specific work-item activity
- adds PR-only cards for pull requests in the selected repository that are not already linked to visible work items

All settings/options dialogs use **Save** to apply pending changes and close. **Cancel**, Escape,
or clicking outside the dialog discards the entire draft; reopening starts from the applied settings.
This includes global Settings and Development, QA, Triage, Queries, Backlog, Test, and Pipeline options. Editing options
does not change the current view or persist settings until Save.

In Development options, a tag rule's typed match updates the draft once typing pauses, on Enter,
or on leaving the field. The board uses the new rules only after Save. A rule with no match yet
applies to nothing.

Development board cards show only what the card's row, column, and the current sprint do not already
say. Each card has a leading edge in its column's color, the work item type, ID, effort, and a
two-line title. States of three or more words use the first three words' initials in badges and
"Moved to" tags (for example, ICR and AFT); tooltips and hover details keep the full names.
The state appears only when it differs from the column's usual state, and the sprint
only when it is not the current sprint. Each linked PR gets one compact row. The Sprint view and the
QA board use the same cards, adding an owner avatar and a caption suited to each board.
Work item type icons use StrataKit's theme-aware neutral icon color in regular cards, compact cards,
and hover details.
Hover hints throughout the app use StrataKit tooltips rather than native browser titles. Compact
cards show their full hover preview instead of opening competing tooltips on individual indicators.

Each card also names its next step and, when it is someone other than the row's developer, who it
is waiting on. For a PR, the step is the first of: fix failing checks, rework after a rejection,
respond to review feedback, checks unavailable, waiting on pending checks (the pipeline), more
approvals needed (using that PR's required reviewer policy), and Ready to complete. A blocked card gives the
reason from its blocked tag or state. A Review card now assigned to someone other than the row's
developer says In testing or Handed off and shows who has it.

Each open PR also shows a three-segment progress strip: checks (red when failing, striped amber while
pending, green when passing), review (filling green toward the PR's required approvals, or red when
rejected and amber when waiting on the author), and ready to complete (outlined in green once the
PR can complete). The repository name appears only when a work item's PRs span more than one
repository.

Approval requirements come from each PR's applicable, enabled, blocking Azure DevOps policies,
using the existing policy request. Optional and non-applicable minimum-reviewer policies do not
add requirements; PRs with no applicable minimum show **No minimum**. Missing policy data shows
an unknown requirement rather than assuming zero or two. Azure DevOps must also report the
reviewer policy satisfied before a PR is ready, so excluded self-approvals or reset-vote rules
cannot be bypassed by the displayed vote count. Policies requiring specific reviewers or groups
also contribute their approval requirement, including a group's configured minimum (such as two
members). The displayed requirement is the largest applicable count, not a sum, since the same
approval can satisfy multiple policies; all applicable reviewer policies must still pass.

A recently changed card has a dot in its corner and a badge saying what changed and when, such as
"Moved to Review · 3h" or "PR 912 approved · just now". Blocked, Active, and Review cards show up to
four aging dots, one for each quarter of the Freshness tab's Stale threshold that has passed without
a tracked change, turning amber at three and red at four. New and Done cards have no aging dots, and
only stale Done cards fade.

On both Development and QA cards, assignment changes read "Assigned" when an unassigned item gains
an assignee, "Reassigned" when it moves between people, and "Unassigned" when its assignee is cleared.
A Development card marked In testing stays in its developer's row, so its assignment changes read
"Tester assigned" instead.

Development options > Members includes "Hide users with no activity" (off by default).
When enabled, member rows without cards matching the current filters are hidden.
PR-only cards count as activity. The setting is saved per team in browser local storage
and does not change the sprint view.

Below it, "Also hide users with only stale, done work" (also off by default) is a stricter version
of the same option. It additionally hides rows where every card is in the Done column and stale.
A card is stale once it has gone without a tracked change for at least the Stale threshold on the
Freshness tab (7 days by default). The option is always shown, but it can be
changed only while "Hide users with no activity" is on; a saved choice is kept, but has no effect,
while that option is off. A card whose freshness is still loading is not treated as stale, so its
row stays visible. Column counts and effort totals still include the hidden rows' cards, and if
every row ends up hidden the board says so. The setting is saved per team in browser local storage
and does not change the sprint view.

The board uses red for Blocked, slate gray for New, blue for Active, violet for Review, and green
for Done. These workflow colors also appear in sprint charts and journey trails; attention and
other semantic indicators retain their usual colors. The QA board's own column colors are unchanged.
The board leaves its columns untinted so the cards' colored edges carry status. Active and Review,
where in-flight work lives, get the widest columns and Done the narrowest. Blocked is tinted red
only while it holds cards; when it is empty it shrinks to a narrow "Blocked · none" rail. New and
Done cards are always compact, and each cell shows up to five compact or three full cards before
"Show more".

A Needs attention bar above the board counts the visible cards that match each signal: Blocked,
Failing checks (an open PR's required check is failing), Needs approval (an open PR has an unsatisfied
reviewer policy and is not waiting on its author), Idle 3+ days (Blocked, Active, or Review cards
unchanged for three days or more), With QA (a Review card now assigned to someone other than the
row's developer), Ready to complete, and Recently changed. Select one to highlight its cards in
place: the rest dim (hover or focus brings one back), matching cards move to the top of their cell
and are never hidden behind "Show more", and column headers show matches out of the total. Select
it again or choose Clear to return to the full board. The selection is not saved.

Each member's lane head sums up the lane: a load bar of their cards by column, how many cards are
open (not Done) with their total effort across all sprints, and up to two attention flags, most
urgent first (blocked, failing checks, idle 3+ days, needs approval, with QA, ready to complete).
The summary stays in view while you scroll through a tall lane. Use the chevron beside a name to
collapse the lane to one line, where each column shows a pip per card, the card count, and an icon
per attention signal present; select the chevron or any of the lane's cells to expand it again.
The Team member header shows how many people have lanes, and collapses or expands every lane at
once. Collapsed lanes are not saved.

Row chevrons on Development, QA, and Backlog point right when collapsed and down when expanded.

In Development's **Developers** view, each expanded column header has a collapse control.
Collapsed columns become narrow rails with a total card count and per-lane placeholder ticks,
counts, and attention icons, like collapsed rows. Hover or focus the header to see the column's
name, and select its expand button to restore its cards. This changes only the layout: lane totals and attention counts still
include those cards. Column choices stay through in-place updates and reset when leaving the view.

Start standup in the toolbar walks the team one person at a time. The speaker's lane is outlined,
expanded with every card shown, and scrolled into view; every other lane collapses to one line. A
Standup bar above the board shows a turn timer (amber after two minutes), the speaker with their
place in line, and the speaking order as avatars, checked once someone has had their turn; select
an avatar to jump to that person. Next (Ctrl+Down) moves on and becomes Finish for the last person,
Previous (Ctrl+Up) goes back, and End stops at any point. Order is Alphabetical or Most attention
first, which ranks people by their cards' signals (blocked counts most, then failing checks, idle
3+ days, needs approval, and with QA or ready to complete; recently changed doesn't count).
Changing the order starts again from the top. Only team members take a turn, not the Unassigned or
Assignee unavailable lanes. The order is fixed when standup starts: people who appear on the board
later join the end of the line, and people who drop off are skipped. Starting clears the member
filter and switches to the Developers view; the member filter stays locked while standup runs, and
switching to the sprint view or changing team ends it.

Development options > Members includes "Include QA testers in standup" (off by default). When it is
on, standup continues after the developers' turns with a "Name · QA" lane for each QA tester (the
same testers as the QA page), holding the QA page's items assigned to them. These lanes appear only
during standup, load QA data only while the option is on, and don't count toward the Needs
attention bar. The setting is saved per team and included in team exports.

Development opens on the Developers board, Quality Assurance on Testers, Triage on Table, Queries on Inbox,
Backlog on List, and Tests on Rows. Turn on Settings > Display > "Remember last page and view" to return to your last page when opening the site
without a page route, and reopen each page on its last view, such as Sprint, Flow, Inbox, Map, or Calendar.
An explicit page route always takes precedence. When off, the site opens on Development unless a route specifies
another page. The setting, last page, and each page's last view are saved in this browser, not in team exports.

Settings > Display > **Auto-refresh current page** is off by default. When enabled, its interval defaults to
15 minutes and accepts positive whole minutes. Both choices are saved in local storage (`standup:auto-refresh`),
not in team exports. Development, Quality Assurance, Triage, Queries, Pull requests, Backlog, Tests, and Pipelines each use their own last-refresh time
(per team where applicable). Only the current page refreshes when its data reaches that age; navigating to a
page with older data refreshes it on entry. Manual refresh resets that page's clock, and an in-progress load
is never overlapped. Failed automatic refreshes retain the normal error display and wait an interval before
retrying. The browser also checks elapsed time when focus or visibility changes, so a suspended tab catches up.

On the main **Inbox** page, use the refresh icon in a section header to reload that source instead of
refreshing the whole page. Sections that share the same team's board or pull request data may update together.
Projects always show their enabled sections. A project with nothing active shows **All clear**, even when
some items are snoozed. Use **Bring back** in the relevant section to restore put-away items.

The toolbar's View toggle switches between the Developers board and the Sprint view. The Sprint view is
the same board with one lane per sprint instead of per person: the current sprint first and open,
other sprints collapsed beneath it (with their dates), and items without a sprint last. It uses the
same cards, density, lane heads, and Needs attention bar, leaves out pull requests that have no work
item, and ignores the Members options. Each card shows its owner (the developer whose lane it sits
in on the Developers board) as an avatar, and a caption telling its journey this sprint: "Done Nov 2",
"Back from Review · 2d", "Added today", "Into Active today", "Active at start", or "4d in Active"
(amber from five days, except in New). Longer waits read in weeks, months, or years, such as
"3w in Active" or "1y in New", and the same units apply to the flow lines' "oldest" and to pull
request and change ages; hover over or focus a caption for the exact date and number of days. A thin
trail along the card's bottom edge shows the columns it has passed through, each segment sized by the
working days spent there. Hover over or focus a
card to see a dashed ghost where it started the sprint (or was added), or, if it is back there, the
farthest column it reached. The Needs attention bar adds Moved back (a card moved to an earlier
column during the sprint, such as Review to Active), and With QA compares a Review card's assignee
with its owner. Once the sprint's scope history loads, the current sprint splits into commitment
lanes and the corner label reads "Scope". **Committed at start** holds the cards planned when the
sprint began, with a note for any that rolled over from the previous sprint. **Added during sprint**
holds the cards added later, with a "Scope +13%" note comparing their effort with what was planned,
and those cards are flagged Added mid-sprint in the Needs attention bar. **Removed from sprint** is
collapsed by default. It shows the cards taken out of the sprint as dashed outlines with
struck-through effort, in the column they left from, along with where they went ("Moved to
Sprint 43 · Nov 1") and notes summing up those destinations. Removed cards never count toward the
attention bar or column totals. Moving or editing a card refreshes the affected sprint's scope
in place, so added and removed lanes update without a full view refresh. Moving the last
current-sprint card out still leaves its removed lane available.
Each Sprint view column header also gets a flow line. It shows a
sparkline of the column's effort on each working day so far, leaving room for the days still to
come. Beside it is the change since the sprint started: Done going up is green, Blocked going up is
red, and Blocked going down is green. Active and Review also show how long their longest-staying card
has been there ("oldest 9d", amber from five days). Hover over or focus the line for details.

In the Sprint view, a replay strip under the ribbon shows the sprint's effort by column on each
working day so far, with the days still to come hatched. **Replay sprint** takes the place of Start
standup in the toolbar and plays the sprint from its first day to today, one day a second. Use
Play/Pause, Previous day and Next day, or drag the slider to pick a day; "Day 3 of 10" beside it
names the day shown. On a past day, cards move (animated, unless the system asks for reduced motion)
to the column they were in at the end of that day, and a banner notes which day is shown, with
**Back to today**. Only the current sprint's cards with history that day are shown: cards added later
leave the board, and cards removed later return to Committed at start. The Needs attention bar,
recent-change highlights, and live card details (pull requests, next steps, tags, state, and sprint)
are hidden, effort stays at its current value, and the column flow lines stop at the day shown.
Switching views or teams, or starting standup, returns to today.

Beside Refresh,
"Synced 5m ago" says when the board's data last loaded from Azure DevOps (hover for the time). It
reads "Syncing…" while data loads, when the Refresh icon also turns into a spinner. Returning to a
team that was already loaded keeps that team's earlier time until you refresh. On every page,
**Manage team** is the last entry in the Team menu and opens the team's Azure DevOps settings in a
new tab.

Development options > Display includes "Compact cards" (off by default). It makes Blocked, Active,
and Review cards compact too. Each compact card shows its
title on one line and a single status line: the state when the column does not imply it, each PR's
progress, the next step and who it is waiting on, what recently changed, and aging dots and the
sprint on the right. Hover over or focus a card to see the full card along with its state, sprint,
owner, last change, and each PR's title, repository, and checks. The setting is saved per team in
browser local storage, is included in team exports, and applies to the Developers board, the Sprint
view, and the QA board, where Recently completed cards are always compact. Backlog options shows the
same setting as "Compact rows".

A sprint ribbon above the board, in both views, keeps sprint context on one line: the current
sprint's name and dates (hover for the full iteration path), working-day progress ("Day 5 of 10",
with days left counting today), current-sprint effort in points with a stacked bar by status, the
forecast tag, a small effort flow chart (expand it for the detailed chart and data table), and the
next sprint. The chart shades the sprint's remaining days and marks today with a dashed line. Lower-priority parts drop out as the window narrows. Each column header shows its card
count and its current-sprint effort in points.

Select the sprint name or dates to open the **Team calendar**. It shows four weeks of sprint
boundaries and time off for the whole team. Select a day and follow the **capacity** link below
the date to open that sprint's Capacity page in Azure DevOps in a new tab.

Select a weekday to add time off for yourself, search for a teammate, or choose **Whole team**.
The pencil beside an existing absence sets up a removal.
If the person also belongs to another configured team, check **Also add to** beside that team's
name to include it. Profiles that share a sprint calendar need only one update. The calendar
view, removals, and whole-team edits stay scoped to the current team.

**Use date range** shows how many weekdays will change in each sprint. The preview uses each
selected team's own sprints and skips dates already marked off. The person must be listed in
each affected sprint's Azure DevOps capacity. If they're missing, follow the link in the warning
to that team's sprint, update capacity in Azure DevOps, then choose **Recheck** in the calendar.
The calendar writes nothing until you confirm with the Add or Remove button below the preview.
If a save fails, retry just the failed teams and sprints without resubmitting successful changes.
**Undo** reverses only the dates changed by the latest save. It's available in the calendar and
in the confirmation toast after closing it.

The forecast tag shows the share of today's scope projected to be Done at sprint end: "On track"
at 90% or more, "At risk" below 70%, and just the percentage in between. Hover or focus it for a
current-sprint effort forecast. It splits effort into
three exclusive buckets, so nothing is counted twice: Not started (Blocked + New), In progress
(Active + Review), and Complete (Done). A stacked bar above each column shows the split at a glance:

- Start: the sprint-start snapshot, as committed.
- Now: current effort.
- Projected end: where the current pace lands at sprint end, drawn hatched because it is an estimate.

Every column adds up to 100% of its own total, so percentages are never skewed by scope changes;
a Total effort row shows each column's absolute effort. Scope changes appear separately below the
table as committed at start + added − removed = in sprint now.
Sprint-start membership comes from a WIQL `ASOF` query at the sprint start date, so items that
joined later count as added scope, and removed items stay in the Start column (which is why Start
can total more than Now).
The projection is a linear weekday trend per bucket, shown after at least one working day has
elapsed. It is measured against today's scope (added and removed effort are not trended), so the
projected buckets add up to the same total as Now. Unfinished work cannot fall below zero, Complete
is capped at today's scope, and Not started is capped at the effort still unfinished.
Projected effort is rounded to whole numbers that still add up to the total.
Like the ribbon's effort flow chart, this uses current-sprint work items (and removed items) matching
member/text filters, excluding PR-only cards. An item added and then removed mid-sprint is not
counted. Estimate changes can distort the trend. Missing history suppresses the forecast rather
than implying certainty.

### Quality assurance view

**Attention tags** highlight open work worth watching without treating it as a confirmed blocker.
Each team starts with **E2E** and **Release**; configure the list in **QA options > Attention tags**.
Names match exactly, ignoring case: Release does not match PreRelease. Save applies the draft;
Cancel, Escape, and backdrop dismissal discard it. An empty list turns tracking off and stays empty.
Settings are saved per team in this browser and included in team exports, not synced live.
Older settings and exports without this field receive the defaults. Saving configuration does
not change tags on work items.

The overview above Testers and Flow shows unique open matches and how many are absent from the
current filtered QA board. Tag totals can overlap. **Attention**, beside Testers and Flow, lists
all matching open work in the team's configured area and descendants, across **all iterations
and types**, independently of QA lookback, sprint, type, and hidden-tag filters. It includes old,
unscheduled, and not-yet-in-QA work without inserting it into misleading QA workflow columns.
Collapse and viewport visibility do not affect coverage. Unavailable QA data makes coverage
unknown rather than an exact count.

The Attention list uses Backlog-style rows without Value ranking or groups: item type icon,
ID/title and tags, Severity, Impact, Effort, Age, Sprint, State, Assigned to, and QA board visibility.
Click a tag or an editable field's value to use the same editors as Backlog; fields unavailable
for an item type stay read-only. Unassigned items come first.
Filter by one tag or search without changing the ordinary board filters.
Use the existing preview and item actions to inspect or edit work. Completed and removed state
categories, or removal of the last matching tag, take items off the list. A reopened tagged item
qualifies again. In-app saves recheck only the changed item and update the Attention table in place;
external changes appear on refresh.
Loading and failed checks never display a successful zero. **No open matches is not a
release-readiness verdict.** The normal QA board remains usable if the attention check fails.

The QA activity page surfaces recently created and changed work items for the QA side of standup,
using the Development board's cards, lane heads, and Needs attention bar, with:

- sprint and lookback filters
- state grouping and tag-based grouping
- work-item type filters
- Testers and Flow views of the same QA columns

Five columns follow work through QA: **Newly added** (recently filed New or Proposed items),
**Coming up** (current-sprint In Code Review items from the Development board), **Ready for QA**
(Available or Ready for Testing), **Back in development** (returned to Committed, Active, In
Progress, or Failed Testing after Ready for QA), and **Recently completed** (Done, Closed, or
Completed after Ready for QA). Items whose history could not load go to History unavailable. Ready
for QA gets the widest column and Recently completed the narrowest. Empty columns shrink to a narrow
rail that runs the board's full height, headed like the Development board's empty Blocked rail by
its color over a checked 0; select a rail to expand it. Coming up can always be collapsed, and its
rail then shows its count without the check. Column and lane toggles are not saved.

**Newly added** ranks cards by attention rather than sprint or oldest ID, in both Testers and Flow.
Creation freshness contributes up to 100 points, halving every seven days. A tag configured for Newly added
(such as Triage) adds 25 points. No state, assignee, or sprint change in the last three days adds 20 points;
the creation revision itself and unrelated edits do not count as follow-up. Unavailable history earns no
untouched bonus. Severity 1/2/3 adds 20/12/4 points, and Priority 1/2/3 adds 15/8/3; level 4 or missing/unknown
values add nothing. Equal scores show newer creation dates first, then higher IDs. This lets recent reports
lead while still surfacing important, untriaged work. Column membership, filters, tester lanes, and the ordering
of other columns are unchanged.

Each card shows the person its column follows: who filed it, its owner (Coming up), its tester, who
sent it back, or who verified it. A caption says where it stands: "Filed 3d ago", "2d in AFT",
"Failed testing · 1d" or "Sent back · 1d", "Verified Nov 2", or "Likely today" for a Coming up card
whose PR satisfies its reviewer policy and has passing required checks. Cards without a sprint say so.

A ribbon above the board shows the current sprint and its working-day progress, a QA flow bar
splitting the board's items by column, the lookback window, and the next sprint. The Needs attention
bar counts the cards matching each QA signal: Failed testing, Bounced 2+ times (sent back from QA at
least twice), Needs a tester (Ready for QA or Coming up without a tester), Waiting 3+ days (in Ready
for QA), Untriaged 3+ days (New with no sprint), Arrived late (reached QA with three or fewer
working days left in its sprint), and Recently changed. Select one to highlight its cards: the rest
dim, and column headers count the matches.

**Testers**, the default view, gives each QA tester a lane, sorted by name, with the Developers
board's lane heads: a load bar, "N open · M done", and flags for failed, bounced, waiting, late, and
untriaged cards. Coming up and Ready for QA cards sit in their tester's lane, or in **Needs a
tester**. Other columns follow the person on the card, so work filed, sent back, or verified by
someone who isn't a tester goes to **Everyone else**, which starts collapsed behind the testers'
lanes. Each of those two lanes appears only when it has cards. Testers are the members chosen on the
QA options Testers tab. When none are chosen, they are inferred from recent QA history: people who
pick up testing work, or verify or send back other people's handoffs, more often than they hand work
to QA. This includes testers outside the selected team's member list, so their assignments appear
in their own lane and under Testing in Flow rather than Needs a tester.
An info button beside the Testers heading notes inferred testers and opens that tab, and if no
testers are found the view says so and offers Choose testers. **Flow** shows the columns without
lanes and splits Ready for QA into Needs a tester and Testing. While QA data loads, the skeleton
mirrors the current view.

**Start QA standup** sits where Start standup does on the Development page and works the same way:
it switches to the Testers view, opens only the speaker's lane, and has the same Standup bar,
shortcuts, and order options. Only testers take a turn, not Needs a tester or Everyone else. Most
attention first ranks testers by their cards' QA signals, with failed testing weighing most and
recent changes not at all. Switching to Flow or Attention, or changing team, ends it.

States can be shared between Back in development and Newly added. For these shared states, a
recent transition into a QA-ready state takes precedence and routes the item to Back in development.
Otherwise, items created within the lookback window appear in Newly added. Ready for QA and
Recently completed state precedence, and explicit tag-based grouping, are unchanged.

### Triage view

Triage sits between Quality Assurance and Backlog in the navigation rail, under a category icon. It
is a read-only queue for unfinished work under the selected team's area path (including descendant
areas), separate from Backlog's bug ranking and sprint planning.

**Triage options** are saved per team and included in team exports:

- **Triage tags** defaults to `Triage`. Tags appear as removable pills; type a tag and select **Add**
  or press Enter, as with Quality Assurance's tag filters. Separate several tags with `;`, as Azure
  DevOps does. A tag typed but not yet added is included when you save. Any whole tag matches,
  case-insensitively. Tagged work items of any type, iteration, or unfinished state (including
  Approved) can qualify. Removing every tag turns tag matching off.
- **Also include new bugs** is off by default. When enabled, Bugs still in their type's initial
  state qualify: the first **Proposed**-category state, which Azure DevOps assigns to new work items
  (New in Scrum and Agile, Proposed in CMMI, or a custom name). Later Proposed states such as
  Approved have already been triaged and do not count. There is no creation-date cutoff.
- **Excluded iteration paths** applies only to the new-bug rule, so it is disabled and ignored while
  that rule is off. Saved paths are kept and apply again when the rule is turned back on. Select a
  team sprint or enter a full path, such as `Project\To Refine`. That path and its descendants are
  excluded, but a matching tag still includes an item there. No exclusions means all new bugs in the
  area qualify.
- **Flag age after (working days)** defaults to 2 (1–30). An item in triage this many working days
  shows its age in amber, unless it is waiting on others. Changing it only redraws the page; it does
  not reload the queue.
- **Waiting tags** defaults to `Needs Info`, edited like Triage tags. An item carrying one is waiting
  on someone else, such as QA or the reporter: the Inbox lists it under **Waiting on others**, and its
  age is never flagged. Waiting tags do not add items to the queue, so an item also needs a Triage tag
  or the new-bug rule to appear. With none, every item counts as still to triage. Like the age flag,
  they only redraw the page.
- **Readiness checks** lists the fields an item needs before it is ready to clear: **Required on
  bugs** (default Severity, Impact, Effort, and Repro steps) and **Required on other types** (default
  Effort and Acceptance criteria). Choose from Severity, Impact, Effort, Repro steps, Acceptance
  criteria, and Description. Leave both empty to hide the Readiness column. Like the age flag, the
  checks only redraw the table.
  While readiness checks are shown, PBIs also flag a missing **Parent (recommended)**, so they are
  less likely to get lost in Azure DevOps. A known parent ID counts even when its details are unavailable.
  All readiness checks are advisory: a missing parent never blocks a state change or clearing triage.
- **Similar items** chooses what each item's title is compared with besides the rest of the queue,
  which is always compared: **Open bugs** and **Bugs closed in the last** 180 days (1–365), both on by
  default. A source turned off is not loaded. The saved days are kept while closed bugs are off.

Both sources exclude **Completed** and **Removed** state categories, using each work item's own
type metadata. Resolved-category items remain eligible. With no tags and the new-bug rule off,
the page shows a **No Triage rules** card with an **Open Triage options** button rather than
querying all work items. While the queue loads, skeleton rows stand in for the table, as on
Backlog. An empty queue shows a **Triage is clear** card with a success icon, the time it was
checked, and the rules that found nothing.

Items appear once, oldest created first (ID breaks ties; missing dates sort last). Columns follow
Backlog's table in order and formatting. The Work item column shows an accessible type icon, the ID,
the title linking to Azure DevOps, and the tags as pills after it. **Why** follows it, with a chip for
each rule the item meets: a tag chip such as **Triage tag**, or **New bug**. A Triage tag the item
matched appears only there, so it does not repeat on every title; its other tags stay on the title.
While you can edit, each tag chip has a **×** that removes that tag at once, and a **+ Tag** button
after the title's tags (shown while the row is hovered or focused) opens the Tags editor to add or
remove any tag, as described under [Editing work items](#editing-work-items).
**Readiness** comes next: a green **Ready to clear** chip once every check for the item's type passes,
or the fields still missing, each with a dashed `?`. Repro steps, Acceptance criteria, and
Description count as filled when they hold text or an image, such as a pasted screenshot; empty
markup does not count. Only whether each field has content is kept, not the text. The Readiness and
Why tooltips both say what clears the item: removing each matched tag, and for a new bug, moving it
out of its first state or into one of the excluded iteration paths (named by their last segment).
An item that meets both rules leaves only once neither applies.
Then come colored Severity chips, Impact signal bars (the Priority field), Effort, Age, Sprint,
State, and Assigned to, followed by Created by and the immediate Parent's ID/title. Age counts
working days since the item entered triage (**Today**, then `1d`, `2d`, and so on, with weekends
skipped); after two weeks it switches to calendar time such as `3w`, as on Backlog. An item entered
triage when it was created, or later if it qualified later: when its matched tag was last added, or
when a new bug last moved back into its first state. A rule that began within an hour of creation
counts from creation. Its tooltip gives the date the item entered triage and the working-day count.
Parent and Assigned to are hidden while no item in the queue has one, since new items rarely do,
unless you can edit: then an item without a parent shows **+ Parent** in its place, to add one, and
an unassigned item can be assigned from its row. The choice is made from the
whole queue, so the columns stay put while the quick filter changes. Sprint places the iteration
against the team's sprints as Backlog does (This sprint, Next sprint, a sprint name, or Backlog).
Missing Severity, Impact, and Effort are flagged with a dashed `?`, as on Backlog, when they are one
of the item type's readiness checks, and otherwise shown as a dash; unassigned items show a muted
Unassigned. Triage has no Value score or raised-effort marker. Item and parent links open
Azure DevOps. An unavailable parent's known ID/link is retained with an explicit warning; a parent
added since the queue loaded shows its title, or only its ID until the queue refreshes when the title
was not known.
Quick filtering searches the displayed text, including tags, why items are listed, readiness
(**Ready to clear** or the missing field names), creator, type, sprint label, parent, and the
similar-item match (such as **Possible regression of 2160021**); `/` and Ctrl/Cmd+F focus it.

An edit that clears an item, such as removing its last matched tag or moving a new bug to Approved,
does not take it off the page at once. It stays where it is until Triage next refreshes, so you can
keep editing it. Its Why chips and readiness give way to a green-outlined **Cleared** chip, whose
tooltip names the rules it was listed for. In the table the chip sits under Readiness, or under Why
when there are no readiness checks. The row or card is recessed, with a green edge, and its age flag
is dropped. Cleared items are left out of the counts: while the quick filter has text, screen readers
hear, for example, `2 of 3 items · 1 cleared`.
Refresh, automatic refresh, or opening the page again drops them. **Undo**, or an edit that makes the
item qualify again, restores it.

#### Table and Inbox

The **View** toggle in the toolbar switches between **Table**, the default, and **Inbox**, which shows
the same items, after the quick filter, as a daily to-do list. A summary line counts the items in
triage, those new since your last visit, those ready to clear (when there are readiness checks), those
waiting on others, and, in amber, those in triage at least the age flag's working days without
waiting, then any cleared since the last refresh. The items follow in up to three groups, each longest
in triage first; a cleared item keeps its place and is not counted in its group:

- **New since your last visit**: items that entered triage after you last had the team's Triage page
  open on an earlier day. Reloading or refreshing later the same day keeps the same group, so it
  holds the day's new arrivals. On the first visit nothing counts as new, and the next group is
  titled **To triage**.
- **Still to triage**: everything else not waiting on others.
- **Waiting on others**: items carrying a waiting tag.

Each card shows the type icon, ID, linked title, and the item's other tags, then how it arrived:
**Filed** with when and by whom, or **Tagged “Triage”** or **Moved to New** with when, by whom, and
the created date. The Why chips follow, then the state and the parent link, each only when it
differs from a fresh item, except that the state always shows while you can edit, to change it in
place. Cards have the Table's **+ Tag** button and **×** on tag chips, and, while you can edit, an
item without a parent shows **+ Parent** where the parent link would be. A waiting item says
which tag it carries and since when; once someone other than whoever added the tag comments after it
was added, the card shows **replied** with the comment's start in a tooltip. An item past the age
flag says how many working days it has been in triage. Below, a checklist marks each readiness check
filled or missing (or shows **Ready to clear**, with a green edge on the card) beside what clears the
item. Severity, Impact, Effort, the sprint, and the assignee sit to the right, folding under the
title when the page is narrow. A Backlog sprint or a missing assignee leaves its place empty, or,
while you can edit, shows a muted **No sprint** or **Unassigned** that opens its editor.

To tell when each item entered triage and whether anyone replied, the page reads each item's update
history and, when it has comments, its newest comment. History loads for up to 100 items; beyond
that, ages count from creation, replies are not shown, and a warning says so. An item whose history
fails to load falls back the same way, with a warning. Your last visit is kept in this browser per
team (`standup:triage-visit:<team id>`), not in team exports, and is removed with the team.

#### Similar items

Each item's title is compared with the rest of the queue and, as Triage options allow, with the
team's open bugs and recently closed bugs, to catch possible duplicates and regressions. Titles are
compared word by word, ignoring common words such as "the" and "when" and reading forms such as
"crashes" and "crashed" as one word. Rarer words count for more, so a shared "watermark" means more
than a shared "viewer". A match needs at least two shared words and a close enough overall likeness.
Only the closest match shows; when two are equally close, another queued item comes first, then an
open bug, then a closed bug.

In the Table, a tinted line under the title names the match: **Also in triage: 2193540**, **Similar
open bug 2178403**, or, in amber, **Possible regression of 2160021**, with the matched title and its
details in a tooltip. Inbox cards show the same line in full: the matched title with the shared words
highlighted, then when a closed bug was closed, where an open bug is planned and who has it, or when
the other queued item was filed. **Compare** opens the two side by side, with the shared words
highlighted, each item's state, sprint, assignee, created (and closed) dates, Severity, Impact, and
Effort, and a link to each in Azure DevOps. **Not a duplicate** stops suggesting that pair and shows
the next closest match, if there is one. It is remembered in this browser per team
(`standup:triage-not-duplicates:<team id>`, up to 500 pairs), not in team exports, and is removed
with the team.

Open bugs are the list Backlog ranks, shared with its cache. Closed bugs are Bugs in a
**Completed**-category state (a removed bug cannot regress) whose state changed within the chosen
number of days, newest first, up to 1,000. They load only while the Triage page has items to compare;
the queue shows first, and matches appear once the bugs arrive. A source that fails to load is left
out with a warning.

#### Preview panel

Select a row or Inbox card, or the eye button that shows on it while hovered or focused (always, on
touch screens), to read the item in a panel beside the list without leaving the page. Clicks on the
same row or card again close the panel; selecting a different item updates it in place. Clicks on the
item's links and buttons, modified clicks, and selecting text to copy do not preview. While the panel is
open, keys move through the list as it is filtered and sorted: the **Down** and **Up** arrows preview the
next and previous item, **O** opens the previewed item in Azure DevOps, and **Esc** closes the panel,
returning focus to the item's eye button. If that eye button has keyboard focus, focus follows the
preview to the next item's eye button. Keys typed into a field or a dialog are left alone, and the arrows
scroll as usual while the panel is closed or has focus: click or tab into the panel's text to scroll it
with the keyboard.

The panel's header shows the item's type, ID, and title, then its Severity, Impact, Effort, sprint,
state, assignee, and tags as the Table shows them, and its parent (or, while you can edit, **+ Parent**).
Below that:

- **Why it's here**: how the item arrived, as the Inbox card says, and what clears it. For a cleared
  item, that it leaves on the next refresh.
- **Readiness**: the readiness checklist, when there are readiness checks and the item is not cleared.
- **Similar**: the closest match, with **Compare**, when there is one.
- The item's text from Azure DevOps. A Bug leads with **Repro steps**, then System info, Description,
  and Acceptance criteria; other types lead with Description. Empty fields are left out unless a
  readiness check needs them, when they are flagged (such as **Repro steps are empty**); an item with
  no text shows its main field as empty.
- **Attachments**, each with its size, opening in a new tab.
- **Comments**: the newest five, with a link to the rest in Azure DevOps.
- **Links**: linked work items with their titles and states (parent and child first, then
  duplicates and related items, up to 50 with a count of the rest), hyperlinks, and a count of
  development links (pull requests, commits, and builds). While you can edit, **×** on a linked
  item removes that link and **Add link** opens the link editor (see
  [Linking work items](#linking-work-items)).

Text and comments support HTML and Markdown, keeping their structure (headings, lists, tables, code, and links) but not their
colors, fonts, or sizes, so they read well in either theme, and nothing in them can run. Screenshots
pasted into the text load from the team organization's work item attachments, the only requests besides
the Azure DevOps APIs that carry the PAT; an image from anywhere else is shown as a link rather than
requested. Select a screenshot to open it full size.

Details load when an item is previewed, and the next one loads ahead so **Down** is instant; items
already previewed show at once until the page refreshes. If the details cannot load, the panel says why
and offers **Retry**; if only the comments or the linked items' titles fail, that section says so. An
item that leaves the queue on refresh stays in the panel as **No longer in triage**, and **Down** moves
on to the item that took its place.

Drag the panel's left edge to resize it, or focus the edge and use Left and Right arrow keys (32 pixels
at a time), Home (narrowest), and End (widest); double-click the edge to reset it. The panel is 320 to
1,200 pixels wide (440 by default), and the list keeps at least 360 pixels. The width is kept in this
browser (`standup:preview-panel-width`), not in team exports.

#### Open in ADO and refresh

**Open in ADO** opens the same rules as an unsaved Azure DevOps query in a new tab, for bulk edits the
page cannot make. The query is passed in the link's `wiql` parameter, so it needs no write access. It
is available once the queue has loaded.

Refresh and automatic refresh load the active team's queue using its own sync time, and reload the
bugs Similar items compares with and the previewed item's details. Changing team
or options never shows the prior query's results as current. Older team exports without Triage
options use the defaults. Unreadable saved Triage options produce an error and suspend loading;
the original data is retained until you explicitly save replacement options.

### Queries view

Queries sits between Triage and Backlog in the navigation rail. It runs existing flat-list queries from the selected
Azure DevOps project; it does not create queries, build WIQL, or constrain results to the selected team's area or
iteration. Add a query from **Add query…** at the end of the query picker, or **Add a query** when none is pinned, by
searching its name or pasting a query ID or Azure DevOps link. Search covers every folder
in the project and lists the first 50 matching queries; refine the search when there are more. Tree and
direct-link queries are not supported. The query definition stays in Azure DevOps, so edit its filters and columns
there, then refresh here to load the latest results.

The toolbar follows the Triage page's layout. The query picker beside the page title switches between the team's
pinned queries, followed by the quick filter. **Open in ADO** opens the selected query in Azure DevOps in a
new tab, to edit its definition or make bulk changes. View, Team, **Query options**, the sync status, and Refresh sit on
the right. Query options also holds **Unpin this query**.

Queries opens on **Inbox** by default. **New to this query today** lists items not present in the previous day's
reviewed results, regardless of Created Date; older results stay collapsed under **Show earlier in this query**.
The first visit establishes a baseline without marking existing results as new. Later additions on that same day
remain New until **Mark seen**, beside the New group's heading, resets the baseline. **Table** lists every result for a deeper review. In either
view, select a column header to sort; until then rows keep the query's order, and Inbox sorts within each group.

A **Signals** bar above the results works like the Backlog's Needs attention bar, with chips for New, Quiet, No
linked work, Waiting, and Touched this week. An item is Quiet once it has gone without a change for the threshold,
seven days by default, unless it has a Waiting tag. **Query options** lets you change the threshold and set the tags
that mean Waiting; the Waiting chip appears only when tags are set. Touched this week means the last seven days,
independent of the Quiet threshold. Each chip counts the items the quick filter leaves and fades when none match. No
linked work shows "…" until the results' links finish loading in the background; if they cannot be loaded, an alert
offers Retry. Saving an item reads its links again, so the count stays current. Pressing a chip dims the other items
without hiding or reordering them, says how many items it highlights, and in Inbox adds "· N match" to each group,
which counts the matches in a collapsed group too. A dimmed row comes back to full strength on hover or focus.
Pressing the chip again, or **Clear**, turns it off. A refresh keeps the pressed chip and column sort; switching
queries or teams, or leaving the page, resets them.

The table keeps the query's selected columns, except Tags: each item's tags already show beside its title in the
Work item column. Created Date shows as **Age** and Changed Date as **Last change**, each
the time since that date with the date in its tooltip; Last change turns amber when the item is Quiet. Signals sit as
small labels under the title: **Waiting** for an item with a Waiting tag, **New** in Table (Inbox already groups new
items), and **Quiet** with its days when the query has no visible Changed Date column. Hide or reorder columns in
Query options; the Work item column stays visible. Known ADO fields use the app's existing inline editors.

As on the Backlog, each row's **Reload**, **Edit** (⋯), and eye buttons follow the title in the Work item cell, shown
while the row is hovered or focused, and always on touch screens; the eye stays shown while its item is previewed.
Edit, right-click, Shift+F10, or the Menu key opens the item's menu, which edits fields, adds links, and reloads from
Azure DevOps through the same work-item flows as other pages. Select a row, or its eye button, to read the item in a
panel beside the results, like the Backlog's preview: clicks on the row's links and buttons, modified clicks, and
selecting text do not preview; the **Down** and **Up** arrows preview the next and previous item as listed (sorted,
and in Inbox the New group, then the earlier group while it is shown), **O** opens the item in Azure DevOps, and
**Esc** closes the panel. The panel's header shows the item's ID and title, then its state, assignee, age, and last
change, followed by its text, attachments, comments, and links from Azure DevOps. An item that leaves the query on
refresh stays in the panel as **No longer in this query** until **Down** moves on. The panel shares its width with the
Triage and Backlog previews, and switching queries or teams closes it.

Like the Backlog and Triage tables, the columns have fixed widths and their text wraps. The Work item column takes the
spare width, fields the app draws (Assigned To, State, Age, Last change, Priority, Severity, Effort) use the same widths
as the other tables, and any other column fits its longest value up to 240px, wrapping beyond that. Long column names
wrap between words. The table scrolls sideways only when the Work item column would be narrower than 360px.

Pinned queries are saved per team in this browser and included in team exports. Importing an export replaces the
team's pinned queries; exports made before pinning existed leave them unchanged. Switching the selected team switches
to that team's pinned queries. Each query's display options and daily result history are saved in this browser,
scoped to the Azure DevOps organization, project, and query, and are not in team exports. Query options >
**Mark everything as seen** sets the current result IDs as the next daily baseline.
While the query runs, on the first load and on each refresh (automatic ones included), placeholders for the Signals
bar and rows stand in for the results, as on Backlog and Triage, under a **Loading query...** status that names the query.
The Queries page supports the global auto-refresh setting while it is active.

### Backlog view

The Backlog page ranks the selected team's open bugs by development value. It queries only Bugs (no PBIs) under the team's area path, across all sprints, and leaves out bugs in a closed, done, or removed state: those in the Bug type's Completed or Removed state categories, or Closed, Done, Removed, and Completed by name if the type reports none. The header is similar to Quality Assurance's: it has a quick filter (no bug count is shown; while the filter has text, screen readers hear "12 of 43 bugs"), a **Plan a sprint** button, a **View** toggle for List or Map, the team selector (its menu ends with **Manage team**), a Backlog options button, a "Synced 5m ago" label once the backlog has loaded fresh from Azure DevOps, and a Refresh button that spins while the backlog loads.

The table has no sorting or column filtering, and bug rows highlight when hovered. Selecting a bug row previews it beside the list, as described under **Preview panel** at the end of this section. Its buttons are on the Value tier headers, each bug's eye button for that preview, Reload and Edit beside it, the Severity, Impact, Effort, sprint, state, and assignee values (each opens its editor, as described under [Editing work items](#editing-work-items)), and a checkbox per bug while planning a sprint, described below. The columns run from why a bug ranks where it does to who has it:

- **#**: the bug's rank among all of the team's open bugs. It stays the same while the quick filter hides other bugs, so "#14" means the same thing filtered or not.
- **Value**, with a sort icon in its header because the list is ordered by it. A short meter beside the number shows its size on a log scale, so each Severity or Impact level is an equal step. The meter's ends come from the formula (2.5 to 213.0), not the team's bugs, so a full bar means the same on every team. Hover the Value for its sum, such as "Value 96.8 = 4.8 × 8 ÷ 4 × 10", and where each term came from, including any input the Value assumed or raised. The tooltip's numbers are rounded to one decimal, or none for whole numbers.
- **Bug**: the ID in bold, then the title as a link that opens the bug in a new tab, then the bug's tags as outlined badges in alphabetical order.
- **Severity**: a chip such as "S1 · Critical" whose dot and color step up with the severity: red for 1, amber for 2, neutral for 3, and muted for 4. An empty Severity shows a dashed amber **Not set** chip, since the bug may rank too low; a severity the Value cannot read is shown as written in a neutral chip.
- **Impact**: the bug's Priority field, a stand-in for how many users hit the bug, as four signal bars (Impact 1 fills all four) beside the level. Hover it for what the level means and its score.
- **Effort**: as entered. An Effort below 4 is underlined with dots, and its tooltip says the Value counts it as 4.
- **Age**: how long ago the bug was created, such as "9d", "3w", "4mo", or "1y" (the same units as the Development board); hover it for the date.
- **Sprint**: where the bug's iteration sits among the team's sprints: **This sprint** (highlighted), **Next sprint**, a later sprint's name, a past sprint marked "· ended" with a warning icon (the bug was planned but not finished), or **Backlog** for any other iteration. Hover it for the sprint's dates or the full iteration path. Until the team's sprints load, it shows the last segment of the iteration path.
- **State**: New, where most bugs wait, is muted text; any other state is an outlined badge so work under way stands out. A state of three or more words is abbreviated as on the cards, such as AFT for Available for Testing, with the full state in its tooltip.
- **Assigned to**: the assignee's avatar and name, or "Unassigned" in muted text when nobody is.

When Impact or Effort is empty, the cell shows a dashed **?** whose tooltip says what the Value assumes in its place.

The ranked bugs are grouped into four Value tiers: **Top** (Value 80+), **Substantial** (30–80), **Moderate** (12–30), and **Minimal** (under 12), so the bugs worth discussing stand apart from the many small ones. These names describe Value, not the separate Severity categories. Each tier starts with a header row that stays pinned under the column header while its bugs scroll by. The header shows the tier's name, how many bugs it holds, its Value range, and the total Effort entered on them, such as "Σ 81 pts + 2 unestimated", where bugs without an Effort are counted rather than summed. A tier with no bugs is left out. Each bug row has a stripe in its tier's color beside the rank, and the Value meters in Minimal are neutral rather than the accent color. A bug sits in the tier its Value reaches as displayed, so one showing 80.0 is in Top; ranks still run down the page across tiers. The chevron on a tier header collapses or expands it, and a collapsed tier shows a **Show N** button that expands it too. Minimal starts collapsed by default, since it usually holds most of the backlog. Collapsed tiers stay collapsed through a refresh and reset when you leave the page. The quick filter does not open a collapsed tier, so its matches there are counted on the header behind **Show N**.

Table columns keep their widths when tiers expand or collapse, including when every tier is collapsed.
The Bug column takes the remaining space; narrow windows scroll horizontally. Long sprint and state labels end in an
ellipsis, with their full text available in tooltips.

Backlog options > Value tiers sets the lowest Value of Top, Substantial, and Moderate; anything below Moderate is Minimal. Each threshold must be above 0 and lower than the one above it. Conflicting fields are marked with a message, and invalid numbers prevent Save from applying any pending options. Valid changes regroup the list only after Save. **Start with the Minimal tier collapsed** (on by default) sets whether Minimal opens collapsed, and saving a changed choice collapses or expands Minimal. These Backlog options are saved per team in this browser and included in team exports; importing an export made before they existed uses the defaults. Stored option keys and Value thresholds are unchanged by the tier names.

Between the header and the table, a one-line summary ribbon describes the whole backlog, including bugs the quick filter hides. It shows:

- the number of open bugs;
- their total Effort, such as "Σ 348 pts + 4 unestimated";
- the Value mix, as a bar and a count per tier;
- the Severity mix, S1 to S4 plus any not set;
- what is planned, such as "6 this · 6 next · 6 ended";
- how many bugs were created since the current sprint started;
- the median age.

Each group has a tooltip with the details and takes keyboard focus so the tooltip opens from the keyboard too. The sprint groups appear only once the team's sprints have loaded. As the window narrows, the ribbon drops Severity first, then the new-this-sprint count, the median age, Planned, and finally the Value bar.

Below the ribbon, a **Needs attention** bar works like the one on the Development board, with chips for signals worth a look during sprint planning:

- **Severe, not planned**: Severity 1, or Severity 2 with Impact 1, and not in this sprint or the next.
- **In an ended sprint**.
- **Missing severity or impact**: this includes a level the Value cannot read, since the Value counts either one as 4.
- **No effort**.
- **Older than 1 year**: the bug is still New a year after it was created.

Each chip counts the bugs the quick filter leaves. Pressing a chip dims the other bugs without hiding or reordering them, says how many bugs it highlights, and adds "· N match" to each tier header, which counts the matches in a collapsed tier too. A dimmed row comes back to full strength on hover or focus. Pressing the chip again, or **Clear**, turns it off, and the chip is not saved, so it resets when you leave the page.

Backlog options > Needs attention sets the age for the last chip, from 1 to 120 months (12 by default). A valid number applies on Save and is exported with the other Backlog options.

**Plan a sprint** in the header picks the highest-Value bugs that fit an effort budget, for filling a sprint or spare capacity. Like **Start standup**, it is a primary button that steps aside while planning: it opens a strip under Needs attention, moves focus to the budget, and adds two columns to the table: a checkbox before the rank and **Running** after Effort. Going down the ranked list, the planner picks each bug that fits what is left of the budget and passes over one that doesn't, so a smaller bug further down can still fill the gap. It picks from the listed bugs: the quick filter's matches, narrowed to the pressed Needs attention chip when there is one; the other bugs' checkboxes are disabled. A bug without an Effort counts as 4 pts. Picked rows are tinted, Running shows each pick's effort added to the picks above it, and a dashed cut line under the last pick reads "Cut line · 9 of 10 pts · 3 bugs above". A bug passed over above the line says why in Running: This sprint, Next sprint, No effort, Too big, or Unchecked. Each tier header adds "· N picked".

The strip has:

- **Budget**, in points, with − and + buttons. It starts at the team's default and accepts a whole number from 1 to 999; until the number is valid the field says so and the plan keeps the last valid budget.
- **Skip planned** and **Skip unestimated**, which leave out bugs already in this sprint or the next, and bugs without an Effort. These are the same settings as in Backlog options.
- A summary: the number of picks, the points used against the budget with a meter, "over by N" in amber when hand picks exceed it, the picks' total Value, and how many picks have no Effort.
- **Copy list**, which copies the picks as one tab-separated line each (ID, title, Effort, and Value) for pasting into a spreadsheet or chat.
- **Reset**, which clears hand picks and goes back to the default budget.
- **Close**, which removes the strip and the two columns and brings back the header button with focus on it. Opening the plan again brings back its picks and budget.

Checking or unchecking a bug overrides the planner, and the checkbox is ringed to show it was set by hand. A hand pick counts first, even when it is planned or pushes the plan over budget; unchecking it, or checking a bug unchecked by hand, hands it back to the planner. The plan never changes Azure DevOps. Plan a sprint, the budget, and hand picks are not saved: they survive a refresh and Close but reset when you switch teams, and leaving the page closes the plan.

Backlog options > Plan a sprint sets the **Default budget** (10 pts by default, 1–999) and whether to **Skip bugs already in this sprint or the next** and **Skip bugs without an Effort** (both on by default). They are saved and exported with the other Backlog options.

The header's **View** toggle swaps the ranked list for a **Value map**, a bubble chart of the same bugs. Effort runs to the right and Severity score × Impact score runs up, both on log scales, so bugs of equal Value lie on a diagonal:

- Bugs with the same effort, severity, and impact share a bubble, which shows how many bugs it holds.
- A bubble whose Value assumed a missing or unreadable input has a dashed amber outline. It sits just left of the bubble for the same values entered, since its place is a guess.
- Bubbles take their Value tier's color, over diagonal bands for the tiers, with a dashed line labeled at each tier threshold.
- The effort labels are the team's own efforts, not a fixed scale. The first reads "≤4", since the Value counts any effort below 4, or none, as 4.
- The corners are labeled Quick wins, Big bets, Fill-ins, and Reconsider.

Hover or focus a bubble for a short summary: its bug count and Value, its Effort, its Severity and Impact scores, whether its Value used an assumed default, and a reminder to select it. Select it to list its bugs in the side panel, with links to Azure DevOps. Select it again, press Escape, or choose **Back to the reading guide** to go back. With no bubble selected, the panel explains how to read the map, gives a key, and lists the top 10 bugs by Value. The map is one tab stop: arrow keys, Home, and End move between bubbles in Value order, and Enter or Space selects one.

The map keeps the rest of the page in step:

- Every open bug stays on the map. Bubbles outside the quick filter or the pressed Needs attention chip fade instead of disappearing, and the panel lists only what is left ("Top N by Value · filtered").
- The summary ribbon, Needs attention, and the Plan a sprint strip stay above the map. While planning, a bubble holding a pick is ringed and the panel marks its picks; picking by hand is done in the list.
- Below about 900 px wide, the panel moves under the plot.
- The selected bubble survives a refresh and is cleared when you switch teams.
- Backlog opens on List, or on the view used last when Settings > Display > "Remember last page and view" is on.

Backlog options > Display has **Compact rows**, the same setting as Compact cards on Development and Quality Assurance, so turning it on in one place turns it on in all three. Compact rows keep each bug to one line: a long title ends in an ellipsis with the full title in its tooltip, only the first tag shows, followed by "+N" whose tooltip lists the rest, and Assigned to shows only the avatar, with the name in its tooltip.

The quick filter keeps the bugs whose visible text contains what you type, checking each column as the table displays it: the ID, the rounded Value, the title, each of the bug's tags (including those behind "+N" in compact rows), Severity as its chip reads ("S1 · Critical"), Impact, Effort, Sprint, State (both the abbreviation and the full state), and Assigned to (including "Unassigned"). Because it matches what is shown, it does not search the iteration path behind a Sprint label, the unrounded Value, the Severity picklist text ("1 - Critical"), the created date, or the marks that stand in for missing values. Rank and Age are left out because they shift as bugs are added and grow older, so a filter on them would stop matching. Matching ignores case and surrounding spaces. The remaining bugs keep their ranked order, and a message appears when none match. The filter text is kept when you refresh, switch teams, or visit another page, but not across a browser reload. / or Ctrl/Cmd + F focuses it.

Value is `((SeverityScore * ImpactScore) / AdjustedEffort) * 10`, shown to one decimal place:

| Field value | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| SeverityScore (from Severity) | 10.648 | 4.84 | 2.2 | 1 |
| ImpactScore (from Priority) | 8 | 4 | 2 | 1 |

A missing Severity or Priority counts as 4. AdjustedEffort is the Effort field with a minimum of 4, which also applies when Effort is missing. Bugs are ranked by Value (descending), then SeverityScore (descending), then Created Date (ascending). Ranking uses the exact Value, not the rounded one that is displayed, so two bugs that both show 13.3 can still rank apart by their small difference; SeverityScore and Created Date only break ties between bugs whose exact Values are equal. Results are cached per team until you refresh.

#### Preview panel

On the List, select a bug row, or the eye button at the end of its Bug cell (shown while the row is hovered or
focused, and always on touch screens), to read the bug in a panel beside the list. It works like the Triage
preview: clicks on the row's links and checkboxes, modified clicks, and selecting text do not preview; while the
panel is open, the **Down** and **Up** arrows preview the next and previous bug as listed (in rank order, skipping
collapsed tiers), **O** opens the bug in Azure DevOps, and **Esc** closes the panel.

The panel's header shows the bug's ID and title, then its sprint, state, assignee, and age. Its first section,
**Value**, says why the bug ranks where it does:

- its Value, its rank among all of the team's open bugs ("Rank 14 of 43", the same while the quick filter hides
  others), and its tier with the tier's range;
- Severity, Impact (with what the level means), and Effort as the table shows them, each with the score it
  contributes;
- the Value's sum, such as "Value 96.8 = 4.8 × 8 ÷ 4 × 10";
- when the Value assumed a default for a missing or unreadable input, which ones (their scores in amber) and that
  the rank may change once they are set.

Below that are the bug's Repro steps and other text, attachments, comments, and links from Azure DevOps, loaded and
shown as on Triage, where links can be added and removed the same way. Refresh reloads the previewed bug's details, and a bug that leaves the backlog on refresh stays in
the panel as **No longer in the backlog** until **Down** moves on. The panel shares its width with the Triage preview.
The Map has a side panel of its own, so switching to the Map closes the preview, as does switching teams.

### Sprint planning view

Sprint planning recommends how much work to commit to at sprint kickoff, learning from the team's last
five finished sprints with dates (or all available if fewer). Use **View** to switch between **Plan**
and **History**, which shows the sprints the forecast learns from.

Each past sprint's work items under the team's area path, limited to the Development board's work item
types, are placed from their revision history:

- **Planned** items were in the sprint at local midnight on its first day; **Added** items joined later.
- **Completed** items became Done during the sprint and count toward velocity. This includes work
  finished early in the next sprint and moved back at close-out, which also counts as **Added**.
- **Carried over** items were still open at the end, or moved to the next sprint on the sprint's last day.
  One that QA finished after the Friday close-out and before the next sprint started is marked as
  finished between sprints.
- **Moved out** items left earlier, or for anywhere other than the next sprint, or were removed.
- **Finished between sprints** items were carried in already Done because they missed the previous
  sprint's close-out; they count for the previous sprint, not this one. **Already done** items were
  finished before that.

An item is credited to the last developer who held it before it was handed to QA (testers are the ones
chosen in QA options or, without any, the people whose recent history shows more QA work than hand-offs
to QA), so work still counts for its developer after the hand-off. Velocity is completed effort (Effort,
then Story Points, then Size). An item added and removed between two midnights is not found.

**Plan** defaults to the next sprint, or to the current one during its first two weekdays, and the menu
picks among the current and next two sprints.

- **Expected delivery** is each developer's effort finished per day worked in the baseline (completed
  items plus carried-over items finished between sprints, over weekdays less team and personal days
  off), times the days they work in the planned sprint. A developer's history starts at the first
  baseline sprint with work credited to them.
- **Recommended commitment** is expected delivery times the median share of each baseline sprint's
  estimated kickoff plan that was done by the next sprint's first day, counting each item at its kickoff
  estimate; the rest is **Flexible room** for work that comes up. **Why this recommendation?** shows each
  sprint's share and the arithmetic.
- **Scheduled** is the effort of the planned sprint's open work. If it exceeds the recommended
  commitment, the legend splits the scheduled total into **Within commitment** and **Above commitment**.
  The triangles mark **Recommended commitment** above the bar and **Expected delivery** below it.
  Select **Expected delivery** to see the calculation. The solid line marks the commitment; a dashed
  line marks expected delivery when the plan exceeds it and the two marks are distinct.
  **Refresh scheduled work** rereads scheduled work and the current-sprint projection together and
  shows the change in scheduled effort since the last check. The toolbar refresh also rereads days off.
  **Scheduled work** follows Quick assign's order: PBIs by highest effort first, then bugs tagged
  `attention needed`, then other bugs. Both bug groups use Backlog value, highest first, without
  showing the scores. Other work item types come last.
  Open **Scheduled** or **Unassigned and others** and select an assignee, effort estimate or sprint to
  edit it in Azure DevOps. Changes save immediately, update the plan and can be undone.
  If either the team or personal days off can't be verified, a warning lists the affected sprints.
  The estimate assumes full weekday attendance for those sprints until the calendar can be read.
- **Projected carry-over** applies only when planning the sprint immediately after the current one.
  The striped portion of the bar reserves room for current work likely to roll over. **Room for new
  work** is the recommended commitment minus scheduled effort minus this reserve. The commitment and
  flexible room don't change. Once an item moves, it is no longer projected; open items in the target
  count as scheduled. The projection never changes anything in Azure DevOps.
  - The starting estimate is the current sprint's projected unfinished effort, capped at what's still
    open. It uses the Development forecast's pace, team days off, individual absences and tag rules,
    without member or text filters. It's applied as soon as one working day has elapsed, marked
    **Tentative** before halfway. If the forecast is unavailable, the page says so and leaves it out.
  - Select **Projected carry-over** to compare pace, adjusted and actual points in past sprints. At
    the same fraction of weekdays elapsed, we replay work in scope then, at its estimates then.
    Actual carry-over counts only that open work still open in the next sprint at kickoff. Work
    already moved at the checkpoint and weekend QA finishes don't count.
  - The adjustment learns how much the projected share of open effort missed by for not started,
    development, review and testing work, weighted by effort. It adds that difference to today's
    share for each stage, bounded between 0% and 100%. Each historical check uses only older sprints.
    We apply the adjustment only when it reduces mean absolute error across at least two checks;
    otherwise the reserve follows current pace. These are estimates of **points carried in**, not
    remaining development hours or predictions about which items will move.
- **Team workload** gives each developer a bar of their assigned work against their own share of the
  commitment, labelled Room to plan, Near, At, or Above recommended share. Stripes include their
  estimated share of carry-over based on open effort, following the last developer before QA hand-off.
  Work without an included developer still counts in the team reserve. Points and individual
  throughput aren't shown, since shares come from each person's own history and aren't comparable. Click
  a bar for their scheduled items. **Adjust availability** opens the sprint calendar; saved days off
  update the forecast.
- **Choose developers** (also available from the settings gear) saves the selection on this device
  for this team and sprint only. Excluded developers contribute no capacity and receive no backlog
  suggestions. Their scheduled work still counts and is flagged for reassignment in **Unassigned and
  others**. Check their names again to restore them. This doesn't change team membership, days off or
  historical credit.
- **Fill from backlog** (when the Development board includes bugs) suggests estimated, value-ranked
  bugs from the backlog or ended sprints that fit the gap after projected carry-over. Balance the
  workload, choose one developer,
  or **Keep current assignments** to check only the team gap and skip bugs assigned to excluded
  developers. Untick any to skip. Confirming **Add N bugs** moves each selected bug into the sprint in
  Azure DevOps with the assignment shown. A bug is skipped if its sprint, assignee, state, or effort
  changed since the list was read. The confirmation toast offers **Undo** for the bugs that were
  moved, restoring their previous sprint and any assignment changed by the move.
- An insight card flags a latest sprint where additions and carry-over both ran above the baseline
  medians (work may need splitting or handing off sooner), or where an unusual share of delivered effort
  came from additions (the kickoff plan may have been light). Select a labelled pair of bars to open
  that sprint in History.

**History** lists the baseline sprints with their completed effort (planned and added), velocity, share
of the kickoff plan done, and items added, moved out, and carried over, beside the team's medians. Pick a
sprint, or click a count, to see its items. The detail shows the kickoff plan completed, how scope
changed, a planning question, and the items finished around the Friday close-out. An outcome chip, or a
count, highlights those items without hiding or reordering the rest, and scrolls the list to the first
one. Expand **Explore scope changes by day** and choose a bar to narrow the list to that day's additions
or removals. Last-day carry-over is separate from removals. The developer menu and the quick filter
narrow the list further; the quick filter matches row text (type and
ID, title, Planned or Added, outcome and detail, state, credited developer or "Unassigned", and effort),
ignoring case.
/ or Ctrl/Cmd + F focuses it. Finished sprints are cached until the toolbar refresh rereads the selected
one.

### Tests view

The Tests page charts e2e pass percentages across a configurable lookback window (60 days by default) for each configured Azure DevOps build/YAML pipeline or classic release pipeline. Use Test options to set the number of days, enter the organization and project, type to search pipelines and stages, choose a test-publishing stage (or the whole build pipeline), and add it to the chart. The lookback window is saved in browser local storage and applies to all configured pipelines. Build history is filtered by finish time; release history is queried by creation time, then charted by the selected stage's completion time when available. Each point is passed tests divided by the tests that ran: `NotExecuted` (how skipped tests are usually published), `Skipped`, `NotApplicable`, `NotImpacted`, `None`, `Unspecified`, `InProgress`, and `Paused` results are left out of every test count, so a pipeline that skips most of a shared suite is measured by the tests it actually ran. Tests must be published to Azure DevOps for the chart to find them; stages without executed test results are shown as missing data, not 0% passed. If test results cannot be loaded, the page or options dialog reminds you to ensure your PAT has Test Management (Read) access. The refresh button reloads the latest results, and "Synced 3m ago" beside it shows when they last loaded. Tests has no filter or team controls; pipeline selections are saved in browser local storage.

After the first visit, Tests keeps its loaded results and page state when navigating away, including when switching teams on another page. Team sprint labels can update without reloading pipeline results. Use Refresh to fetch fresh results; changing pipeline sources, the lookback window, or the PAT also reloads them. If global auto-refresh is enabled, Tests reloads only while it is the current page and its results are old enough, including when returning to stale results.

The toolbar's View toggle switches between Rows (the default) and Calendar. Rows uses a logarithmic scale of failures (with a 1% offset for 100% pass rates), labeled in pass percentages so differences near 100% stay visible; "How to read this chart" (or "How to read this calendar") beside the intro line explains the view. A saved preference for the retired Overlay view falls back to Rows.

**Rows** gives each pipeline its own short row on a shared time axis: a neutral line of every run, the pipeline's usual range as a shaded band, and its latest pass rate labelled at the right edge. Only exceptions get color: amber for a run below usual, red for a sharp drop, and a hollow amber point when fewer tests ran than usual. A pipeline with no recent runs hatches the days since its last run. Under each row, a tests-ran lane has one bar per day for that day's smallest run (so a full rerun can't hide a short run), a dashed line at the usual count labelled "~840" at the right edge, and an amber bar when the run had fewer tests than usual; a pass rate can look fine while half the suite never ran. Each row's label shows the short name, stage, latest pass rate, and its date (or "N working days ago" / "121 of ~220 tests" when that is the story); its left edge takes the status color. Sprint names from the team selected on the other pages run along the top, with a line where each sprint starts, and the current sprint reads "Sprint 42 · Day 9 of 10" (working days); projects share sprint dates, so one team's sprints label every pipeline. Hovering any row shows a crosshair on every row for that day, with the day in the header and each pipeline's lowest run that day ("99.2% · lowest of 2"), "no run", or "not run yet" for today, plus the tests that day's smallest run ran ("842 tests", amber when fewer) in its lane. Click a row to open that day's lowest run in run details. A small triangle above a row marks each run with a change (see Changes below), in the change's color; hover it for its title and click it to open the change.

**Calendar** turns each pipeline's row into one cell per day, colored by that day's worst run, so a streak of bad days, a run of short suites, or a week without results stands out at a glance. A usual day is neutral, a day below usual is amber, a sharp drop is red, and a day when fewer tests ran is hatched amber; a sharp drop outranks fewer tests, which outranks below usual. Weekends are narrower and stay empty unless the pipeline has run on a weekend. A day without a run has a dashed outline, and today has an accent-colored dashed outline until the pipeline reports (a pipeline with no recent runs shows today as missed); the first day of the window gets no outline, since the window opens partway through it. Sprint names and lines run along the top as in Rows, with Mondays dated beneath them. Hover a cell for the day's worst run ("Below usual · worst of 2 runs"), its counts, and any changes on it; click it to open that run in run details, where the cell is outlined. A key below the calendar names each cell.

A health strip above the chart shows one tile per pipeline with runs (up to four per row). Each tile shows the pipeline's short name (the parenthetical in its name, such as "PWW", unless a short name is set in Test options) and stage, its latest pass rate, the change against its median, a 21-day sparkline, and a status chip whose tooltip explains the status:

- **Usual** — the latest run is within or above the pipeline's usual range (the middle 80% of its runs in the lookback window, ignoring sharp drops).
- **Below usual** — the latest run is below that range by more than a small noise margin.
- **Sharp drop** — the latest run failed about 4× the pipeline's median failure rate or worse.
- **Fewer tests** — the latest run executed fewer than 80% of the pipeline's usual test count.
- **No recent runs** — no results for 2 or more working days; the sparkline hatches the idle days.

The toolbar summarizes the statuses ("4 pipelines"; hover or focus it for counts). Click a tile (or a row's label in Rows or Calendar) to focus its pipeline: the other rows fade. Click it again or press Esc to clear focus. Health uses all runs that pass the pass rate filter. Pass rate results always display one decimal place, such as 98.0%.

A **Changes** panel beside the chart (below it when the page is narrower than 900px) lists what changed across the pipelines, newest first, so standup can start from "what's new" instead of scanning every line. Each change is compared with its pipeline's usual range:

- **Sharp drop to 81.9%** — once per sharp-drop episode, on its first run.
- **Recovered after 4 days** — the first run after a sharp-drop episode, with the episode's lowest run.
- **First failures in 8 days** — failures after 5 or more clean runs in a row (not called out when the run is a sharp drop).
- **Fewer tests ran** — once per streak of runs with fewer tests than usual ("121 of ~220 tests · 3 runs in a row").
- **Below usual: 95.4%** — the latest run only.
- **No recent runs** — on the working day the pipeline was flagged.

Changes are grouped into **This sprint** (the current sprint of the selected team, or the last 2 weeks without one) and **Earlier**. Focusing a pipeline lists only its changes, with **Show all** to clear the focus. Select a change (or click a run on the chart) to open **run details** at the top of the panel: the pipeline, stage, date, and build or release number; the change; passed, failed, and ran counts; the pass rate against the previous run and the usual range; and **Open in Azure DevOps**. Select it again, close it, or press Esc to close run details; a second Esc clears the focus.

When a run has failures, run details lists its failing tests (up to 8, then "+N more"). They load only when the run is opened, never when the page loads, and stay cached until you leave the page. A test is marked **New** when it didn't fail in the pipeline's previous run and **Again** when it did; labels are left off for the first run in the lookback window, or when the previous run's list couldn't be read in full. Failing tests are read from Azure DevOps (up to 200 per run) with the same Test Management (Read) access as the chart. A build run lists its Failed and Aborted results, the only outcomes Azure DevOps can list a pipeline's results by. A release run needs the stage instance it ran in; its failing tests are read from that stage's test runs that have failures.

Test options uses two tabs: Options contains the lookback window, and Pipelines contains
the configured pipeline list and controls for adding or removing pipelines.
Options also includes an optional pass rate filter (unchecked by default). Enable it and enter
a percentage from 0 to 100 inclusive to hide chart points at or below that pass rate. For
example, 0 excludes 0% results and 20 excludes results at 20% or lower; 100 hides all results.
Decimal thresholds are supported. The setting is saved in browser local storage and applies
to all configured pipelines without refetching results. Disabling it restores the hidden points.
Rows and Calendar use every run and read each day's lowest or worst result; there is no configurable daily aggregation.
Under "Pipeline health", Options sets when a pipeline is flagged: "Flag no recent runs after
(working days)" (2 by default) and "Flag fewer tests below (% of usual)" (80 by default). Both
are saved in browser local storage with the other pending options on Save. Pipeline additions,
removals, and short-name edits also stay pending until Save. In Pipelines, each configured
pipeline has an optional "Short name" (up to 24 characters) that replaces the default short name
on its health tile and in chart tooltips; leave it blank to use the default.

Run the Tests data regression tests with `node --experimental-strip-types --test tests/*.test.ts`.

### Pipelines view

**Pipelines** (`#pipelines`), directly below **Tests** (`#tests`), tracks build and deployment outcomes across projects. Open **Pipeline options**, enter the organization and project, then select a build/YAML definition or a classic release definition and deployment stage. Choose **Add run watch**, then **Save**. Each watch can have a custom name; the arrows set its position. New watches go at the end. Run watches and test stages remain independent, including those saved before the pages were separated.

**Runs** (the default) shows the last ten completed, non-canceled results from oldest to latest, regardless of age. An empty square means passed, a dot means passed with warnings, and a cross means failed. Only a current failure tints the row; it never changes the order. The last column shows when the run finished and, when relevant, a failure streak or recovery. No completed result and a failed lookup are distinct from a pass.

**Calendar** groups all completed, non-canceled runs by local finish date. Each classic release deployment attempt counts separately. Choose a month to inspect; the header shows the exact date range. **Pipeline options → Calendar history (days)** sets that window (60 days including today by default), independently of Tests and Runs.

For classic releases, both views track **deployment to the watched stage**, not approval to promote it. An attempt waiting for **post-deployment** approval counts as passed (with warnings when reported). If that approval expires or is rejected, the deployment stays green and is labeled **Post-deployment approval rejected**. Its date is the first approval request for that attempt, not the later decision. If Azure DevOps omits the request time, the app uses the deployment start, then the last-modified time. Pre-deployment approvals and mid-deployment waits do not count as passes. Failed deployment steps and failed automated gates still count as failures.

Gray placeholders fill each pipeline's day cells on first load and when you select **Refresh**. Each row shows its results as soon as they arrive. Automatic refreshes leave existing tiles visible.

The number in a tile is the day's total. Green or red indicates the **last** outcome. A solid opposite-color corner means both passes and failures occurred. An outlined green corner means at least one pass had warnings and none failed. A dash means no runs, not a pass; unavailable history has a separate message and Retry.

Open a tile to see every run newest first, its Azure DevOps link, and whether failures were consecutive, recovered, or patchy. For failures, the dialog reads reported steps and errors on demand. **Check earlier failures** includes older attempts of the same watch inside the window. A repeated error requires the same step and substantive message in distinct attempts; missing details, bare exit codes, and failed lookups do not establish a match. Matching attempts link to the runs and their calendar days. Neither view downloads full logs.

The quick filter keeps matching pipelines in their saved order. It searches custom and original pipeline names, organization/project, build or release stage, and latest status, ignoring case and surrounding spaces. In Calendar the latest status is from the history window, and a matching watch keeps all of its days and runs. Filtering does not change saved watches or reload results. The filter remains when navigating away or refreshing, but resets on browser reload; `/` or Ctrl/Cmd+F focuses it.

Select the pipeline name for the definition's run history in Azure DevOps, or a square for that particular run. Use **Failure details** beside the latest status to inspect any failed run in the strip without leaving the app. It reads the build timeline or the selected classic deployment attempt's phase/task issues on demand. When Azure DevOps provides no error message, the dialog says so and offers the run link; it does not download full logs. Build watches need **Build (Read)**, and classic release watches need **Release (Read)**. Neither requires Test Management access.

### Editing work items

Work items can be edited and reloaded where they are listed: Development (Developers and Sprint),
Quality Assurance (Testers and Flow), Triage (Table and Inbox), Backlog (List), Queries (Table and
Inbox), the Triage, Backlog, and Queries preview panels, and the details dialog that Development and
Quality Assurance cards open. The fields are State, Assigned To, Iteration (the sprint), Effort
(`Microsoft.VSTS.Scheduling.Effort`), Severity, Impact (the Priority field), Tags, and Title.
Severity is offered for Bugs and items that already have one, and Effort for everything except Tasks
without one. Pull request cards have no fields to edit, but can be reloaded and have a menu.

- **Cards**: hovering or focusing a card shows **Reload** and **Edit** (⋯) buttons on its top edge,
  or its bottom edge when the column header covers the top (always shown, on touch screens). Work item
  cards on Development and Quality Assurance add a **View** (eye) button, described next. **Edit**, a
  right-click, Shift+F10, or the Menu key opens the item's menu, which lists each field with its value,
  then **Add link…**, **Reload from Azure DevOps**, **Copy link**, and **Open in Azure DevOps**. **Copy link** copies
  the item as Azure DevOps does, such as "Bug 123: Title": rich-text editors paste it with "Bug 123"
  linked to the item, and plain-text editors paste the same text without the link. It works without
  edit access. A card that shows pull requests also lists **Copy link to PR 456** for each, which
  copies "Pull request 456: Title" the same way, linked to the pull request.
- **Details dialog**: **View** on a work item card on Development (Developers and Sprint) or Quality
  Assurance (Testers and Flow) opens the item in a dialog, the same one a Quick assign row's **Preview**
  opens. It shows the item's type, ID, title, and fields over its description or repro steps and other
  populated text fields, attachments, recent comments, and links. As in the preview panels, each field's
  value is a button that opens its editor, and **Reload** and **More** (⋯) work as on a card. A change
  shows at once in the dialog and on the board behind it, and the dialog stays open when the change moves
  the card to another column or lane. The single-letter field keys do not work inside the dialog: click a
  field, or Tab to it and press Enter. **Escape** closes an open editor first, then the dialog, and focus
  returns to **View**, or to the item's **More** button when its card moved. The dialog follows edits and
  reloads of the item, but not a full refresh of the board, so use its **Reload** to pick up changes made
  in Azure DevOps. Changing team closes it. Pull request cards, the dashed cards in **Removed from
  sprint**, and the cards on a past day of a sprint replay have no **View**.
- **Pull request cards** (on Developers, for pull requests linked to no work item): the same
  **Reload** and **More** (⋯) buttons, right-click, Shift+F10, and **R** work, and the menu has
  **Reload from Azure DevOps**, **Copy link** ("Pull request 456: Title"), and **Open in Azure DevOps**.
- **Tables, Inbox cards, and preview panels**: each field's value is a button that opens its editor,
  and rows and Inbox cards have the same **Reload** and **Edit** buttons and menu. On Triage, **+ Tag**
  after an item's tags opens the Tags editor, **×** on a Why tag chip removes that tag, and **+ Parent**
  on an item without a parent opens the link editor set to Parent.
- **Keys**: while a card, row, or preview panel has focus, **S** edits State, **A** Assigned To, **I**
  Iteration, **E** Effort, **V** Severity, **P** Impact, **T** Tags, **F2** the title, **L** adds a
  link, and **R** reloads the item. The same keys work inside the menu.

Editors are small popovers: states grouped by category, team members (and Unassigned) with a
search, sprints grouped as current, upcoming, and recent with the team's backlog, the team's effort
suggestions with a box for any other value, the severity levels, the impact levels with what each
means, and tags with suggestions from tags already loaded. A change shows on the item at once, in
every view that lists it, while it saves. A toast confirms the save with **Undo**, or says why it
failed and puts the item back; errors stay until dismissed. Toasts are StrataKit status alerts
(success, warning, error, or info) that follow the light or dark theme.

The sprint picker keeps each sprint's name and adds **Current sprint**, **Next sprint**, and
**Previous sprint** beside the matching choices. Next uses the earliest upcoming sprint by start
date, and Previous is the most recent past sprint, so you can plan work without knowing the sprint number.

Each save reads the item fresh and writes only the fields that change, guarded by the revision it read.
If someone else changed one of those fields since the view loaded it, nothing is saved and the item
shows their value. Tag edits apply as additions and removals, so tags added meanwhile are kept. A
failed write is never retried; when its response is lost, the item is re-read to learn whether it was
saved, and other failures reload the item. Without the Work Items (Read & write) scope, editing turns
off until the PAT changes or the page reloads, and the menu says why; reloading still works.

**Reload** reads one item from Azure DevOps and updates it in every view without refreshing the page,
for changes made elsewhere. The toast says which fields changed, or that the item is up to date. On a
card that shows pull requests (Development and QA), Reload also reads the work item's linked pull
requests, so one opened, completed, or abandoned since shows or leaves, and their reviews and checks
update; when they can't be read, the fields still update and a warning says the pull requests show as
they were. Reloading a pull request card reads its pull request: title, reviews, and checks update, a
completed one moves to Done, and one abandoned or back to draft leaves the board. A pull request newly
linked to a work item leaves the standalone cards once that work item is reloaded; one unlinked from
its work item shows as its own card again after the next refresh. An
edited or reloaded item updates where it is listed. Reload also refreshes Triage's text readiness checks
(Repro steps, Acceptance criteria, and Description), including fields filled or cleared elsewhere.
The Triage queue also checks it against its
rules again: an item that no longer qualifies, such as one whose Triage tag was removed or a new bug
moved to Approved or into an excluded sprint, stays in place marked **Cleared** until Triage next
refreshes, and **Undo** restores it (see [Triage view](#triage-view)).
Otherwise items do not join or leave a list until the page refreshes, so an item that newly
qualifies for triage joins on the next refresh.

#### Linking work items

**Add link…** in an item's menu, **L**, Triage's **+ Parent**, or **Add link** in a preview panel's
Links section opens the link editor, which adds a link from the item to another work item:

- **Link type**: Parent, Child, Related, Duplicate Of, Duplicate, Predecessor, and Successor first,
  then the organization's other link types that can be edited, such as Tested By. It starts on
  Parent, or on Related once the item has a parent; **+ Parent** starts on Parent.
- **Work item**: type an ID (`#123` or `123`), paste its Azure DevOps link (an item in another
  organization can't be linked), or type words from its title to search the project (the 20 most
  recently changed items with every word). Before anything is typed, it suggests the items you linked
  to most recently in this browser and, for a parent, the parents other items in the Triage queue
  have, most used first, and the open items one backlog level up (such as Features for a Product
  Backlog Item or Bug) under the team's area path.
- **Comment** (optional): saved on the link, as Azure DevOps shows it in the item's Links tab.

The editor lists the item's current links, each with **×** to remove it. An item has only one parent
and is a duplicate of only one item, so linking another replaces it, and the editor says which link it
replaces (the button reads **Change parent** or **Replace link**). It refuses a link the item already
has, a parent that is the item's own child, and a child that already has another parent (change that
from the child).

The save reads the item fresh and adds and removes the links in one write, guarded by its revision, the
same as field edits; a link the item already has is skipped rather than added twice. Once saved, the
item shows its new parent in every view that lists it, Triage included, and a child gained or lost
shows its new parent too. A toast confirms the change, such as "#123: Parent → #456 Checkout.", with
**Undo**, which puts back the links it removed, with their comments. Marking an item **Duplicate Of**
another also offers **Move to** its type's Removed state (or, without one, its first Completed state)
to close it, unless it is closed already. In a preview panel, **×** on a linked item removes that link
with the same toast and **Undo**. Links need the same Work Items (Read & write) scope as field edits.
The items you link to are remembered in this browser per project
(`standup:recent-link-targets:<org>/<project>`), not in team exports.

#### Drag and drop on Development

On both Development views, drag a card (press anywhere but its buttons and move at least 5 pixels) to
another cell. The card's summary follows the pointer and says what the drop changes, or why the cell
cannot take it; a card released there stays put, and a warning toast says why. **Esc** cancels, and
the board scrolls when the pointer nears its edge.

- Another column changes the State. When the column shows more than one of the card's states (such as
  New and Approved in New), the cell splits into a band per state; release over the one you want. A
  column fed by a tag rule, such as Blocked, also offers adding the tag while keeping the state, and a
  move out of it removes tags whose rules would hold the card there. Removed states are left to the
  menu.
- Another developer's row (Developers) changes Assigned To; the Unassigned row unassigns it. Tester
  rows and Assignee unavailable take no cards.
- Another sprint's row (Sprint) changes the Iteration, and **Added during sprint** brings a card into
  the current sprint. **Committed at start**, **Removed from sprint**, and **No sprint** take no cards;
  move a card to the backlog from its menu.
- Mouse and pen only. QA boards, replayed days, and pull request cards do not drag.

#### Effort suggestions

The Effort editor offers one-click values, 4, 8, 16, 24, and 40 by default. Each team can set its own
(up to 10) under **Development options > Editing**; they apply on every page and are included in team
exports.

### Team configuration

Each team profile includes the Azure DevOps organization, project, area path, iteration path, team name, and repository. Teams can be managed in the UI and exported/imported as JSON for sharing between teammates.

## Tech stack

- React 19
- TypeScript
- Vite 8
- Material UI + Emotion
- StrataKit UI components and icons

## Repository structure

```text
src/
  App.tsx                  # top-level app shell and persistence
  ado/                     # Azure DevOps API helpers and query logic
  features/standup/        # board, QA, Triage, Queries, Backlog, Tests, Pipelines, and team-management UI
  adoAuth.ts               # PAT storage and validation
  appSettings.ts           # persisted app settings and team profiles
  teamDataTransfer.ts      # team export/import helpers
public/                   # static assets
index.html                # app entry document
vite.config.ts            # Vite configuration
```

## Requirements

- Node.js 22+
- npm 10+
- A browser with the [Sanitizer API](https://developer.mozilla.org/docs/Web/API/Sanitizer): Chrome or Edge 146+, or Firefox 148+ (Safari is not supported). The production build embeds its icons as data URLs and StrataKit sanitizes them with this API, so without it the page stays blank
- An Azure DevOps account and PAT with read access to work items, pull requests, project/team metadata, and related APIs (plus Work Items (Read & write) to edit work items or use Quick assign)

## Azure DevOps PAT requirements

The app validates a PAT before loading data. Grant these scopes:

- Build (Read)
- Code (Read)
- Graph (Read)
- Project and Team (Read)
- Release (Read)
- Test Management (Read)
- Work Items (Read & write)

Work Items (Read) is enough to view the app and reload items. Editing work items (see
[Editing work items](#editing-work-items)) and Quick assign on **Development > Developers** need
**Work Items (Read & write)** (`vso.work_write`) and permission to edit the work item. To add it
to an existing PAT, open **User settings > Personal access tokens** in Azure DevOps, edit the PAT,
and set Work Items to Read & write; the token value does not change, so there is nothing to
re-enter. Without the scope, Azure DevOps rejects the write with a 401 that the browser cannot
read, so the app re-reads the item. If nothing changed, it reports that the change was not saved
and that the PAT is probably missing the scope.

Code (Read) is enough to view pull requests. Publishing a draft, completing a PR, or queueing an expired
validation on the Pull requests page needs **Code (Read & write)** (`vso.code_write`); queueing also needs
permission to queue builds.

Hover or keyboard-focus a developer's **New** cell to reveal **Quick assign** (the action stays
visible on touch devices). Select an item from the inline sprint-grouped list, then choose
**Assign to [developer]**. Only unassigned, unblocked PBIs and Bugs in New within the loaded
team/type/sprint scope are offered, excluding items with an Effort of 0 (items with no Effort
are still offered); board person and text filters do not restrict this list.
Sprints are ordered oldest first, with undated/unrecognized sprints last. Headers mark the
current sprint and the team's earliest future sprint as **Current sprint** and **Next sprint**.
Within each sprint,
PBIs come first by effort descending and creation date ascending, then Bugs with the exact
`attention needed` tag (case-insensitive), then Bugs without that tag. Each Bug group follows
the Backlog value ranking, highest first. Quick assign puts items with unfinished predecessors in
**Waiting on predecessors** at the end, even if they belong to an earlier sprint. When both items
are listed, predecessors come before their successors. Waiting items remain assignable but aren't
suggested picks. The Developers view's **Unassigned** row uses the same sprint and priority ordering
within each status column, without the separate predecessor group; other item types follow PBIs and Bugs.
Next-sprint work is hidden from the **Unassigned** row, but remains visible in developer rows once
assigned, and is still offered in **Quick assign** when eligible.
Rows use the cards' type icons, bold IDs, and numeric effort badges, without
dates or value scores. Matching team Attention tags appear as badges on already-eligible rows;
they do not add candidates, change ordering, or relax assignment rules. Assignment changes only Assigned To:
state and sprint stay unchanged. After a successful assignment the picker closes, focus returns to
**Quick assign**, and a confirmation toast offers **Undo**; reopen the picker to assign another item.
For more context, use a row's **Preview** button. It opens the details dialog described under
[Editing work items](#editing-work-items), which shows the item's fields over the description or
repro steps and other populated text fields, followed by attachments, recent comments, and links.
Its fields edit in place, like a card's.
Details load only when you open the preview, not on hover or radio selection. Close the dialog
with **Close**, **Escape**, or a click outside it to return to the queue without changing the
selected item or scroll position. Previewing never assigns the item; use **Assign to [developer]**
after closing the preview. An edit made in the dialog that takes the item out of the list, such as
assigning it or moving it out of New, leaves the dialog open while the item leaves the list behind it;
closing the dialog then puts focus on the list's first button. The dialog also links to the full item in Azure DevOps.
The board updates in place: the card appears in the developer's New cell and leaves the list, and
Backlog, Triage, and QA Activity show the new assignee from their already-loaded data. The only
Azure DevOps requests for assignment itself are the item read and the write; opening a preview
makes additional read-only requests, cached until a refresh or confirmed item change. Other changes, including the assignment's
card highlight, appear on the next refresh. Concurrent changes are
protected with a revision check. The failed write is never retried; instead the item is re-read.
If the assignment turns out to have been saved, it is reported as a success. If the item changed
or the result cannot be confirmed, the board refreshes. If the result still cannot be confirmed,
verify the assignee in Azure DevOps before retrying. A missing scope or permission does not
refresh anything, because nothing was written.

The Graph read scope is needed for resolving a team `subjectDescriptor` when building the direct "Manage team" deep link. If it is not available, the app falls back to the project team listing page.

## Getting started

### 1) Install dependencies

```bash
npm install
```

### 2) Start the app in development mode

```bash
npm run dev
```

Then open the local Vite URL shown in the terminal, usually:

```text
http://localhost:5173
```

### 3) Configure the PAT and team

On first launch:

1. open the app
2. provide your Azure DevOps PAT, with the scopes listed under [Azure DevOps PAT requirements](#azure-devops-pat-requirements), in the settings dialog
3. choose whether to remember it on this machine or keep it only for the current browser session
4. select or configure a team profile from Settings > Teams

PAT and team settings are kept in the browser local storage/session storage, so the app is intentionally a single-user browser client rather than a multi-user service.

## Team configuration

Team definitions are stored per profile and include:

- org name
- project name
- display name
- area path
- iteration path
- team name
- repository name

The selected team is persisted automatically and restored when the app loads.

### Importing and exporting team data

From Settings > Teams, you can:

- export the selected team's configuration and saved page options as a JSON file
- import a JSON export from another teammate or environment

The import path validates the payload before staging it, so malformed data is rejected rather than silently corrupting local settings. Team additions, edits, removals, reordering, and imports stay pending until the global Settings **Save** action; the team editor's **Save team** only stages that team's edits. Export uses the team's draft configuration and pending imported options. Cancel discards all pending global changes, including PAT and display preferences.

Unreadable saved team profiles or QA options produce a recovery warning. Only readable profiles are loaded; unreadable QA options use defaults (all types and sprints, a 21-day lookback, no hidden-tag filters, and default classification). Back up the affected browser local-storage entry before importing a team backup or saving a replacement configuration. Dismissing QA Options preserves unreadable data; **Use default QA options** stages a replacement with defaults, which is persisted only on **Save**.

## Features and workflows

### Filtering and navigation

- quick text filter across work item IDs, titles, types, sprint labels and full iteration paths, tags, PR IDs, PR titles, and assignee names (on Backlog, the text shown in any table column)
- member filter for the current board
- hidden-tag filters persisted per team
- board toggles for work-item types and sprint scope
- keyboard shortcut: / or Ctrl/Cmd + F focuses the quick filter on Development, Quality Assurance, Triage, Queries, Pull requests, Backlog, Sprint planning (History), and Pipelines
- keyboard shortcut: Ctrl + Up/Down cycles the Development member filter, or moves between speakers during a standup
- navigation between Development, Quality Assurance, Triage, Queries, Pull requests, Backlog, Sprint planning, Tests, and Pipelines pages
- the browser window title shows the selected team's display name and current page, for example
  `ADO Team Explorer | Team Alpha | Pull requests`. With no team selected, it shows `ADO Team Explorer | Pull requests`.

### Pull request behavior

- queries active and completed PRs from the selected repository
- excludes drafts and abandoned PRs
- only includes completed PRs created within the current sprint window
- suppresses PR-only cards when the PR is already linked to a visible work item

### UX details

- board loading uses a skeleton layout to keep the page stable while data loads
- the board header and content share one scroll container for alignment, and the column dividers
  and tints run the full height of the board however far it scrolls
- dense columns can collapse and expand groups for easier sprint review
- light/dark visual mode is supported
- optionally reopens Development and Quality Assurance on the view used last (Settings > Display)

## Development commands

```bash
npm run dev      # start Vite dev server
npm run build    # compile TS and create a production build
npm run lint     # run project linting
npm run preview  # preview the production Vite build locally
```

## Notes for contributors

- The app is intentionally frontend-only and reads Azure DevOps data directly in the browser.
- Team preferences are stored in `localStorage` and are keyed by team ID, so multiple team profiles can co-exist without overwriting each other's saved filters or options.
- The StrataKit app root is wrapped in `src/main.tsx`, and the repository includes a local skill under `.github/skills/stratakit-usage/SKILL.md` for UI work that should follow StrataKit conventions.

## Security and privacy considerations

- The PAT is stored in browser storage only, not on a server.
- A session-only PAT is possible for temporary usage without persisting credentials to disk.
- The PAT is sent only to Azure DevOps: its APIs, and the team organization's work item attachments
  when previewing screenshots. Images linked from anywhere else are never requested.
- Work item text and comments are rendered from an allowlist of formatting tags; scripts, styles,
  frames, forms, and event handlers are dropped.
- This app is best suited for internal or trusted environments where browser-side Azure DevOps access is acceptable.
