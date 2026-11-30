# KaamTrack — voice demo mode & video shot list

## Demo mode in one line
Open **http://localhost:3000/demo** (or add `?demo=1` to any page). The app switches to a big
seeded factory that lives **only in this browser** — it never reads from or writes to the server,
so real data is untouched. A small orange "Demo data" pill stays on screen while it is on.
Leave with **Exit demo** (or `?demo=0`).

What the demo factory has:
- 12 designs (Banarasi, Kanjivaram, Chanderi, Patola, Tussar, Organza sarees, Georgette print,
  Bandhani and cotton dupattas, cotton and Lucknowi chikan kurtas, lehenga choli), each with its own
  stages, piece rates, a fixed selling price, opening stock and raw-material recipe
- 40 workers with Indian names, each design-stage with its own small crew
- 3 weeks of ledger history (~1,500 entries) with rejects, handovers, a few short receipts
  (disputes) and corrections; today is busy so the "today" numbers are alive
- 24 orders in every state (delivered, ready, in production, overdue), owner-entered sales,
  22 raw-material purchases (zari is deliberately running low, so one alert shows)
- Same factory every reset (seeded), so every video take matches

Open the **Owner app** / **Worker app** links from the demo bar to show the normal screens on the
same demo data. Two tabs of the same browser stay in sync live (worker tab → owner tab).

## The self-running voice demo (`/demo`)
Press **▶ Start demo** (or Space). It resets the demo data and plays 11 scenes by itself, about 3
minutes. Left: the phone. Right: the owner's live dashboard. Bottom: big captions (spoken line +
translation) and a 💡 line that says what to notice.

Everything is real except the words: each sentence goes through the real voice parser, the same
rules the server uses check it, it is appended to the ledger, and the owner's questions are
answered by the real owner assistant from the live numbers.

Keys: **Space** pause/play · **→** next scene · **←** previous scene · **R** restart · **M** mute.
Use **Chrome** (it has the Google हिन्दी voice); press **F11** for full screen before recording.
If a browser has no Hindi voice, Hindi lines still show as captions.

## Shot list (3 minutes)
| # | Time | Scene | What happens on screen | Say over it (optional) |
|---|------|-------|------------------------|------------------------|
| 1 | 0:00–0:15 | Problem (you, on camera or slides) | — | "Small saree factories track work in notebooks. Workers don't type. Owners don't know today's status." |
| 2 | 0:15–0:22 | Title card | KaamTrack, 12 designs · 40 workers · 3 weeks | — |
| 3 | 0:22–0:42 | Worker logs work | Sunita is signed in on her own phone, says "डिज़ाइन 7, बुनाई, 12 साड़ी बन गई". "Understood" card, read-back, "हाँ", saved → row flashes on the owner side, Made-today +12 | "No name, no ID — her phone knows her. She just speaks." |
| 4 | 0:42–1:00 | Correction | Ramesh says "100 पीस… नहीं नहीं, 80 पीस" → app keeps 80 | "People correct themselves. So does the app." |
| 5 | 1:00–1:15 | Reject | Salma: 30 done, 3 rejected, reason "दाग" → red −3 on the dashboard | "Rejects are counted separately, with the reason." |
| 6 | 1:15–1:30 | English | Imran speaks English, readback in English | "Hindi, Hinglish or English." |
| 7 | 1:30–1:55 | False entry caught | Mohan says 500 pieces of packing → red reply: only 0 pieces there, nothing saved → he says the right count | "Every entry is checked against the ledger. You can't log pieces that don't exist." |
| 8 | 1:55–2:15 | Sale | Kavita: 20 sarees to Mehta ji, order 12 → price from the catalogue, ₹90,000 → Sales-today and order 12 update | "Sales by voice, at the design's fixed price." |
| 9 | 2:15–2:35 | Owner: today's status | Owner phone: "नमस्ते राजेश जी! मैं आपकी क्या मदद कर सकता हूँ?" → "आज का स्टेटस बताओ" → spoken briefing | "The owner just asks." |
| 10 | 2:35–2:50 | Owner: order 12 | "ऑर्डर 12 डिलीवर हुआ?" → not yet, % done, where it is stuck, due date | — |
| 11 | 2:50–3:00 | Owner in English + end card | "Who worked the most today?", "How much did we sell today?" → end card | "Append-only ledger, works offline, no API keys, one command: docker compose up." |

Tips: record at 1920×1080 in Chrome full screen; pause with Space between scenes if you want to
talk over it; → skips a scene if you are short on time. Restart (R) always gives the same take.
