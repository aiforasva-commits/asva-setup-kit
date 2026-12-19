---
name: research-mps
description: Research UK MPs' public record on AI safety and draft ASVA scorecard rating recommendations (grade + justification + sources) for review. Use when the user asks to research MPs, generate/refresh ASVA rating recommendations, score MPs, or work through the MP rating backlog. Runs a batch at a time and posts drafts to the review page — it never publishes ratings directly.
---

# Research MPs → draft ASVA rating recommendations

This skill drafts ASVA scorecard ratings for current UK MPs from **publicly
available information**, and files each as a *pending recommendation* for human
review at `/goldenpath.html`. It NEVER publishes a rating to the live site — only a
human clicking **Confirm** on the review page does that.

It works **one batch at a time** (default 30 MPs) so a full pass over the ~650
seats spreads across several runs — this keeps each run within a Claude Pro
allowance window. Re-running simply picks up the next unreviewed batch.

## Configuration

Two values are needed. Prefer environment variables; if unset, ask the user.

- **Site origin** — env `ASVA_SITE_ORIGIN` (e.g. `https://asva-scorecard.pages.dev`
  or the production domain `https://aisafetyvoteralliance.co.uk`). This is where
  the API endpoints live.
- **Agent secret** — env `ASVA_AGENT_SECRET`, matching the `AGENT_INGEST_SECRET`
  set in Cloudflare. Sent as `Authorization: Bearer <secret>`.

Set both as **environment variables** on the session so they persist across runs
— that way the secret never has to be pasted into chat. If either is unset, ask
the user once; never print the secret and never commit it.

**Network access.** Research needs web search plus the ability to *fetch* the
reference sites below. If the session's egress policy blocks a domain, WebFetch
returns `EGRESS_BLOCKED` and grading falls back to search-result snippets only
(shallower, and signatory lists like ControlAI can't be opened directly). For
full-depth research, allow outbound HTTPS to this standing allowlist:

- **Official record (websites)** — `members.parliament.uk`,
  `questions-statements.parliament.uk`, `hansard.parliament.uk`,
  `bills.parliament.uk`, `committees.parliament.uk`,
  `publications.parliament.uk`, `edm.parliament.uk`, `votes.parliament.uk`,
  `commonslibrary.parliament.uk`, `lordslibrary.parliament.uk`, `gov.uk`
- **Official record (JSON APIs — prefer these for finding exact words).** The
  Parliament websites often bot-block a plain fetch (Hansard returns 403), but the
  matching JSON APIs are reliable and searchable — use them to locate the exact
  contribution/question/vote, then cite the human-readable website permalink for
  the reviewer: `hansard-api.parliament.uk` (debates + spoken contributions),
  `members-api.parliament.uk` (member id → constituency/house),
  `commonsvotes-api.parliament.uk` (division results + how each MP voted),
  `questions-statements-api.parliament.uk` (written questions/statements),
  `bills-api.parliament.uk` (bill stages/sponsors). No API key is needed.
- **Voting/record trackers** — `theyworkforyou.com`, `parallelparliament.co.uk`,
  `publicwhip.org.uk`, `whocanivotefor.co.uk`
- **AI-safety orgs & campaigns** — `controlai.org` (campaign-statement
  signatories), `safe.ai`, `pauseai.uk/campaigns/dear-sir-demis-2025` (the DeepMind
  open letter), `pauseai.uk` (the `/campaigns` signatory list),
  `longtermresilience.org`,
  `cser.ac.uk`, `turing.ac.uk`, `adalovelaceinstitute.org`,
  `instituteforgovernment.org.uk`, `aisafetyvoteralliance.co.uk`
- **National & political press** — `bbc.co.uk`, `theguardian.com`,
  `thetimes.com`, `telegraph.co.uk`, `ft.com`, `independent.co.uk`,
  `inews.co.uk`, `standard.co.uk`, `politicshome.com`, `politico.eu`,
  `conservativehome.com`, `labourlist.org`, `libdemvoice.org`,
  `newstatesman.com`, `spectator.co.uk`
- **Tech press & socials** — `techcrunch.com`, `theregister.com`, `wired.com`,
  `sifted.eu`, `x.com`, `twitter.com`, `facebook.com`, `linkedin.com`,
  `youtube.com`, `bsky.app`
- **Reference & case-by-case** — `en.wikipedia.org` (a *lead only* — follow its
  references to a primary source and cite that; never cite Wikipedia itself, see
  the grounding rules), plus each MP's own website and local news titles (unique
  domains — allow as they come up)

WebSearch works regardless of this list; only WebFetch depends on it.

**Flag blocked-but-useful domains.** When a fetch you actually wanted returns
`EGRESS_BLOCKED`, note the domain and why it looked useful — don't silently drop
it. Collect these across the run and list them in the run report under
"Suggested access for future sweeps" so the user can widen the allowlist before
the next batch. Never let a blocked fetch turn into a fabricated fact: if you
couldn't read it, don't cite it.

## Steps

### 1. Pull the next batch
```
GET {ASVA_SITE_ORIGIN}/api/research/queue?limit=30
Authorization: Bearer {ASVA_AGENT_SECRET}
```
The response:
```
{
  total_mps, phase,                // phase = "unscored" (initial sweep) | "refresh"
  unscored_remaining, refresh_remaining, pending_review,
  remaining,                       // remaining in the current phase
  offset, returned,
  refresh_unreviewed,               // Claude-only cards still to refresh
  mps: [{ constituency, mp_name, party, majority,
          live_grade, human_reviewed_at,   // human_reviewed_at null = Claude-only card
          last_checked_at }]               // null = never checked
                                     // order: new MPs first, then MOST-MARGINAL FIRST
}
```
The queue orders seats by marginality (smallest majority first) and only returns
seats that still need work: unscored ones first, and — once none remain — a
refresh pass over already-scored seats. The refresh pass puts the
**least-recently-checked seats first** (never-checked first; ingest and
`POST /api/research/checked` both stamp `last_checked_at`), then **Claude-only
cards before human-reviewed ones**, then most-marginal first. `&offset=N` skips
the first N seats of the phase, for manual runs. Newly elected MPs (by-election winners, or a seat whose
only rating belongs to the previous MP) jump to the front of the unscored list;
a previous MP's rating is never returned as `live_grade`. Seats awaiting review
are skipped.

**Redraft mode — `?redraft=1`.** This returns only the seats that already have a
pending draft, so drafts written under an older version of this skill can be
redone. Ingest replaces a seat's pending draft. Use it when the user asks to
redo or refresh the pending drafts. Add `&before=2026-10-19T21:00:00Z` to get
only drafts written before the October 2026 recalibration. Without it, redraft
mode also returns drafts written under the current rules.

**Human-reviewed seats (`human_reviewed_at` set) — build on the reviewer's
card, don't start over.** That card is the reviewer's final word as of that
date. Load it from `GET {ASVA_SITE_ORIGIN}/api/current-ratings` (public; keyed by
constituency), then:
- Look only for what is **new since `human_reviewed_at`**: a new signature on
  any roster, or a statement, question, vote or post dated after the review.
- **Run the per-seat news and X search on every reviewed seat, before you
  decide "nothing new".** The roster checks and the whole-House Hansard
  search are shared across seats, so they're cheap. They can't see what an
  MP says in the press, on X or Bluesky, or in a speech outside Parliament.
  So for each seat, also run:
  - **X:** WebSearch in `extended` mode, no `site:`, using the method in the
    X/Twitter check below: `"<MP name>" MP on X AI`, then
    `superintelligence`, `extinction` and `AI ban`. Bluesky too, if the MP
    posts there.
  - **News:** a general web search: `"<MP name>" AI`, `"<MP name>"
    superintelligence` and `"<MP name>" AI safety`. Add the MP's local paper
    and own website (`"<MP name>" <constituency> AI`).

  Only results dated after `human_reviewed_at` count. That's at least 7
  searches a seat. The November 2026 run marked 488 reviewed seats "nothing
  new" at 20–40 seats a minute, which is too fast for these searches, so
  press and X statements made since review could have been missed. Don't
  shortcut this to save allowance: once the unscored and redraft backlogs
  are clear, the weekly run has allowance to spare, and this is the best
  use of it. Never mark a seat checked unless its per-seat searches ran.
  If they couldn't run (searches blocked or failing), leave the seat
  unchecked and report it.
