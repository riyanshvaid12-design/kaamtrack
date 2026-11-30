# KaamTrack — Architecture Audit

_Audited: 29 Nov 2026, against the target "voice-to-agentic back office for saree/handloom units". Read-only review of all of `src/` (screens, components, lib, data), `package.json`, `vite.config.js`, `index.html`. No feature code was changed._

**Grading:** ✅ Done (truly implemented and exercised) · 🟡 Partial (exists but incomplete, or only for one role) · ❌ Missing.
**Scoring:** ✅ = 1, 🟡 = ½, ❌ = 0.

> **Testing caveat:** the voice path has been tested end to end in headless Chrome with a scripted stand-in for `SpeechRecognition`, which mimics interim results, Chrome ending sessions on its own, errors and permission denial. **It has not been verified with a real microphone on a real device.** Everything below marked ✅ for voice carries that caveat.

---

## Summary

| Scope | Items | Score | % done |
|---|---|---|---|
| **(a) 30 Nov demo slice** | 8 | 4 / 8 | **50 %** |
| **(b) Full architecture** (6 pipeline layers + 16 agents + 8 checkpoints) | 30 | 12 / 30 | **40 %** |
| — Pipeline layers | 6 | 3.5 / 6 | 58 % |
| — Agents | 16 | 4 / 16 | 25 % |
| — Checkpoint rules | 8 | 4.5 / 8 | 56 % |

**In one paragraph:** the floor loop is solid for a single role. A worker speaks one natural sentence, it is parsed, validated, read back, saved on "हाँ" to an append-only ledger, and every owner sheet is recomputed from that ledger. Handover confirmation, disputes, duplicates and voice corrections all work. The system is **not yet agentic**:
- there is no intent router beyond three floor intents;
- the owner cannot speak to it at all;
- there is no approval gateway or draft state;
- there is no order entity (customer / due date);
- data lives in one browser's `localStorage`, so a worker phone and an owner laptop **cannot share data**;
- there is no Docker, server or README.

---

## 1) The 6-layer pipeline

| Layer | Grade | Evidence | Gap |
|---|---|---|---|
| **Speak** | 🟡 | `lib/voice.js` → `ensureMicPermission`, `listen` (continuous, interim results, auto-restart, 2.5 s silence, Done); `components/worker/Keypad.jsx` fallback; used only by `screens/ReportScreen.jsx` via `lib/reportSession.js` | Voice exists **only for workers**. No owner or manager voice entry anywhere (`speak`/`listen` are only called from `reportSession.js`). |
| **Understand** | 🟡 | `lib/parse.js` → `parseReport` (rule-based, any word order, completion verbs), `parseYesNo`; `lib/numbers.js` → `findNumbers` (Hindi/Hinglish/English number words, डेढ़/साढ़े/सवा); browser STT, no key | **No intent router.** `parseReport` only distinguishes `work` / `receive` / `reversal` inside the floor domain. Nothing routes a sentence to order, store, wages or owner-query agents. |
| **Check** | ✅ | `lib/validate.js` → `validateWork`, `validateReceive`, `validateReversal`, `findDuplicate`; `lib/reportSession.js` → `evaluate` (one combined follow-up only for essentials), `handleAnswer` (read-back → "हाँ"/"नहीं") | Floor only, since no other agents exist to check. |
| **Record** | 🟡 | `lib/store.jsx` → `appendEvents`/`stamp` (id, ts, device, deviceId, raw sentence, confirmed values, name snapshots); reducer has `APPEND` only for the ledger; corrections are `type:'reversal'` events (`validate.js` → `effectiveEvents`) | Only floor events are ledgered. **Sales/purchase rows are mutable and deletable** (`ROW_UPDATE`, `ROW_REMOVE`), and **setup changes** (products, stages, rates, workers) are edited in place with no history. The `RESET` demo action wipes the ledger. |
| **Update** | 🟡 | All sheets recomputed from the ledger on render (`lib/sheets.js` → `flowSheet`, `stockSheet`, `workerSheet`, `stageSheet`, `kpis`); alerts → `disputeNotes`, `bottleneckNotes`, `reconcileNotes`; cross-tab sync → `store.jsx` `storage` listener + `HYDRATE` | **No approval gateway**: nothing is ever a draft waiting for the owner. Watchers only run when a screen renders; there are no push/background alerts. Sync is same-browser only. |
| **Show** | 🟡 | Owner shell + live sheets (`components/shell/OwnerShell.jsx`, `screens/owner/*`); CSV per table (`components/ui/DataTable.jsx` → `exportCsv`, `lib/sheets.js` → `toCsv`, `downloadCsv`, UTF-8 BOM) | Owner updates are live only if the owner is in the **same browser**. **No spoken answers** to the owner, **no evening summary**. Export is CSV per table in **our** column layout, not the owner's sheet layout, and there is no multi-sheet `.xlsx`. |

