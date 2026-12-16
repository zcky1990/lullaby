# Automation: Auto-Build on In Progress

Bagah ke [indeks dokumentasi](README.md).

## What it does

Three toggles under **Global Settings** → **Automation**. All of them default to **off**.

| Toggle                                   | Trigger                                | Effect                                                                                             |
| ---------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Auto-build on In Progress**            | ticket dragged **To Do → In Progress** | opens Chat sidebar, starts a new **Build** session with the ticket key + summary + description     |
| **Move the ticket after Build + Review** | Build finished **and** Review accepted | moves the ticket **In Progress → Test** (or straight to **Done** when the ticket has no test step) |
| **Open a PR after Review**               | Build finished **and** Review accepted | creates a PR for the active branch (PROD-4) and appends `PR: <url>` to the ticket description      |

File writes from the agent still go through the **Review** tab; the status move only happens once
that review is settled.

## How to enable

1. Open **Global Settings** → **Automation**
2. Toggle **Auto-build on In Progress** to **Aktif**
3. Ensure at least one **LLM Provider** is configured (Global Settings → LLM Providers)
4. Open a project with a workspace path set
5. Optional: enable the follow-up toggles (needs a GitHub integration for PR creation)

## Trigger rules

| Condition                                          | Result                               |
| -------------------------------------------------- | ------------------------------------ |
| Setting off                                        | No auto chat                         |
| Move is not To Do → In Progress                    | No auto chat                         |
| No LLM provider                                    | No auto chat                         |
| Chat already sending / waiting for Review approval | Event ignored (no double run)        |
| Ticket description unavailable                     | Prompt still runs with key + summary |

Column matching uses the same canonical Kanban rules as the board (e.g. `Doing` / `In Development`
count as In Progress; `Open` / `ToDo` count as To Do).

## Status move after Build + Review (PROD-5)

How a run is linked to a ticket: the auto-build prompt starts with `Kerjakan tiket <KEY>: <summary>`
(`buildAutoBuildPrompt`), and the server reads the key back from the first user turn
(`ticketKeyFromPrompt`). A manual chat whose first line has the same shape therefore triggers the
same automation; other chats are ignored.

Decision matrix (`decideAutoTransition` in `src/tickets/status.ts`):

| Setting | Mode  | Review                         | Current status             | Action                          |
| ------- | ----- | ------------------------------ | -------------------------- | ------------------------------- |
| off     | any   | any                            | any                        | none (`setting_off`)            |
| on      | plan  | any                            | any                        | none (`not_build`)              |
| on      | build | run cancelled                  | any                        | none (`run_cancelled`)          |
| on      | build | pending / `pendingChanges > 0` | any                        | none (`review_pending`)         |
| on      | build | rejected (a hunk was rejected) | any                        | none (`review_rejected`)        |
| on      | build | accepted                       | anything but In Progress   | none (`status_not_in_progress`) |
| on      | build | accepted                       | In Progress, has test step | **In Progress → Test**          |
| on      | build | accepted                       | In Progress, no test step  | **In Progress → Done**          |

“No test step” = the ticket has a label `no-test` / `skip-test` / `tanpa-test`, or its description
mentions `no test` / `skip test` / `tanpa test` / `tidak perlu test` (`hasTestStep`).

Guards in short: never transition when the run was cancelled, when Review still has undecided hunks,
when Review was rejected, or when the ticket already left **In Progress** (idempotent — safe if the
automation hook fires twice).

Every move is recorded as
`record("ticket.transitioned", { projectId, key, ticketId, from, to, trigger: "auto_build", remote })`
so it shows up in the timeline / Activity feed (PROD-1). Synced tickets (Jira/ClickUp) also get a
best-effort remote transition with the same target status.

### PR after Review (`autoOpenPrAfterReview`)

After an accepted Build review the server creates a PR for the project workspace:

- needs the project **GitHub** integration (token + org/repo, org/repo may fall back to
  `project.github_repo`), a git workspace, and a current branch different from `defaultBranch`
- title/body come from the ticket key + title + description (no extra LLM call)
- the PR URL is appended to the local ticket description as `PR: <url>` (idempotent)
- the PR step is skipped silently (logged at debug level) when the setup is incomplete

## Prompt shape

```text
Kerjakan tiket PROJ-1: Short title

Optional description body…

Implementasikan perubahan di workspace project ini. Jelaskan singkat apa yang kamu ubah.
```

## API

| Method | Path                       | Body / response                                                                                                     |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/settings/automation` | `{ "autoBuildOnInProgress": boolean, "autoTransitionAfterBuild": boolean, "autoOpenPrAfterReview": boolean }`       |
| `PUT`  | `/api/settings/automation` | same shape, all fields optional; omitted `autoTransitionAfterBuild` / `autoOpenPrAfterReview` keep the stored value |

Stored in `app_settings` under `auto_build_on_in_progress`, `auto_transition_after_build`, and
`auto_open_pr_after_review` (`"true"` / `"false"`).

## Out of scope (v1)

- Auto-accepting Review hunks
- Trigger from the ticket detail status dropdown (Kanban drag only)
- Choosing the PR base branch / drafting PRs from automation (uses the integration `defaultBranch`)

## Code map

- Settings: `src/server/routes/settings.ts`, `src/server/automation.ts` (`readAutomationSettings` /
  `writeAutomationSettings`), `src/config/schema.ts` (`AutomationSettingsInput`)
- Status helpers + decision matrix: `src/tickets/status.ts` (`canonicalTicketColumn`, `hasTestStep`,
  `reviewOutcomeOf`, `decideAutoTransition`, `ticketKeyForRun`)
- Executor (transition + PR + events): `src/server/automation.ts`
- Hooks: `src/server/chat/agent.ts` (`finishRun`), `src/server/chat/review.ts` (`settle`,
  `decideChatChange`, `decideAllChatChanges`)
- Client event: `web/src/lib/auto-build-events.ts`
- UI: `web/src/components/AutomationSettings.tsx`
- Trigger: `web/src/App.tsx` (`moveTicket`)
- Chat start: `web/src/components/ChatSidebar.tsx`
- Tests: `test/automation-status.test.ts`