- **Nothing new → don't change the card.** In the normal refresh run, don't
  ingest anything for that seat. Mark it checked (`POST /api/research/checked`;
  see the weekly run) and count it in the report as "reviewed card still
  current". **One exception: dead or API source links.** If the card cites a
  raw API URL (`pauseai.uk/api/signatories`, `hansard-api…`,
  `questions-statements-api…`) or the retired `pauseai.info` site, re-submit
  the card with grade and bullets unchanged. Swap each bad link for its
  readable page: PauseAI API → `pauseai.uk/campaigns`; `pauseai.info`
  DeepMind list → `pauseai.uk/campaigns/dear-sir-demis-2025` if the MP
  signed it, otherwise drop it; a WQ API search → the MP's
  `members.parliament.uk/member/<id>/writtenquestions` page on a `?` card,
  otherwise drop it. Start the rationale with `Source-link tidy only, no new
  evidence`. In redraft mode, the seat already has a stale draft that would
  overwrite the reviewer's card if confirmed. So re-submit the reviewed card
  **exactly as it is**, with grade, bullets and sources unchanged and rationale
  `No new evidence since review on <date>; reviewed card resubmitted unchanged`.
- **Something new → change only what it requires.** Keep the reviewer's
  bullets, wording and sources. Add or replace only what the new evidence
  changes, re-grade from the table if it changes the signals, and say in the
  rationale what's new and when it happened.

**Show the plan first (do this every run).** Before doing any research, print a
short table of the batch in the exact order it will be worked:

| # | Constituency | MP | Majority | Party |

…followed by one line: `phase: <phase> · this run: <returned> · remaining in
phase: <remaining> · awaiting review: <pending_review>`. This is how the user
sees the order and count for the run. If `remaining` is 0 in both phases, say the
work is complete and stop.

The user may request a different batch size — pass it as `?limit=`. Keep it ≤ 50
on a Pro plan to stay within the allowance.

### 2. Research each MP
Use **both** tools, for different jobs: **web search** to *discover* what an MP
said or did (news, interviews, a debate they spoke in), and the **Parliament JSON
APIs** to *pin it to the exact record* (the specific Hansard contribution, written
question, or division). Web search finds the quote; the API turns it into a
citation that lands the reader on the words.

**Cite the exact words — never make the reviewer or the public dig.** A source
must open directly onto the evidence it backs, not a page someone then has to
search. So:
- For something said in the House, find it via `hansard-api.parliament.uk`
  (`/search/contributions/Spoken.json?queryParameters.searchTerm=…&queryParameters.house=Commons`
  → each result has `MemberName`, `ContributionText`, `SittingDate`,
  `DebateSection`, `DebateSectionExtId`, `ContributionExtId`). Cite the
  human-readable **deep link to that contribution**, not the debate landing page:
  `https://hansard.parliament.uk/Commons/<YYYY-MM-DD>/debates/<DebateSectionExtId>/<TitleSlug>#contribution-<ContributionExtId>`.
- For a written question, cite its `questions-statements.parliament.uk` page (found
  via `questions-statements-api.parliament.uk`), not a search.
- For a vote, cite the specific division and how the MP voted, found via
  `commonsvotes-api.parliament.uk` (`/data/divisions.json?queryParameters.searchTerm=…`,
  then `/data/division/<id>.json` for the Aye/No lists).
- For a news quote, link the article at the exact page — not the outlet's front page.
Resolve the MP once with `members-api.parliament.uk` (name/constituency → member
id) so you are searching the right person.

**Hansard API: search everyone by date, then match on `MemberId`.** The
`queryParameters.memberId` filter is unreliable. With a `startDate` it often
returns an error body instead of results, and on some members it returns
nothing even when they spoke. The reliable method:
1. Run one search across all MPs for each term (`artificial intelligence`,
   `AI`, `superintelligence`, `chatbot`, `deepfake`) with
   `queryParameters.house=Commons`, a `startDate`, and `take=100`, paging
   with `skip`.
2. Keep the results whose `MemberId` matches the MP.

That's a few dozen calls for the whole House rather than several per MP, so
do it once at the start of a run and reuse it for every seat. `scripts/hansard-ai-since.py`
does this. Written questions *do* filter correctly by member:
`questions-statements-api.parliament.uk/api/writtenquestions/questions?askingMemberId=<id>&tabledWhenFrom=<YYYY-MM-DD>&take=200`.

For each MP, look for, in rough priority order:

- **Signatory checks — always run these, every MP.** Check each public
  signatory list for the MP's name and record the result either way (signed
  *or* confirmed-not-listed):
  - The **ControlAI campaign statement** — `controlai.org`.
  - **Alex Sobel's cross-party letter to the PM**, which asks for a ban on
    superintelligent AI and an international agreement for the same. **Check
    the MP's constituency against the roster in
    [`sobel-letter-signatories.md`](sobel-letter-signatories.md)** (49 MPs,
    including 9 who signed late), and re-check ControlAI's copy of the letter
    for newer names.
    It also gives the citation and bullet wording reviewers use. In past
    reviews this was the most common thing the drafts missed: reviewers added
    it to 35 cards and moved most of them up a grade. Alex Sobel
    (Leeds Central and Headingley) also sponsors the Artificial
    Superintelligence Bill (`bills-api.parliament.uk/api/v1/Bills/4288`).
    Signing the letter counts as a qualifying x-risk signature (see the rubric).
    This is a positive-only check. When the MP isn't on the roster, add no
    bullet or source for it, because the ControlAI/PauseAI bullet already
    covers absence.
  - The **PauseAI politician open letters.** There are two rosters to check, on
    two different sites — check **both**:
    - **`pauseai.uk` — the current UK campaign.** The `https://pauseai.uk/campaigns`
      page carries a `Parliamentary signatories` section for the live campaign
      (currently the June 2026 open letter to the **Prime Minister** on frontier
      AI risk). The page shows a "under a media embargo" banner, but **the names
      are still served** — the section loads them client-side from a JSON API, so
      do not conclude the roster is empty from the banner or from the raw HTML
      (which only shows "Loading signatories…"). Fetch the roster directly as
      JSON: `https://pauseai.uk/api/signatories` returns a flat array of
      `{name, party, constituency}` objects (constituency is empty for Peers).
      This is the authoritative, name-checkable list for the current pauseai.uk
      campaign — check every MP against it. Note it covers MPs **and Peers**; the
      Peers are out of this skill's MP-only scope.
    - **`pauseai.uk/campaigns/dear-sir-demis-2025` — the earlier letter**
      (it moved from `pauseai.info`, which now returns 404). The June 2026 letter to Google
      DeepMind is a flat, name-checkable roster at
      `https://pauseai.uk/campaigns/dear-sir-demis-2025` (MPs, MSPs, Senedd MS, MLAs and
      Peers, each with title). Check that page by name directly.

    PauseAI UK's other campaign page, `/campaigns/support-sobel-bill` ("Support
    the Artificial Superintelligence Bill", October 2026), is a write-to-your-MP
    campaign with **no signatory list**, so there's nothing to check there.

    Re-check `https://pauseai.uk/campaigns` each pass in case a newer campaign has
    replaced the current one — if the letter it describes has changed, the
    `/api/signatories` roster will have changed with it, and the letter's name in
    your source titles should follow.

  Being a signatory is a positive signal; *not* appearing is itself a finding
  worth recording (see the ControlAI-proof rule below). Confirm presence/absence
  against the actual lists (the `/api/signatories` JSON and the DeepMind
  letter roster), not just a search snippet. Both fetch cleanly in most sessions; if
  `pauseai.uk` is egress-blocked, fall back to web search for the current letter
  and still check the DeepMind letter roster directly.

  **State BOTH campaigns on every B, C and `?` card, signed or not. Never leave
  one silent.** (A cards keep only the ControlAI line and D–F cards carry no
  campaign lines; see below.) Each of those drafts must carry an explicit ControlAI finding *and* an explicit PauseAI
  finding, plus each campaign's list URL as a source. A card that names only one
  campaign is ambiguous — a reader cannot tell whether the other was *not signed*
  or simply *not checked*, and the missing line wrongly implies a status either
  way. Treat PauseAI as one campaign for this presence check: an MP counts as a
  PauseAI signatory if they are on **either** letter (which one determines the
  B-grade floor — see the rubric); name the specific letter they signed
  (`Signed PauseAI letter to the Prime Minister` / `… to Google DeepMind`), or
  `Not a PauseAI campaign signatory` if on neither.

  **One bullet when both say the same thing, two when they don't.** If the MP is
  on **neither** list, say so in a single bullet: `Not a ControlAI or PauseAI
  signatory` — not two separate "not a signatory" bullets. If they're on **both**
  (ControlAI and either PauseAI letter), say so in one bullet too: `Signed both
  ControlAI and PauseAI campaigns` (the sources still cite each list/letter
  individually, so which PauseAI letter isn't lost). Only when the two campaigns
  actually differ — signed one, not the other — do you need two bullets (e.g.
  `Signed the ControlAI campaign statement` **and** `Not a PauseAI campaign
  signatory`). This keeps the mandatory signatory coverage to **one** bullet
  whenever it can be, leaving more of the 4-bullet cap for the substantive
  record. (The ingest endpoint enforces the ControlAI/PauseAI half of this
  automatically via `lib/signatory-status.js` — including the same-polarity
  merge — and will add or combine a campaign bullet + source where your draft
  says nothing. If your line contradicts its stored list, it keeps your line
  and flags the draft with `signatory_conflict` for the reviewer. Still,
  draft it correctly yourself so the reviewer sees the real finding, not a
  backfilled default. It does **not** know about the Sobel letter, so adding
  that bullet is on you.)

  **Give a Sobel letter signatory its own bullet, placed first.** Reviewers
  always keep it as a separate line, using the wording in the roster file,
  ahead of the ControlAI line. On an **A** card (letter + ControlAI) the usual
  set is the letter bullet, `Signed the ControlAI campaign statement`, and at
  most one concrete action. **An A card lists the signatures it has, with no
  lone `Not a … signatory` line.** Reviewers removed "Not a PauseAI" from
  ControlAI signers and "Not a ControlAI" (with its list link) from Allison
  Gardner, who has the PauseAI letter instead. On A, ingest only checks a
  ControlAI signature the MP actually has. The exception is an A card with no
  signatures at all (Ed Davey): keep `Not a ControlAI or PauseAI signatory`
  last, as the reviewer did.
  A non-signatory's card is unchanged and keeps just the usual ControlAI/PauseAI
  bullet.

  **D, E and F cards carry no campaign bullets or campaign-list sources.**
  Reviewers strip them so every slot goes to the opposition record, and ingest
  skips the campaign check for these grades. The campaign check above still
  runs, because a signature changes the grade.
- **X/Twitter check — always run this, every MP.** Search the MP's own X
  account for AI-related posts, not just whatever turns up incidentally in
  general web search. An MP's own posts are often the clearest and most
  current evidence of their real stance — including off-the-cuff dismissive
  lines (e.g. calling AI risk overstated, "bullshit", or hype) that a
  signatory-list sweep would never surface, as well as posts actively backing
  safeguards, the AI Safety Institute, or independent testing.
  - Resolve the MP's handle from their `members.parliament.uk` profile (it
    lists social links) or their own website; if not listed, search `"<MP
    name>" MP X account`.
  - **How to search X (checked October 2026).** x.com no longer serves posts
    to automated fetches: a post page and X's own embed endpoint
    (`publish.x.com/oembed`) both return HTTP 402, and X's API is paid. A
    standard WebSearch with `site:x.com` returns no X results. What does work
    is **WebSearch in `extended` mode without the `site:` operator**, e.g.
    `"<MP name>" MP on X superintelligence`. That returns indexed posts with
    the post text in the result title (`<Name> on X: "<post text>" / X`) and
    the exact `x.com/<handle>/status/<id>` URL. Run it with `AI`,
    `superintelligence`, `extinction` and `AI ban`. Treat the indexed title as
    the post's text. You can cite that URL, but you can't open it, so never
    quote beyond what the title shows. Coverage is patchy: some known posts
    don't appear. So a search that finds nothing is **not** evidence of
    absence. Don't write `No AI-related posts found on X`; write `X posts
    could not be fully checked` in the rationale instead. Also check
    Bluesky (`bsky.app`), which is fully searchable, for MPs who post there.
  - Look for both
    supportive and dismissive/pro-acceleration framing — the same both-ways
    lens as the rest of this step. **Also search
    `superintelligence`, `superintelligent`, `extinction` and `ban`.** In
    September 2026 several MPs posted about superintelligence after the
    Coxon/Anthropic resignation and the Sobel letter ("gambling with our
    lives"). Reviewers found those posts and used them to change grades
    (Darren Jones C→B, Ian Byrne C→B, Al Carns ?→C, Tristan Osborne ?→B). The
    drafts had missed every one of them. **Run the same terms as a general
    web search too** (`"<MP name>" superintelligence`, `"<MP name>" AI
    treaty`). Speeches outside Parliament, such as party-conference speeches,
    never show up in Hansard. For example, Ed Davey's September 2026 conference
    call for a global treaty to pause superintelligent AI was missed on a card
    that said "No clear AI-safety position found".
  - Cite a genuine AI-related post with `Post on X by MP` (source style below)
    and link the **specific post**, never the bare profile page.
  - Never put an X-absence bullet on any card, `?` included: the search can't
    prove absence (see above). Reviewers already deleted it from every A–F card.
- **Constituent correspondence — check the repo's `evidence/` folder.** ASVA
  members sometimes forward an MP's reply about AI risk. It's saved as
  `evidence/<constituency-slug>-<mp>-…` and served at
  `{ASVA_SITE_ORIGIN}/evidence/<file>`. `GET {ASVA_SITE_ORIGIN}/api/evidence`
  (public) lists them: `{ files: [{ name, url }] }`. An MP's own written reply is first-hand
  evidence of their stance. For example, Paul Holmes's reply rejecting a
  superintelligence ban on "stifling innovation" grounds took his card from
  ? to D. Cite it as `Email between constituent and MP`.
- **Signing is a floor only for the sources that explicitly name
  extinction/superintelligence risk — and even then it's a floor, not the
  whole finding.** Of the signatory sources checked above, three qualify as
  explicitly invoking extinction-level or superintelligence risk: the
  **ControlAI campaign statement**, the **PauseAI letter to the Prime
  Minister** (the `pauseai.uk` `/campaigns` roster), and **signing the Sobel
  letter to the PM** (see above). Any **one** of those three is worth at
  least a B. **The Sobel letter plus ControlAI or the PauseAI PM letter is an A** (see the
  rubric). The earlier **PauseAI letter
  to Google DeepMind** does not itself invoke extinction/
  superintelligence risk, so signing *only* that letter does not reach B on
  its own — still record it as a positive signal, but it supports at most a C
  alongside the rest of the record.
  Many qualifying signatories have done far more than sign, and filing a bare
  "signed → B" for an MP who is actually an active champion is the exact
  failure this skill must avoid. **For every qualifying signatory, before you
  grade, run the governance-work searches below** — but the bar for A is
  higher than "any AI activity": has the MP secured or led a debate
  **specifically framed around catastrophic/extinction-level AI risk or
  superintelligence** (not AI regulation in general), tabled an EDM or written
  questions **specifically on x-risk or superintelligence**, sponsored a bill
  **targeting frontier-AI/superintelligence risk** (e.g. a bill to restrict or
  prohibit superintelligent systems), co-signed a binding control on frontier
  AI such as the **AI "kill switch" amendment to the Cyber Security and
  Resilience Bill**. **Check the MP's constituency against the 15 sponsors in
  the "kill switch" section of
  [`sobel-letter-signatories.md`](sobel-letter-signatories.md)**, which also
  gives the citation and bullet. A sponsor who also has a **qualifying**
  signature (ControlAI, the PauseAI PM letter or the Sobel letter) is A (Chris
  Bloore). A sponsor with no qualifying signature is B, whether they have no
  signature (Melanie Ward) or only the PauseAI DeepMind letter (George
  Freeman: the reviewer kept him at B, Nov 2026). The
  October 2026 runs found three sponsors whose cards had missed it. Also taken a
  specific, cited action **on
  x-risk specifically** within a relevant committee/APPG (see the membership
  rule below), or repeatedly and specifically spoken publicly about
  extinction-level AI risk? Search the MP's name together with terms like
  "superintelligence", "extinction risk", "existential risk", "AI safety
  debate" on Hansard/TheyWorkForYou/Parallel Parliament, and "written question
  artificial intelligence risk". **General AI governance/regulation work that
  never specifically addresses x-risk or superintelligence does not qualify
  for A, however active it is** — see the x-risk rule in the rubric below. A
  qualifying signatory with x-risk-specific active governance work is an
  **A**, not a B. Securing and leading a debate specifically on catastrophic/
  extinction-level AI risk is, on its own, strong evidence for an A.
- Public statements recognising **or dismissing** AI / extinction-level risk.
- Engagement with AI governance: an APPG/committee **action** on AI, inquiries,
  letters, EDMs (see the membership rule below — bare membership doesn't count).
- Support for — **or opposition to** — licensing, oversight, independent testing
  of frontier AI, and binding regulation.
- Any relevant votes, bill sponsorship, or ministerial positions on AI.

**Committee/APPG membership rule — bare membership is never evidence, only a
cited action is.** Many relevant-sounding committees (e.g. Science, Innovation
and Technology) cover dozens of topics beyond AI, and APPG rosters are often
padded with MPs who signed up but never engaged. So being *listed* as a member
proves nothing about an MP's own stance and must never by itself contribute to
a grade, a bullet, or a source. What counts is a specific, cited action the MP
personally took *on AI* within that committee/APPG: chairing or leading an
AI-focused inquiry, questioning a witness about AI risk in a session (cite the
transcript on `committees.parliament.uk`), giving oral/written evidence on AI,
or authoring/co-authoring a committee report section on AI. Search for the
action itself (e.g. "<MP name> committee AI questions", the committee's AI
inquiry page for their name) rather than stopping at a membership list. If all
you can find is that the MP sits on a relevant committee/APPG with no specific
AI action attached, that is not a finding — leave it out rather than filing it
as engagement.

**Look as hard for opposition as for support — the method skews positive.**
The signatory lists surface *supporters*; an anti-regulation MP appears on no
list, so if you only mine the positive sources you will systematically miss the
D/E/F end and mis-file those MPs as `?`. So for every MP, actively run the
*negative* searches too, not just the positive ones. Search the MP's name with
"AI regulation" alongside terms like `oppose`, `against`, `red tape`, `stifle
innovation`, `over-regulation`, `pro-innovation`, `deregulate`, `growth`, `Big
Tech`; look for votes or speeches **against** stronger oversight, opposition to
an AI Bill or to binding rules, "innovation/growth before safety" framing,
dismissing AI risk as hype or "doomerism", ministerial or front-bench records
pushing acceleration, and relevant industry/lobbying interests in the Register of
Members' Financial Interests.

**Dig deeper the moment you see an anti-regulation signal.** A single dismissive
line or one anti-oversight vote is a lead, not the conclusion — chase it the same
way you chase a signatory's active work. Pull the Hansard / TheyWorkForYou /
Parallel Parliament record, read the surrounding quote so you are not misreading
a nuance, and look for a *pattern* (repeated statements, a consistent voting
record, a ministerial position). If the chase finds nothing more, one clear
statement still supports D (not E/F). Genuine, evidenced opposition to effective
AI-safety governance is a **D/E/F** (see the rubric) — do not soften it to a C or
`?` because the finding is negative; a documented anti-regulation stance is
exactly what the scorecard exists to record. (Absence of any record is still a
`?`, never a low grade — a low grade needs evidence, just as a high one does.)

**Grounding rules — do not skip:**
- Only use facts you can tie to a **real source URL returned by search**. Never
  invent a quote, a position, or a URL. If search returns nothing substantive,
  that is itself the finding (see `?` below).
- Prefer primary/reputable sources: Hansard, parliament.uk, TheyWorkForYou,
  the MP's own site/social, ControlAI, established news outlets.
- **Never cite Wikipedia as a source.** Wikipedia is not credible evidence for a
  rating — do not put a `wikipedia.org` URL in `sources`. It is fine as a *lead*:
  follow its "References" to the primary source (Hansard, the MP's site, a named
  outlet) and cite **that** instead. If the only thing you can find for a fact is
  a Wikipedia article, treat the fact as unsourced — drop it, or let the finding
  fall to `?` — rather than citing Wikipedia.
- **Sources are capped at 4 too — spend them on what drives the grade.** (Full
  rule under "How many sources" below — 4 is the exception, not the target;
  never pad to the cap.) The reviewer can delete a surplus source in one
  click, but a missing one means they have to go find it themselves, so still
  err generous *within* the cap: **every claim in the rationale or a bullet
  should have a URL backing it in `sources`** wherever the slots allow without
  padding. The two campaign list URLs (see the
  ControlAI-proof rule below) usually claim 2 of the 4 on their own — even
  when the bullet itself combines into one, both list links stay as separate
  sources — leaving 2 for the substantive record. When there are more
  distinct facts than slots (e.g. a committee action, a speech, a vote, and a
  written question all cited in the rationale), prioritise the source(s)
  behind whichever fact is actually driving the grade over background colour;
  a lone source is only acceptable for a genuinely single-fact finding such as
  a pure signatory B.
- Before finalising each MP, do a quick self-check: read your rationale and
  bullets and confirm **no asserted fact is left without a matching source**. A
  nice summary with a thin source list is the failure mode to avoid — if you
  found it, cite it.

**ControlAI-proof rule — cite the signatory list even for non-signers.** The
ControlAI signatory page is the evidence *both* ways: it shows who has signed
and, by their absence, who has not. So whenever you conclude an MP is **not** a
ControlAI signatory, still include the ControlAI signatory-list URL as a source
— it is the proof of the absence. Do the same for the PauseAI lists when
absence is what you're asserting. Never state "not a signatory" without linking
the list that shows it.

### 3. Choose a grade (ASVA rubric — from the Founding Statement)
Grades A–F, plus DNR and `?`:

**The x-risk rule — apply this before choosing between A/B/C.** ASVA exists to
track engagement with *catastrophic/extinction-level* AI risk and
superintelligence specifically — not AI policy in general. **Without evidence
of a position or active work specifically on superintelligence or
extinction-level risk, no MP can be graded above a C**, however active they
are on AI more broadly. General AI-policy engagement — copyright, jobs,
deepfakes, adoption, safety testing in general, "AI regulation" as a topic —
does not by itself clear the bar for A or B; it has to be *about* x-risk or
superintelligence specifically. This is what separates B from C below, and
what A requires on top of a qualifying signature.

**Qualifying x-risk signals.** These are the things that clear the x-risk
rule:
1. ControlAI campaign statement
2. Sobel letter to the PM (roster file)
3. PauseAI letter to the Prime Minister
4. A public statement **explicitly backing a ban, prohibition or international
   treaty on superintelligent AI**, e.g. an X post agreeing with the proposed
   international ban, or **signing an early day motion that calls for one**
   (EDM 1133 "Global pause on superintelligent AI", Nov 2026; see "x-risk
   early day motions" below)
5. Landmark leadership on frontier/catastrophic AI risk, e.g. convening the
   Bletchley summit and founding the AI Safety Institute

Simply *mentioning* loss-of-control or AI risk without backing such action is
not a qualifying signal. On its own it is a `?`; it reaches C only if the MP
also pushed for some form of regulation (see the C rule below).

**How reviewers actually grade.** This table comes from 175 human-reviewed
cards; follow it:

| Record | Grade |
|---|---|
| Sobel letter **+** ControlAI or the PauseAI PM letter | **A** (28 of 29 for ControlAI; the one B card was out of date. PauseAI PM letter + Sobel letter is A by reviewer ruling, Oct 2026: Allison Gardner) |
| One qualifying signal + x-risk-specific active work (kill-switch amendment, led an x-risk debate, sponsored the superintelligence bill) | **A** |
| ControlAI alone, PauseAI PM letter alone, or both together (with or without the DeepMind letter) | **B** (43 of 44; the A is Chris Bloore, who also co-signed the kill-switch amendment) |
| Sobel letter alone | **B** (11 of 11) |
| Co-sponsored the AI kill-switch amendment, plus a qualifying signature (ControlAI, PauseAI PM letter or Sobel letter) | **A** (Chris Bloore; Brian Leishman, John Whitby, Samantha Niblett drafted A in Oct 2026) |
| Co-sponsored the AI kill-switch amendment, with no qualifying signature (none, or only the PauseAI DeepMind letter) | **B** (Melanie Ward; George Freeman, who has only the DeepMind letter: reviewer ruling, Nov 2026) |
| Signed a tracked x-risk early day motion (e.g. EDM 1133, a global pause on superintelligent AI), no other qualifying signal | **B**, even for the MP who tabled it (reviewer ruling, Nov 2026: Victoria Collins) |
| Signed a tracked x-risk EDM **plus** ControlAI, the PauseAI PM letter, the Sobel letter or the kill-switch amendment | **A** (reviewer ruling, Nov 2026: Steve Darling, ControlAI + EDM 1133; Wera Hobhouse and Tom Gordon were already A) |
| PauseAI letter to Google DeepMind alone | **C** (reviewer ruling, Nov 2026: the letter is about Google breaching its safety commitments, not superintelligence or loss-of-control risk, so it is a push for regulation, not a qualifying signal) |
| No signature, but a statement backing a superintelligence ban/treaty, or landmark frontier-risk leadership | **B** (Ian Byrne, Darren Jones, Rishi Sunak). A single post or remark backing it counts as one signal, like a signature. |
| No signature, but a **party leader's formal commitment** to a superintelligence treaty (e.g. a conference speech setting it as party policy), followed up in Parliament | **A** (reviewer ruling, Oct 2026: Ed Davey, who proposed a treaty to pause superintelligent AI and a UK-based international AI safety agency, then pressed the PM at PMQs on frontier models skipping AI Security Institute testing) |
| No qualifying signal, but has **pushed for regulation** of AI in some way | **C** |
| No qualifying signal, and AI engagement that is neutral, mixed, or warns of risks without pushing for regulation | **`?`** |
| Prioritises growth over safeguards | **D** |
| Actively campaigns against safeguards | **E** |
| Dismisses the risk or a pause outright | **F** |

The table has no exceptions. Reviewers corrected the few inconsistent cards in
October 2026 (Neil Duncan-Jordan to A, Darren Jones to B, Lisa Nandy to `?`, and
Vikki Slade to A after she signed ControlAI). **When a refresh finds a new
signature, re-grade the card from the table** rather than keeping its old
grade.

- **A / B / C** — increasing alignment with ASVA's safety principles, gated by
  the x-risk rule above.
  - **A** = a qualifying signatory who has gone further on
    superintelligence/extinction risk specifically. In practice that means one
    of two things:
    - **Signed the Sobel letter and either ControlAI or the PauseAI letter to
      the PM.** Reviewers grade this A even when nothing else is found.
    - **One qualifying signal plus x-risk-specific active work.** This covers
      securing or leading a debate framed around catastrophic/extinction-level
      risk, sponsoring a bill or co-signing an amendment that targets
      frontier-AI/superintelligence risk (e.g. the AI kill-switch amendment), or
      repeatedly and specifically speaking about extinction-level risk.
    - **A party leader's formal superintelligence-treaty commitment, followed
      up in Parliament**, even with no signatures (Ed Davey). A one-off post
      or remark backing a treaty is still B (Darren Jones).

    General AI activity never makes an A. Written questions on copyright, the
    NHS, jobs, defence procurement, deepfakes or data centres leave a ControlAI
    signatory at B. Reviewers moved David Reed, Shockat Adam, Allison Gardner
    and Llinos Medi from A down to B for exactly this.
  - **B** = exactly one qualifying signal (see the list above), plus whatever
    general AI record they have. ControlAI with the PauseAI PM letter is still
    one kind of signal, so it stays B. Signing only the PauseAI letter to
    Google DeepMind does not reach B: it is a C. It isn't a qualifying signal
    either, so it doesn't lift a kill-switch sponsor to A.
  - **C** = no qualifying signal, but the MP has **in some way pushed for
    regulation of AI** (rule set by the reviewer, Oct 2026). Talking about AI
    risks is not enough on its own: the MP must have argued for some form of
    rules, oversight or legal limits on AI. "Regulation" is read broadly — any
    push for binding or state-backed constraints on AI counts. Examples:
    - calling for regulation, a regulator, statutory safeguards, oversight, or
      limits, e.g. a statutory AI regulator, halting AI policing, an
      Accountability for Algorithms Act
    - proposing, sponsoring or backing a bill, amendment or new clause that
      regulates AI (including narrow ones, e.g. on AI chatbots and children,
      deepfake abuse, or AI in employment decisions)
    - pressing a minister to bring forward AI legislation, or criticising the
      Government for delaying it, even as a partisan or jobs-framed point
      (Joy Morrissey: `?`→C)
    - backing an international agreement or rules on AI, short of a
      superintelligence ban (which is a qualifying signal)
    - mentioning loss-of-control risk **and** calling for rules to address it
    - signing only the PauseAI DeepMind letter (a campaign signature demanding
      enforceable accountability for safety commitments — treat as a push for
      regulation)

    **Expect this to be fuzzy, with lots of borderline cases.** Warnings about
    AI risk and calls for regulation often come together. The test is: *did the
    MP ask for AI to be regulated, constrained or overseen — or only describe
    the danger?* A speech that warns about chatbots harming children and ends
    "the Online Safety Act must cover them" is a C. A speech that only warns
    about chatbots harming children is a `?`. When the push is implicit or
    ambiguous (e.g. "the Government must act" with no indication of what
    action), grade `?`, say in the rationale that it is borderline, and quote
    the line so the reviewer can decide.

    **A question is a push only if it asks for a rule.** `Will the government
    legislate / make X mandatory / ban X / give the regulator powers?` is a C.
    `What is the government doing about…`, `Do existing rules adequately
    protect…`, `What did the AISI make of…` or `Will the government press
    <company>…` is a `?`. Reviewers moved nine such C drafts to `?` in October
    2026 (Jessica Toale, Juliet Campbell, Lisa Smart, Joshua Dean, Sarah Bool,
    Blair McDougall, Charlotte Nichols, Neil Coyle, Angus MacDonald). **The
    rule must target AI itself.** A safeguard on a wider category (political
    adverts in general: Jodie Gosling) or a ban on one foreign product for
    security reasons (DeepSeek: Alicia Kearns) is a `?`.
  - **`?` for neutral or mixed engagement, or for risk warnings with no push
    for regulation, not C.** Warning that AI is dangerous or harmful — e.g.
    about chatbots, children, misinformation, weaponisation, loss of control
    or a major AI incident — is a `?` unless the MP also pushed for some form
    of regulation. Reviewers moved 13 drafts
    from C/B/A down to `?` because the engagement they cited didn't take a
    safety-leaning position. That includes:
    - questions about AI *use or adoption*, e.g. in cancer diagnosis, schools
      access, NHS efficiency, SME investment, financial advice, defence AI
      units
    - AI and copyright work on its own, even from a Secretary of State pledging
      copyright legislation (Lisa Nandy: `?`)
    - AI-and-workforce inquiries
    - asking for the National AI Strategy to be updated or for a register of
      automated decision systems
    - speaking in an AI debate without pushing for any regulation
    - a passing remark, in a debate about something else, that criminals now
      use AI, e.g. deepfake CEO-impersonation fraud in a debate on the Serious
      Fraud Office, without arguing for any AI safeguard (David Pinto-Duschinsky:
      `?`, not C). Describing AI misuse is not the same as arguing for making AI
      safer.
    - a record that cuts both ways, e.g. signing an AI treaty while championing
      AI surveillance, or backing the AI Security Institute while preferring
      voluntary rules (Shabana Mahmood, Kanishka Narayan, Martin Wrigley,
      Mark Garnier), or a push for AI rules alongside championing military AI
      targeting or warning against EU-style regulation (Dan Jarvis, Ben
      Obese-Jecty, Ben Spencer: C→`?`). Neutral adoption questions don't make
      a record mixed, though: Tan Dhesi's call for the UK to be "a beacon for
      AI regulation" next to AI growth-zone questions is a C (`?`→C).

    Ask: *did they push for AI to be regulated, or just talk or ask about
    AI?* Only the former is a C.
- **D / E / F** — inadequate engagement with, or active opposition to, effective
  AI-safety governance — the mirror of A–C, and just as evidence-based.
  - **D** = prioritises growth/innovation over safeguards without campaigning
    against them. Examples: a minister championing AI growth zones or making
    the UK an "AI powerhouse"; deferring promised safeguards to focus on
    innovation; preferring "agile, pro-innovation" regulation; a constituent
    reply rejecting a superintelligence ban as stifling innovation;
    crediting the UK's AI lead to being free of the EU's "restrictive AI Act"
    (Mike Wood), a D from a single on-record statement (Oct 2026): still
    chase it for a pattern, but one clear statement is enough for D.
    **Military AI on its own is not a D** (reviewer ruling, Nov 2026).
    Pledging or pushing to use AI, autonomy or drones in defence, e.g. to
    make the Army "10 times more lethal" (John Healey) or to "match the speed"
    of adversaries' AI (Wes Streeting), is adoption, so it is a `?`. It only
    counts towards D–F alongside a statement putting growth ahead of safety
    rules or arguing against them. A neutral question about defence AI stays
    `?` too.
  - **E** = actively works against safety governance. Examples: founding or
    leading a pro-acceleration group while attacking AI rules as red tape (Alan
    Mak); urging cuts to AI regulation (Kemi Badenoch); recommending that
    an existing AI safeguard be scrapped as burdensome, e.g. the GDPR
    human-review rule on automated decisions (Iain Duncan Smith: D→E);
    calling a pause on AI "a betrayal of British talent" (Liz Kendall).
    Reviewers moved four D drafts and one `?` draft up to E, so don't stop at
    D when the MP is *campaigning*. Streamlining drone or uncrewed-systems
    testing rules isn't campaigning against AI safeguards (Fred Thomas was
    drafted E→`?` in Nov 2026, since he proposed a new regulator rather than
    removing one).
  - **F** = clear, vocal dismissal of AI risk and its regulation. Examples:
    framing AI as a race to win and calling a slowdown or pause impossible
    even while acknowledging loss-of-control risk (Danny Kruger); calling AI
    risk hype or "doomerism"; leading against safeguards.
  A D–F needs the same standard of evidence as an A–C: cite the vote, the quote,
  the record. Never infer opposition from silence — that is a `?`. A merely
  light-touch preference alongside some safety-positive acts is a mixed `?`,
  not a D.
- **`?`** ("Not Scored") — **the default when there is simply not enough public
  information to grade them**, or when what exists is neutral or mixed (see
  above). This keeps the seat effectively *unscored* rather than judging them;
  it does not imply anything negative.
- **DNR** ("Did Not Respond") — **reserved for after ASVA has actually contacted
  the MP and they have not replied.** Do **not** assign DNR from research alone
  — a thin public record is a `?`, not a DNR. Only use DNR when the task
  explicitly tells you an MP was contacted and did not respond.

When uncertain between two grades, pick the more conservative (lower-confidence)
one and say so in the rationale — the human reviewer makes the final call. A
lack of evidence is a `?`, never a low letter grade. **But do not let "be
conservative" flatten a well-evidenced strong record:** if a qualifying
signatory has clear, **x-risk-specific** active governance work (see the
x-risk rule above), grade the **A** — under-grading a genuine champion to B
is as much an error as over-grading. **The same holds at the bottom of the
scale:** don't soften a well-evidenced anti-regulation record up to a `?` or C —
a documented D/E/F is as important to record as an A. And when **refreshing an already-scored
seat, never propose a grade below its current live grade unless you have specific
new evidence that justifies the drop** — a thinner search this run is not a reason
to downgrade. **The exception is when the existing grade doesn't fit the
current rubric.** If the live grade's own bullets and sources don't support it
under the rubric above, that mismatch *is* the specific reason needed to
correct it. Examples: an A resting on non-x-risk work; a B with no qualifying
signal; a C resting only on neutral AI questions, or (since the Oct 2026 C rule) a C
resting only on risk warnings with no push for regulation. Reviewers moved Adam Dance and
Luke Charters from B to `?`, and James Cartlidge from C to `?`, after the drafts
had kept the old grade "rather than downgrading". Correct it
— re-grade it down to what the existing record actually supports and say so
plainly in the rationale ("previously graded under a looser rubric — the
record shows X, which supports C, not A"), rather than leaving a stale
over-grade in place by default.

### 4. Build the batch payload
For each MP produce:
```json
{
  "constituency": "<exactly as returned by the queue>",
  "mp_name": "<as returned by the queue>",
  "party": "<as returned, or corrected if clearly wrong>",
  "recommended_grade": "A|B|C|?|DNR|D|E|F",
  "rationale": "<why this grade: aim for under 500 characters, at most 1,000 (ingest cuts anything longer)>",
  "bullets": ["<one concrete finding — see Bullets>", "... aim for 2–3, at most 4"],
  "sources": [{ "title": "<source-type wording — see Source style>", "url": "https://..." }]
  // at most 4, hard cap — same limit as bullets. One source per distinct fact
  // you relied on where the 4 slots allow; the two campaign list URLs usually
  // claim 2 of them (see the ControlAI-proof rule). Never leave a
  // rationale/bullet claim unsourced if a slot can still cover it.
}
```
Keep `constituency` byte-identical to the queue value — it is the key the review
and build steps match on.

**Bullets — aim for 2–3, never more than 4.** Reviewers cut drafts from an
average of 3.7 bullets to 2.8. Of the reviewed cards, 93 ended with 3 bullets,
61 with 2 and 21 with 4. The usual shapes are:
- **A** — the signatures the MP has (Sobel letter first), and at most one
  concrete action. No lone `Not a … signatory` line (see above). Give
  separate proposals separate bullets: the reviewer split Ed Davey's treaty
  and international-agency proposals into two.
- **B** — the signature line, one concrete AI action if there is one, and
  `Not a PauseAI campaign signatory` when that's the mixed case.
- **C** — one or two concrete pushes for regulation, then the campaign line
  last.
- **`?`** — what little exists (or `No public statements on AI safety found`),
  then the campaign line.
- **D–F** — two or three concrete opposition findings, with no campaign line.

**Order:** positive or substantive findings first, and the `Not a … signatory`
line **last**.

**Describe one specific act concretely. Don't summarise or inflate.** This is
the biggest style change reviewers make. They replace abstract or aggregate
bullets with a plain description of the single most telling thing the MP said
or did. These bullets run longer than the old 3–8-word chips, at about 6–15
words. Lead with a verb: `Asked if/whether…`, `Called for…`, `Warned…`,
`Signed…`, `Pushes…`. Real reviewer rewrites:
- `24 written questions on AI issues` + `Sustained AI oversight questioning
  since 2024` → `Asked if the government was removing limits on AI use to
  resist cyber attacks`
- `Chaired Treasury Committee AI inquiry` + `Report warned of serious AI harm`
  → `Commented that the UK's financial system was not prepared for a major AI
  incident`
- `Warned of AGI risk to democracy` → `Spoke about AI driving misinformation`
  (the draft overstated what was said)
- `Led repeated AI safety debates` → `Spoke of the importance of trust for AI
  to be used`
- `~30-question AI oversight WQ campaign` → `Asked if government had a public
  register of automated decision-making systems`
- `Questioned AI data centres and copyright` → `Asked how local communities
  would benefit from data centres`

Never let a bullet claim more than its source shows. Leading, championing,
"sustained campaigns" and "AGI risk" all need to be literally in the source.
Reviewers consistently scaled such claims back down.

**Cut filler on graded cards.** Leave out bullets such as `Limited further AI
activity found`, `No verified further AI governance activity`, `No AI-related
posts found on X` (never use this one, even on `?`; see the X check), `First-term MP, limited record`, and bare roles like `On
Science and Technology Committee` or `Lib Dem spokesperson on AI`. Reviewers
deleted them. Absence bullets belong only on `?` cards. Uncertainty and "a
reviewer could go X" notes go in `rationale`, never in `bullets`.

Good (taken from reviewed cards):
`Signed letter to PM asking for ban on superintelligent AI and international
agreement for the same` · `Signed the ControlAI
campaign statement` · `Asked if the government would make it mandatory for
developers to prevent AI-generated CSAM` · `Pressed the government to assess if
mandatory tests of powerful AI would reduce the danger to the public` ·
`Warned AI chatbots are 'terribly dangerous for our children' and called
for regulating them now` · `Called for
statutory AI regulator` · `Agreed with proposed international ban on
superintelligence` · `Co-signed AI 'kill switch' amendment` · `Views a pause
on AI as a betrayal of British talent and interests` · `Backs removal of
'burdensome' regulations around uncrewed systems` · `Replied to request to
prevent superintelligent AI by raising concerns of stifling innovation` ·
`Founded pro-acceleration parliamentary group` · `No public statements on AI
safety found` · `Not a ControlAI or PauseAI signatory`

For a `?` ("Not Scored") draft, keep bullets factual about the *absence* of a
record (e.g. `No public statements on AI safety found`, `No AI-related written
questions tabled`, `Not a ControlAI or PauseAI signatory`). If there's a
neutral AI item, state it plainly instead, e.g. `Asked about AI in cancer
diagnosis`. Only use a "did not respond" style bullet once the task tells you
ASVA has actually contacted the MP. That is the DNR case, not research alone.

**Always give a `?` card a record link, never just the signatory lists.** A `?`
means "nothing substantive found", so the reader needs a way to check that for
themselves. Every `?` draft must cite the MP's own parliamentary record.
Resolve them with `members-api.parliament.uk` and cite
`https://members.parliament.uk/member/<id>/writtenquestions` (title
`Parliamentary profile on parliament.uk`), the form reviewers use. Use their
`theyworkforyou.com` record instead if it better shows the (lack of) AI
footprint. **Only `?` cards get the profile link.** On a graded card, a
specific source replaces it, and reviewers removed it.