---

## 2) The agents

| # | Agent | Grade | Evidence | Gap |
|---|---|---|---|---|
| B1 | Order desk | ❌ | Only a manual setup table: `screens/owner/setup/ProductsSetup.jsx` (design name, code, target qty, stages) | No order entity (customer, due date, qty per order); "order" = one target per product. No voice creation, stage-quantity plan or deadline back-calculation. |
| B2 | Floor | ✅ | `reportSession.js` (natural sentence → read-back → save); handover `validate.js` → `pendingBatches`, `settleReceipt`; worker tally `TodayGrid`; WIP board `StageBoard` (`flowSheet`); rejects + reason on `work` events | Defects are stored but there is no dedicated defect-log view (they show only in the Audit and today grids). |
| B3 | Job-work | ❌ | — | Roadmap. |
| B4 | Karigar / home worker | ❌ | — | Roadmap. No piece-rate credit balance or own-balance view. |
| B5 | Store | 🟡 | Finished stock = finished − sold (`sheets.js` → `stockSummaryRows`); manual purchases sheet (`screens/owner/EnteredSheetPage.jsx`) | No raw-material stock, no stock in/out ledger, no reorder alert, no yarn-per-saree. |
| B6 | Sales / dispatch | 🟡 | Manual sales register reduces finished stock (`EnteredSheetPage` kind `sales` → `stockSummaryRows.sold`) | No invoice draft, e-way reminder or voice. Rows are editable and deletable (not ledgered). |
| B7 | Returns | ❌ | — | Roadmap. "Returned" is not part of any calculation. |
| B8 | Munim / bookkeeping | ❌ | — | Roadmap. |
| B9 | Collections | ❌ | — | Roadmap. |
| B10 | Wages | 🟡 | `sheets.js` → `workerSheet` (good × stage rate, date presets); rates in `ProductsSetup` | **No DRAFT/approved state**, no advances, no minimum-wage check, no payslip read-aloud. Workers cannot see or hear their own wages. |
| B11 | Quality | 🟡 | Rejected counts per stage (`flowSheet`) and per worker (`workerSheet`); reasons recorded (`parse.js` reason extraction, keypad `REJECT_REASONS`) | No reject %, no top-defects report, no "seconds" stock, no quality alerts. |
| B12 | Machine | ❌ | — | Roadmap. |
| B13 | Owner briefing | ❌ | Closest: text alerts on the dashboard (`DashboardPage` → `Alerts`) | Owner cannot ask anything by voice. No spoken answers, no evening summary. "Sharma ka order kahan hai?" is impossible because there is neither a customer/order entity nor an owner query parser. |
| B14 | Audit | 🟡 | `validate.js` → `reconcile` (order = waiting + in handover + rejected + disputed + finished, ✓ per design); `screens/owner/AuditPage.jsx` → `auditSheet` (every event, ref, reversal status, raw sentence, device) | The identity stops at "finished". **Sold and returned are not part of it**, and there is no order-close rule. No monthly pack. You can't drill from a sheet number to its ledger rows. |
| B15 | Compliance calendar | ❌ | — | Roadmap. |
| B16 | Sheet / export | 🟡 | Per-table CSV on every owner table (`exportName=` in `DashboardPage`, `StagesReportPage`, `WorkersReportPage`, `EnteredSheetPage`, `AuditPage`, `WorkersSetup`) | No Orders, Job-work, Cash or Wage-sheet tabs. No `.xlsx` workbook, and not in the owner's own layout. Nothing is written to an external sheet. |

