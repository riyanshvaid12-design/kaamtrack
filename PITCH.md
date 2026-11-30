# KaamTrack — pitch deck content (draft)

_Scaler x Wispr Flow · "India Runs on Voice" · Round 2. One section = one slide. Numbers marked **[verify]** should be checked before the PDF is made._

---

## 1. Title

**KaamTrack — बोलिए, और काम दर्ज।**
Voice-first production tracker for small Indian piece-rate factories. Saree units first.
Workers speak what they finished. The owner's sheets, stock and wages update live.

Team: Riyansh + teammate. Demo: `docker compose up` · no API keys · no accounts.

---

## 2. The problem

In a small saree unit, work moves through 6–8 stages (weaving → grey check → dyeing → hand-work → finishing → QC → packing) and every worker is paid **per piece**.

- **Counts live on paper and in the owner's head.** Workers write in a register at the end of the day, or not at all. Many can't comfortably type, and nobody will open an ERP form on a loom floor.
- **Pieces leak between stages.** Dyeing says it got 31, weaving says it sent 35. Nobody can prove who is right, so the owner absorbs the loss.
- **Wage day means disputes.** Piece-rate wages are rebuilt from memory and registers; a worker who is underpaid loses trust, an overpaid one costs margin.
- **The owner runs the floor by phone.** "How many of Design 7 are ready? Is Mehta's order on time?" means calling each stage head.

The people who do the work are the ones least able to record it. **Typing is the bottleneck; voice removes it.**

---

## 3. Who has it, and how many

- **Who:** owners of small textile units (5–50 workers) paying piece-rate across stages. First: saree/handloom/powerloom clusters such as Surat, Varanasi, Chanderi, Bhagalpur, Erode **[verify cluster list]**.
- **Users inside each unit:** the workers (speak entries, hear their own tally) and the owner/supervisor (live dashboard, asks questions by voice).
- **How many:**
  - **26.7 lakh handloom weavers + 8.5 lakh allied workers** (4th All India Handloom Census 2019-20, Ministry of Textiles).
  - **3.86 lakh powerloom units running 24.9 lakh looms** (Ministry of Textiles, Lok Sabha reply, Dec 2021).
  - Our first market is the subset of these units that employ paid piece-rate workers across stages, not single-family looms. We will size that precisely in pilots; even 1% of powerloom units is ~3,800 factories.

---

## 4. The solution (what the demo shows)

1. **Worker speaks one natural sentence** in Hindi, Hinglish or English: _"डिज़ाइन 7 की बुनाई के 100 पीस निकल गए, 3 ख़राब टूटी तार"_.
2. KaamTrack **understands** it (worker, design, stage, good, rejected + reason; Hindi number words like डेढ़ सौ), asks at most one follow-up, and **reads it back**.
3. On **"हाँ"** it is saved to an **append-only ledger**. Nothing is ever edited or deleted; corrections are new entries with a spoken reason.
4. **Checks before saving:** you can't finish more pieces than the previous stage handed over; duplicates within 10 minutes are questioned; a short handover becomes a **dispute alert** on the owner's screen.
5. **Owner dashboard updates live on every device** (phone + laptop on the same Wi-Fi): stock per design, work-in-progress per stage, per-worker pieces and wages, orders and due dates, sales, purchases, full audit trail, CSV export for Excel.
6. **Owner asks by voice:** "Mehta ka order kahan hai?", "Aaj kitna bana?" — answered aloud and on screen.
7. **Works offline:** a confirmed entry is saved on the phone first and syncs when the network returns. No entry is lost.

---

## 5. Why voice, why now

- Indian floor workers already use voice notes on WhatsApp every day; speaking is their natural interface.
- Browser speech recognition now handles Hindi well enough for short, structured sentences, for free, on a ₹8,000 Android phone.
- Our parser is **rule-based**, built for this domain: no LLM call per entry, so **zero running cost** per sentence and predictable answers.

---

## 6. How it works (architecture)

- **Phone web app (PWA)** — React, installs to the home screen, no app store.
- **One small Node server** on the owner's laptop or a ₹500/month VPS — holds the ledger (`ledger.jsonl`), pushes live updates (Server-Sent Events), re-checks every entry with the same rules as the phone.
- **Speech:** browser Web Speech API (no key). **Keypad fallback** always works.
- **One command:** `docker compose up`. No secrets, no accounts, no cloud database.

---

## 7. Dependencies, and what if they get costly or stop

| Dependency | Today | If it gets costly / stops |
|---|---|---|
| **Speech-to-text** (Chrome Web Speech, runs on Google's servers, free, needs internet) | Free; no key | Our parser takes plain text, so STT is swappable. Options: **Bhashini** (Govt. of India's free Indian-language ASR) **[verify API terms]**, **on-device / on-laptop open models** (Whisper, Vosk Hindi) running on the owner's server, or a paid Indian ASR. And the **number keypad works with no STT at all.** |
| **Chrome / Android** | Mic needs Chrome (or Edge) | Same app works in any modern browser with the keypad; native wrapper later if needed. |
| **Internet** | Needed only for speech | Entries queue offline and sync later; keypad entry works fully offline on the LAN. |
| **Hosting** | Owner's own laptop on Wi-Fi | No cloud bill. A small VPS (~₹500/month) if they want access from outside. |
| **Open-source stack** (React, Vite, Node, Express) | MIT-licensed | No vendor lock-in; data is plain files the owner can back up or open. |
| **LLMs** | Not used per entry | Nothing to get expensive. LLM features (summaries, free-form questions) would be optional add-ons. |

---

## 8. Business model

- **Free** for up to 10 workers (gets units started, word of mouth in clusters).
- **₹499–₹999 per unit per month** for unlimited workers, multi-device, wage sheets and exports **[pricing to test in pilots]**.
- Later: paid add-ons — WhatsApp evening summary, phone-call reporting for workers without smartphones, accountant export.

---

## 9. Launch plan

1. **Dec 2026 — pilot 3 units** in one saree cluster through personal contacts. We set it up on their laptop in one visit, preload their designs, stages and workers.
2. **Measure:** % of work reported by voice the same day, disputes caught, time to prepare wage day, owner's weekly use.
3. **Jan–Feb 2027 — 20 units** in the same cluster. Distribution through people owners already trust: yarn dealers, weavers' associations / cooperatives, local accountants who do their books.
4. **Hindi-first, then regional languages** (Gujarati for Surat, Tamil for Erode) by adding vocabulary — the parser is data-driven.
5. **Next features from pilot feedback:** wage approval + payslip read aloud to each worker, order deadline alerts, raw-material stock, phone-call agent for feature-phone workers.

---

## 10. What's built (Round 2)

- Worker voice loop with read-back and confirm, Hindi + English, keypad fallback
- Validation: stage limits, handover disputes, duplicates, spoken corrections
- Shared server with live sync, offline outbox, https for phone mic
- Owner dashboard: stock, stages, workers & wages, orders, sales (voice + manual), purchases, audit, CSV
- Owner voice assistant
- 167 automated tests · `docker compose up` · installable PWA

---

## 11. Ask / close

**India runs on voice. Its factories still run on paper.** KaamTrack lets the person who did the work record it in the time it takes to say it, and gives the owner one number everyone agrees on.

_Sources:_ [4th All India Handloom Census 2019-20 (state-wise weavers table, PIB)](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/dec/doc20251212729201.pdf) · [Ministry of Textiles, powerloom units, PIB 8 Dec 2021](https://pib.gov.in/PressReleasePage.aspx?PRID=1779320)