**Source style — name the source *type*, not the headline.** The house style
(see the confirmed ratings for Iqbal Mohamed and Alex Sobel) is a short `title`
that tells the reader *what kind of source it is and who it's by* — never a
pasted article headline and never a bare domain. Keep it to a few words, no
trailing full stop. The pattern is `<source-type> [by MP | in <Outlet>]`:

- MP's own writing → `Article by MP`
- MP's website / press release → `Article on MP's website`
- A named news/press outlet → `Article in <Outlet>` (e.g. `Article in the Guardian`,
  `Article in Portsmouth News`)
- A social post → `Post on X by MP` (or `… by <author>` if not the MP)
- Hansard → `Hansard (record of MP's words in Parliament)` — link the **exact
  contribution** (the `#contribution-<ExtId>` deep link), so the reader lands on
  the words, not the top of a long debate
- A parliamentary bill / amendment → `Bill sponsored by MP` / `Amendment tabled by MP`
- Voting/record trackers → `Record on TheyWorkForYou` · `Record on Parallel Parliament`
- The ControlAI campaign → `Listed in ControlAI Campaign Statement` when signed,
  or `ControlAI Campaign Statement signatory list` when citing it as proof the
  MP is *not* listed
- A PauseAI politician open letter — name whichever letter you actually checked
  and cite its page. For the current pauseai.uk campaign (the letter to the
  Prime Minister) the reader-facing page is `https://pauseai.uk/campaigns` →
  `Signed PauseAI letter to the Prime Minister` when signed, or `PauseAI letter
  to the Prime Minister signatory list` when citing it as proof the MP is *not*
  listed. For the earlier DeepMind letter use `https://pauseai.uk/campaigns/dear-sir-demis-2025`
  → `Signed PauseAI letter to Google DeepMind` / `PauseAI letter to Google
  DeepMind signatory list`. (Cite the `/campaigns` page, not the raw
  `/api/signatories` endpoint, so a human reviewer can open it.) **Only cite
  the DeepMind list when the MP signed it.** To show absence, use the
  `/campaigns` page alone. Reviewers removed the DeepMind list from most cards
  where it was there only as proof of absence.
- Cite the human-readable page, never an API URL. For example, use a
  `questions-statements.parliament.uk/written-questions/detail/…` page, not
  `questions-statements-api…`.
- The Sobel letter to the PM → `Letter from MPs to PM on X` linking
  `https://x.com/alexsobel/status/2098448859659718955` (see the roster file).
  Use it only for a signatory, never as proof of absence. For Sobel's own
  bill, use `Bill sponsored by MP` (`bills.parliament.uk/bills/4288`).
- A constituent's forwarded reply from the repo's `evidence/` folder →
  `Email between constituent and MP`
- A committee / inquiry / APPG **action** (never bare membership — see the
  membership rule above) → `<Committee> evidence` / `APPG inquiry evidence`

Match the wording to the actual URL (an `x.com` link is a `Post on X`, a
`labourlist.org` piece the MP wrote is an `Article by MP`). Do **not** reuse the
outlet's headline as the title, e.g. don't write
`ConservativeHome: Only the Conservatives can turn Britain into a science and
technology superpower` — write `Article in ConservativeHome`.

**Source order:** the evidence behind the substantive bullets first, then
the campaign lists. **D–F cards cite no campaign lists.**

**How many sources — capped at 4, same as bullets, and 4 should be the
exception.** Reviewed cards most often end with 3 (97 of 175). List a distinct source for *each* fact the rationale/bullets lean
on, not just the strongest one: if you cite a committee role, a signature and
a quote, that is three separate entries. Land on 3 as the normal case; only
reach the 4th slot when it's genuinely earned — either the record won't
condense to 3 distinct facts, or there really are 4 separate, individually
interesting findings each with its own direct link. **Never add a 4th source
just to fill the slot.** A generic overview/profile page, a duplicate angle on
a fact another source already covers, or anything not specifically backing a
grade-relevant claim does not merit the 4th slot — leave it at 3. When a
single URL covers several facts, one entry is fine, which helps stay under the
cap. Within the cap, over-including a genuinely distinct, relevant source is
still the preferred error versus under-including: the reviewer removes a
surplus source in one click, whereas a missing one costs them a hunt — but
once 4 is reached (or 3 genuinely covers it), stop, and let any further fact
ride on the rationale text alone rather than padding with a weak link. Even
the thinnest card carries more than one source: a pure signatory B still
cites the list it's on, and a `?` carries the campaign signatory-list URLs
**plus** the MP's parliamentary-record link (see the `?` rule above). It never
carries the signatory lists alone.

### 5. Post the batch for review
```
POST {ASVA_SITE_ORIGIN}/api/recommendations/ingest
Authorization: Bearer {ASVA_AGENT_SECRET}
Content-Type: application/json

{ "recommendations": [ ...the batch... ] }
```
Include `"model"` on each item if you can (which model drafted it). The response
returns `{ ingested, skipped }`. Report any `skipped` entries (usually an invalid
grade or missing field) so they can be re-run.

### 6. Report and offer the next batch
Tell the user: how many were drafted, how many remain in the backlog, and that
the drafts are waiting at `/goldenpath.html` for Confirm/Reject. Offer to run the next
batch if allowance remains, or suggest scheduling the next run after their
allowance resets.

If any wanted fetches were blocked this run, add a **"Suggested access for
future sweeps"** line listing those domains (deduplicated), so the user can add
them to the environment's egress allowlist before the next batch.

## Example (one MP, curl)

```bash
curl -s "$ASVA_SITE_ORIGIN/api/research/queue?limit=30" \
  -H "Authorization: Bearer $ASVA_AGENT_SECRET"

# ...research each MP with web search, assemble batch.json...

curl -s -X POST "$ASVA_SITE_ORIGIN/api/recommendations/ingest" \
  -H "Authorization: Bearer $ASVA_AGENT_SECRET" \
  -H "Content-Type: application/json" \
  --data @batch.json
```

## Weekly scheduled run (Wednesday 21:00 to Thursday 12:00 UK)
A scheduled task starts a fresh session every Wednesday at 20:56 UK time and
runs this skill **unattended**. It fires again every hour, on the hour's :56,
up to Thursday 10:56. Each firing has its own allowance of about 200 web
searches, which a full-depth firing spends on 20 to 40 seats, so the work
carries on firing after firing, and after any usage-limit stop.

**Target: 325 seats looked at by Thursday 12:00 UK**, half the House, so every
MP is looked at at least once a fortnight. Don't cut search depth to reach it:
every seat still gets the full research this skill describes. Missing the
target is fine; it is a log, not a gate. A seat counts as looked at once it is
drafted (ingest) or marked checked (`POST /api/research/checked`). Read the
tally with
`GET /api/research/progress?since=<run start>&target=325` (agent secret),
where the run start is this week's Wednesday 21:00 UK in UTC (20:00Z in
winter, 19:00Z in summer). It returns `{ total_mps, looked_at_since,
target_met, checked_in_window, not_in_window, never_checked, oldest }`; the
window is 14 days. Put `looked_at_since/325` in every heartbeat note. Each later firing first checks
whether a pending draft was posted in the last 30 minutes. If one was, another
run is still working and it exits straight away. It also reads the latest
heartbeat (`GET /api/research/heartbeat`, agent secret; returns
`{ heartbeats: [{ state, note, session_url, created_at }] }`, newest first): a
newest heartbeat less than 30 minutes old with `state: "running"` also means
another run is active.