---

## 3) Checkpoint rules

| # | Rule | Grade | Evidence | Gap |
|---|---|---|---|---|
| C1 | Identity / access | 🟡 | Worker must be identified first (`reportSession.js` → `evaluate` returns `ask(['worker'])`); unknown ID → `t.unknownWorker`, nothing saved | **No authentication at all.** Anyone can tap any worker card (`IdentityBar.jsx`) or open `/owner`. There are no owner-only actions, PINs or roles. |
| C2 | Understanding | ✅ | `parseReport` (worker/design/stage/good/rejects+reason, any order); `numbers.js`; `evaluate` (rejects need a reason; one combined follow-up only when essential); read-back (`ReadbackCard.jsx`); keypad fallback | Verified with simulated speech only (see caveat). |
| C3 | Pieces add up | 🟡 | Stage 1 ≤ target, stage N ≤ received, good + rejected ≤ available (`validateWork`); handover confirmed or disputed (`validateReceive`, `settleReceipt`); each row reconciles (`flowRows`); design reconciles (`reconcile`) | **No order-close rule** (sold + seconds + returned = qty). Returns and seconds don't exist. |
| C4 | Duplicates / corrections | ✅ | `findDuplicate` (same worker + design + stage + good within 10 min → asks); `type:'reversal'` with spoken reason; `validateReversal` refuses if later work depends on it; ledger never shrinks (`HYDRATE` merges by id) | — (Note: the demo `RESET` button clears everything by design.) |
| C7 | Stock | 🟡 | Stage balances can never go negative (validators refuse) | **Finished stock can go negative**: sales rows aren't validated (`inStock = finished - sold`). No reorder alert, no physical-count reconciliation. |
| C10 | Wages | ❌ | Only the computation (`workerSheet`) | No draft-until-approved, minimum-wage flag, advance limit, or "worker hears only own". |
| C12 | Privacy | 🟡 | Worker's "today" grid shows only their own entries (`TodayGrid`); the stage board shows aggregates only; data is local (`localStorage`); no audio is recorded or stored | Because identity is unauthenticated, a worker can pick a colleague's card and see their entries. Chrome's Web Speech sends audio to Google's servers; this should be disclosed. |
| C13 | Audit trail | 🟡 | Every ledger event has who / what / when / device / deviceId / raw sentence / confirmed values / name snapshots (`store.jsx` → `stamp`); Audit page lists them | Owner numbers are derived from the ledger but **not traceable by click**. Sales, purchases and setup changes have **no trail**. |

---

## 4) The 30 Nov demo slice (highest priority)

| # | Demo item | Grade | Evidence | What's left |
|---|---|---|---|---|
| 1 | Setup (stages, workers, one order; demo preloaded) | 🟡 | `screens/owner/setup/*` (Business, Products & stages incl. per-stage rate and design code, Workers); demo ledger seeded on first run (`store.jsx` → `freshState`, `lib/demoData.js` → `generateDemoEvents`) | "Order" is only a product target. Needs a minimal **Order** (customer, design, qty, due date) for the owner-query demo. |
| 2 | Worker entry by voice | ✅ | `ReportScreen.jsx` + `reportSession.js` + `parse.js`: natural sentence, one follow-up max, read-back, "हाँ" saves, piece-count rule, rejects + reason | **Rehearse on the real demo device and browser.** Chrome needs internet, and on a phone it needs `https` or `localhost`. |
| 3 | Handover + mismatch alert | ✅ | `"रंगाई, 100 मिले"` → `validateReceive`/`settleReceipt`; short receipt → `shortfall` → red dispute alert (`disputeNotes`) on the owner dashboard and per-stage page, ⚑ cell in the flow sheet | Alerts are visible only on the same browser (see item 8). |
| 4 | Owner asks by voice → spoken answer + on board | ❌ | — | Needs an owner mic, a query parser (intent router v0), answer builders over the sheets, `speak()` of the answer, and highlighting of the matching row. |
| 5 | Worker tally + DRAFT wage sheet at owner's rates | 🟡 | Tally: `workerSheet` (reports / good / rejected / wages) and `TodayGrid`; rates: `ProductsSetup` (₹ rates) | No **draft → approved** status. No approval action recorded in the ledger. |
| 6 | Excel/CSV export in owner's sheet layout | 🟡 | CSV per table with BOM (opens in Excel with Hindi) | Not in the owner's layout and no single workbook. At minimum, agree the column layout of the owner's existing sheet and match it. |
| 7 | Audit view (pieces add up; every number traceable) | 🟡 | `AuditPage` (full ledger, reversal links, raw sentence, device); `reconcileNotes` ✓ per design | Click-through from a sheet cell to its ledger rows; include sold in the identity. |
| 8 | Boots with `docker compose up`, no API key | ❌ | No `Dockerfile`, no `docker-compose.yml`, no `README.md` in the repo root. Runs only with `npm run dev`. | Dockerfile + compose + README. **Plus a tiny shared server**, otherwise worker phone ≠ owner laptop (data is per browser). |

**Demo-slice score: 4 / 8 = 50 %.**

---

## 5) The voice-to-agentic gap

- **Does an intent router exist?** **No.** `parseReport` decides between three *floor* intents (`work`, `receive`, `reversal`), and `parseYesNo` handles confirmations. There is no top-level dispatcher that recognises "this sentence is an order / a stock movement / an owner question / a wage request" and hands it to a domain agent. Every non-floor capability is a manual form or a sheet.

- **Can each role initiate by voice?**

  | Role | By voice? | Notes |
  |---|---|---|
  | Worker | ✅ | work, receive (handover), correction; keypad fallback |
  | Owner | ❌ | owner screens are mouse/keyboard only |
  | Manager | ❌ | no manager role exists |
  | Karigar / home worker, store keeper, accountant | ❌ | roles don't exist |

- **What flows automatically (no human step):**
  - a confirmed worker entry moves to the ledger;
  - every sheet, KPI and wage figure recalculates;
  - handover batches settle oldest first, and any shortfall becomes a dispute alert;
  - bottleneck detection runs;
  - the reconciliation check runs;
  - updates reach other tabs in the same browser.