**Repo files in an unattended run.** The scheduled session has no copy of the
repo. Download the helper scripts this skill uses
(`scripts/check-roster-consistency.py`, `scripts/hansard-ai-since.py`) and
any other repo file it names from the live site. The site hides `/.claude/`,
`/scripts/`, `/lib/`, `/docs/` and other internal folders from the public,
so send the agent secret with every such download:

```
curl -s "$ASVA_SITE_ORIGIN/scripts/check-roster-consistency.py?v=$(date +%s)" \
  -H "Authorization: Bearer $ASVA_AGENT_SECRET" -o scripts/check-roster-consistency.py
```

If a download starts with `<!doctype` or `<html`, the site sent its homepage
instead of the file: the secret was refused or the route is broken. Don't
run it. Note the failure in the report, and carry on without that script
where the skill allows (for example, doing the whole-House Hansard search by
hand). `/evidence/` and `/data.json` are public and need no secret.

Each run:
0. **Posts a heartbeat, then runs the whole-site roster check before touching
   the queue.**
   - **Heartbeat.** `POST /api/research/heartbeat` with
     `{state:"running", note, session_url}` at the start, after each batch,
     and when it stops (`state:"stopped"`, note = the stop reason;
     `session_url` is optional). That way a firing that stalls or exits early
     still leaves a record. A failed heartbeat call never stops the run: it's a
     record, not a gate.
   - **Signatory rebuild.** `POST /api/signatories/rebuild` (agent secret). It
     refreshes the stored ControlAI/PauseAI lists ingest checks drafts
     against, and returns `{ counts, changes, unresolved }`. The weekly rebuild
     runs from GitHub, which can start late, so do this every run. If it
     fails, carry on.
   - **Roster check.** Run
     `python3 -I scripts/check-roster-consistency.py`. It downloads the live
     ControlAI page, the Sobel letter PDF, the PauseAI PM-letter JSON, the
     DeepMind letter roster and the kill-switch amendment sponsors. It then
     compares every live card (`/api/current-ratings`) and pending draft
     against them, and lists:
     - cards whose grade doesn't match the rubric table for the MP's
       signatures;
     - cards missing a signature bullet the MP has;
     - pending drafts whose campaign line contradicts a live roster (the
       stored snapshot is out of date);
     - `untracked_edms`: early day motions on AI that mention
       superintelligence, extinction, loss of control, a pause, a ban or a
       treaty, which aren't yet in the script's tracked list.

     The script also reads the sponsors of every **tracked x-risk EDM**
     (`TRACKED_EDMS` in the script) and treats a signature like a ControlAI
     one: the grade table expects B for the EDM alone and A with any other
     qualifying signal, and a card missing the EDM bullet is listed.

     **x-risk early day motions — every run.** EDMs collect signatures for
     months, and new ones are tabled without notice. So, every run:
     - Signers of a tracked EDM come through as mismatches above: draft them
       like any other mismatch. Bullet, in the reviewer's wording:
       `Co-sponsored EDM calling for a global treaty to pause development of
       superintelligent AI` (adapt to the motion's ask). Source: `Early day
       motion sponsored by MP` linking
       `https://edm.parliament.uk/early-day-motion/<Id>`. The script checks
       for that link, so always cite it.
     - For each motion under `untracked_edms`, read its text. If it
       **explicitly backs a ban, pause or treaty on superintelligent AI** (or
       otherwise names extinction-level or loss-of-control risk and asks for
       action on it), treat it as a qualifying signal: draft its sponsors
       using the table above, marking the rationale ⚑ so the reviewer confirms
       the motion qualifies. Report it under **"New x-risk EDMs to add to the
       tracked list"** with its UIN, title, link and verdict, so a person adds
       its Id to `TRACKED_EDMS` (or `REJECTED_EDMS` if it doesn't qualify).
       The run itself never edits the script.
     - A motion that only asks for AI rules short of that (e.g. on deepfakes
       or chatbots) is a push for regulation: a C-level signal for an MP with
       nothing stronger. Report it as "doesn't qualify" so it can go in
       `REJECTED_EDMS`.

     Draft every mismatched card that has no pending draft, as the run's
     first batch, before using the queue. These are the biggest grade
     errors, and they often sit outside the 100 seats the queue returns.
1. Works in **batches of 10**, one after another in the same session. For each
   batch, pick the queue mode in this order:
   - `?limit=10&redraft=1&before=2026-10-19T21:00:00Z` while it still returns
     seats. This redoes drafts written before the October 2026 recalibration.
   - Then plain `?limit=10`: unscored seats first (new MPs at the front), then
     the refresh pass.

   Research, build and ingest each batch exactly as in the steps above.
   **Every reviewed seat gets its own news and X search** (see
   "Human-reviewed seats" in step 1), not only the shared roster and Hansard
   checks. Expect a batch of 10 reviewed seats to take several minutes. If a
   batch finishes in under a minute, the per-seat searches were skipped:
   redo that batch before marking any of its seats checked.
   **For a human-reviewed seat with nothing new, don't ingest. Mark it
   checked instead:** `POST /api/research/checked` with
   `{constituencies:[…]}`. That sets `last_checked_at`, and the refresh queue
   puts the least-recently-checked seats first. Without this call the queue
   keeps returning the same seats and the run can't move forward.
   **After each ingest, check for signatory conflicts.** Ingest checks
   campaign lines against a stored ControlAI/PauseAI list, which is only as
   fresh as its last rebuild. When your line says the opposite, ingest keeps
   your wording and flags it: the ingest response lists
   `signatory_conflicts: [{ constituency, mp_name, conflicts: [{ campaign,
   draft_says, snapshot_says, snapshot_date }] }]`, and the same `conflicts`
   array is stored as `signatory_conflict` on the draft (visible in
   `/api/recommendations/export`). For each one, re-check the live roster.
   If you were right, call `POST /api/signatories/rebuild` and re-ingest the
   seat, which clears the flag. If it still appears, report it under
   **"Signatory list out of date"**, naming the MP and what the live roster
   shows.
2. **Stops** at the first of:
   - the queue returning no seats in either mode
   - **the first 12:00 UK after the run started.** At the start, record the
     deadline:
     `DEADLINE=$(TZ=Europe/London date -d "$( [ $(TZ=Europe/London date +%H) -lt 12 ] && echo today || echo tomorrow ) 12:00" +%s)`.
     Before each batch, stop if `$(date +%s)` ≥ `$DEADLINE`. A Wednesday 20:56
     start, or any Thursday-morning firing, stops at noon on Thursday. A start after noon (a manual run) gets until
     noon the next day, rather than stopping straight away.
   - a usage-limit or allowance error
   - an endpoint failure (401 or 5xx) that a single retry doesn't fix
3. Never asks questions, because nobody is watching. If a grade is genuinely
   borderline, mark the rationale with ⚑ and keep going.
4. Ends with a short report covering:
   - batches run and seats drafted, grouped by grade
   - reviewed seats searched (news and X) and found still current, and any
     left unchecked because their searches couldn't run
   - what stopped the run
   - progress against the target: `looked_at_since` of 325 this week, and
     `not_in_window` (seats not looked at in the last 14 days)
   - what remains in the queue
   - any ⚑ borderline cards
   - any new Sobel-letter or ControlAI signatories found that make live cards
     out of date
   - new signers of a tracked x-risk EDM, and "New x-risk EDMs to add to the
     tracked list" (or "No new x-risk EDMs found")
   - "Suggested access for future sweeps", if any fetches were blocked

   The reviewer reads this report in the session and checks the drafts at
   `/goldenpath.html`.

It never edits the skill, the code or live ratings. It only ingests drafts.

## Scheduling (optional)
To run automatically "just after the allowance resets", the user can schedule a
recurring Claude Code session (e.g. the `/loop` skill or a Routine) that invokes
this skill weekly. Each firing does one batch on the subscription allowance — no
Anthropic API key and no metered API billing are involved.

## Learning from human reviews (maintenance, not a research run)
When asked to update this skill from reviewed results, pull the reviewer's
decisions side by side with the drafts they started from:
```
GET {ASVA_SITE_ORIGIN}/api/ratings/review-diffs[?changed=1]
Authorization: Bearer {ASVA_AGENT_SECRET}
```
Each item has `draft` (Claude's grade/rationale/bullets/sources), `final` (what
the reviewer saved) and `diff` (grade change, bullets/sources added and removed);
`summary` counts them. Look for **repeated** patterns — grades moved the same way
for the same kind of evidence, bullets reworded to a consistent style, a source
type always added or always removed — and propose rule edits to this file citing
the cases behind each. Treat cards confirmed unchanged as evidence a rule works.
Ignore one-offs, and discount diffs on rows with `signatory_fixed_at` set or a
non-`manual`/`agent-confirmed` `updated_by`, since automated passes edit those.
Show the proposed edits to the user before committing them.
When a calibration is applied, consider moving `RUBRIC_CALIBRATED_AT` in
`lib/ratings.js` forward too, once the weekly run has redrafted the older
pending drafts. The review page refuses to confirm drafts created before it
unless the reviewer clicks through a warning.

*Last calibrated 2026-11-01 against 400 reviewed current-rules drafts (drafted
19–31 Oct, reviewed 19–31 Oct 2026): 374 (94%) kept their grade and 365 (91%)
were untouched. `?` was very stable (289/293 kept); C was the weak band (20 of
80 moved to `?`). Only 2 D–F drafts had been reviewed. The question-vs-push,
mixed-record, single-statement D and DeepSeek/adverts rules come from this
pass. Previous calibration: 2026-10-19, 175 cards. Next time, compare reviews
of drafts created after 2026-11-01 against these rules.*

*Updated 2026-10-29 after the first all-reviewed refresh run: added the X search
method (extended search, no `site:`), the whole-House Hansard method, the
whole-site roster check, "mark checked" for unchanged reviewed seats, the
source-link tidy rule and the run heartbeat. The server side (mark checked,
heartbeat, signatory rebuild and conflict flags) shipped the same week; see
`docs/mp-rating-agent.md`.*

## Guardrails
- This skill only ever writes **drafts**. Nothing reaches the public scorecard
  until a human confirms it on the review page.
- If you cannot reach the endpoints (401 → wrong/blank secret; 5xx → server), stop
  and report; do not fabricate a "done" result.
- Do not delete or modify existing confirmed ratings.