- **What is still manual or absent:**
  - order creation (setup form, no order entity);
  - sales and purchases (typed rows, editable and deletable, not ledgered);
  - wage approval (doesn't exist: wages are simply computed);
  - owner questions (not possible);
  - evening summary (doesn't exist);
  - export (a button per table);
  - stock movements of raw material (don't exist);
  - getting data between devices (impossible without a server).

---

## 6) Phased plan

### Phase 1 — finish the 30 Nov demo slice (demo is **tomorrow**; ordered by risk to the demo)

| # | Task | Why it's ranked here | Size |
|---|---|---|---|
| P1.1 | **Real-device mic rehearsal**: Chrome on the demo laptop (`localhost`) and phone; confirm internet; read the on-screen diagnostics line | The whole demo rests on it, and it's never been run on real hardware | S |
| P1.2 | **Shared data across devices**: a tiny Node server (one append-only JSONL ledger + config JSON, `GET` snapshot + Server-Sent Events push); the store posts appends and subscribes; keep localStorage as an offline cache | Without it, the worker phone and owner screen show different data, which breaks demo items 3, 4 and 7 | M |
| P1.3 | **Docker**: `Dockerfile` (build Vite, serve `dist/` + the API from the same Node server), `docker-compose.yml`, `README.md` (run, demo script, browser requirements, mic over https/localhost) | Demo item 8 | S |
| P1.4 | **Minimal Order entity**: customer, design, qty, due date; created in setup (and seeded, e.g. "Sharma — Design 7 — 200 — 5 Dec") | Needed for the owner query "Sharma ka order kahan hai?" | S |
| P1.5 | **Owner voice query (intent router v0)**: mic on the owner shell; `routeIntent()` before `parseReport` with ~5 query intents (order status by customer/design, pieces stuck at a stage, today's output, a worker's tally/wages, disputes); spoken answer via `speak()` + highlight the matching row | Demo item 4, the headline "agentic" moment | M |
| P1.6 | **Draft wage sheet**: wage-sheet view per period with status *Draft*; "Approve" appends an `approval` event (ledger, with owner device); approved sheets lock | Demo item 5 | S |
| P1.7 | **Export in the owner's layout**: agree the owner's existing column layout; one export producing their sheets (Orders, Production, Wages, Stock) as CSVs, or `.xlsx` if a library is acceptable | Demo item 6 | S–M |
| P1.8 | **Audit polish**: add *sold* to the reconciliation identity; click a stage-board number to see the ledger rows behind it | Demo item 7 | S |

### Phase 2 — owner-query / wages / audit polish + persistence hardening

1. **Access control**: owner PIN; worker PIN or device binding so a worker can't open a colleague's entries (C1, C12).
2. **Put sales, purchases and setup changes in the ledger** (events + reversals instead of edit/delete), so every owner number is traceable (Record layer, C13).
3. **Finished stock guard**: refuse sales beyond finished stock (C7).
4. **Wages**: advances (with limit), minimum-wage flag, payslip read-aloud, worker hears only their own wages (B10, C10).
5. **Evening summary**: one spoken + on-screen summary (output, rejects, disputes, bottleneck, wages so far) (B13).
6. **Quality**: reject % by stage and worker, top defect reasons, a "seconds" bucket, threshold alerts (B11).
7. **Watchers**: server-side rules that push alerts (disputes, bottleneck over N hours, order at risk vs due date) instead of render-time only (Update layer).
8. **Order close rule + returns**: sold + seconds + returned = qty (C3, B7 groundwork).
9. **Monthly audit pack export** (B14).
10. **Disclose** that browser speech is processed by Google; document that no audio is stored (C12).

### Phase 3+ — roadmap agents (each behind the intent router)

1. B1 full order desk (voice order creation, stage plan, deadline back-calculation)
2. B5 store (raw material in/out, reorder, yarn per saree)
3. B6 sales/dispatch (invoice draft, e-way reminder)
4. B4 karigar / home worker
5. B3 job-work (challans, due-back timer, loss %)
6. B7 returns
7. B10/B8 munim (day book, ledgers)
8. B9 collections
9. B12 machine downtime
10. B15 compliance calendar
11. B16 live write-back to the owner's own spreadsheet

---

### Appendix — key files

| Area | File · functions |
|---|---|
| Voice I/O | `src/lib/voice.js` · `ensureMicPermission`, `listen`, `finishListening`, `speak`, `useVoiceDiag` |
| Conversation | `src/lib/reportSession.js` · `useReportSession` (`evaluate`, `handleText`, `handleAnswer`, `commit`, `startVoice`) |
| Parsing | `src/lib/parse.js` · `parseReport`, `parseYesNo`, `normalizeText`; `src/lib/numbers.js` · `findNumbers` |
| Ledger engine & rules | `src/lib/validate.js` · `effectiveEvents`, `stageBalances`, `flowRows`, `reconcile`, `validateWork`, `validateReceive`, `validateReversal`, `findDuplicate`, `pendingBatches`, `settleReceipt`, `disputes` |
| Store & sync | `src/lib/store.jsx` · `StoreProvider` (`appendEvents`, `stamp`, `HYDRATE`, `freshState`) |
| Sheets & export | `src/lib/sheets.js` · `flowSheet`, `stockSheet`, `stageSheet`, `workerSheet`, `auditSheet`, `kpis`, `toCsv`; `src/components/ui/DataTable.jsx` |
| Worker UI | `src/screens/ReportScreen.jsx`, `src/components/worker/*` |
| Owner UI | `src/components/shell/*`, `src/screens/owner/*` |
