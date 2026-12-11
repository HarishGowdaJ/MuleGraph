# Demo: detect mule transfers live from a file on your computer

You keep a CSV file open in a text editor. Each time you add rows and save, MULEHUNTER LIVE reads the new rows within about a second, adds them to the transaction network and raises an alert once a mule pattern has built up.

The file is read by the browser on your computer. It is **not uploaded** anywhere, and the laptop backend does not need to be running.

## What you need
- **Chrome or Edge on a desktop or laptop.** Watching a file uses the browser's File System Access API. Firefox, Safari and phones don't have it; there, use **Load CSV…** after each save instead.
- **A plain text editor:** Notepad, Notepad++ or VS Code. Avoid Excel: it can rewrite the timestamps in another format and keeps the file locked while it is open.
- The site, https://mulegraph.000577.xyz/app/live (or `npm run dev` in `web/`, then http://localhost:5173/app/live).

## Before the demo (2 minutes)
1. Create the feed file, for example `C:\Users\<you>\Desktop\mule_feed.csv`. It contains only the header line:
   ```
   transaction_id,source_account,destination_account,amount,currency,timestamp,channel
   ```
   You can also download https://mulegraph.000577.xyz/live/watch_starter.csv, which is exactly that line.
2. Open the file in your editor and keep the window next to the browser.
3. In the browser, open **/app/live**. Leave the mode on **Baseline + mule injection**: the detector has already read three days of ordinary banking (1,585 transfers) as history, so the network isn't empty.
4. Click **◉ Watch a file…** and pick `mule_feed.csv`. Chrome asks once for permission to read the file; allow it. The status line now says *watching mule_feed.csv for new rows*.

## During the demo
Paste each block below at the end of the file, **save (Ctrl+S)**, and watch the page. Every new row appears in the network and in the *Transaction stream* table, and the status line says how many rows it found.

**1. Money arrives from six people into one account (fan-in).** The account may turn amber (watching), but six incoming payments alone are not enough for an alert, so no alert card appears yet.
```
TXN-D-0001,ACC000017,ACC001001,7200.00,INR,2026-12-10T09:00:00Z,upi_instant
TXN-D-0002,ACC000044,ACC001001,6400.00,INR,2026-12-10T09:04:00Z,upi_instant
TXN-D-0003,ACC000083,ACC001001,8100.00,INR,2026-12-10T09:08:00Z,upi_instant
TXN-D-0004,ACC000126,ACC001001,5900.00,INR,2026-12-10T09:12:00Z,upi_instant
TXN-D-0005,ACC000207,ACC001001,7600.00,INR,2026-12-10T09:16:00Z,upi_instant
TXN-D-0006,ACC000251,ACC001001,6800.00,INR,2026-12-10T09:20:00Z,upi_instant
```

**2. Within minutes, it forwards almost everything to four new accounts (fan-out).** An **ALERT · Fan-in / fan-out funnel** banner appears, and the alert card lists the evidence (number of senders, share forwarded, holding time).
```
TXN-D-0007,ACC001001,ACC001002,11760.00,INR,2026-12-10T09:29:00Z,upi_instant
TXN-D-0008,ACC001001,ACC001003,10500.00,INR,2026-12-10T09:32:00Z,upi_instant
TXN-D-0009,ACC001001,ACC001004,9660.00,INR,2026-12-10T09:35:00Z,upi_instant
TXN-D-0010,ACC001001,ACC001005,7560.00,INR,2026-12-10T09:38:00Z,upi_instant
```
Click the alert card to open the **case agent**. It investigates the cluster (shared devices, complaints, cash-outs, disruption simulation) while the file is still being watched.

**3. A layering chain:** the same amount, minus a little, hops through four accounts seven minutes apart. This raises **ALERT · Layering chain**.
```
TXN-D-0011,ACC000112,ACC001101,22400.00,INR,2026-12-10T11:00:00Z,upi_instant
TXN-D-0012,ACC001101,ACC001102,21900.00,INR,2026-12-10T11:07:00Z,upi_instant
TXN-D-0013,ACC001102,ACC001103,21350.00,INR,2026-12-10T11:14:00Z,upi_instant
TXN-D-0014,ACC001103,ACC001104,20700.00,INR,2026-12-10T11:21:00Z,api_transfer
```

**4. Split and reconverge:** one account sends four near-equal pieces that all end up in one account. This raises **ALERT · Split & reconverge**.
```
TXN-D-0015,ACC000147,ACC001201,4650.00,INR,2026-12-10T13:00:00Z,upi_instant
TXN-D-0016,ACC000147,ACC001202,4525.00,INR,2026-12-10T13:08:00Z,upi_instant
TXN-D-0017,ACC000147,ACC001203,4475.00,INR,2026-12-10T13:16:00Z,upi_instant
TXN-D-0018,ACC000147,ACC001204,4350.00,INR,2026-12-10T13:24:00Z,upi_instant
TXN-D-0019,ACC001201,ACC001205,4580.25,INR,2026-12-10T13:45:00Z,upi_instant
TXN-D-0020,ACC001202,ACC001205,4457.12,INR,2026-12-10T13:51:00Z,upi_instant
TXN-D-0021,ACC001203,ACC001205,4407.88,INR,2026-12-10T13:57:00Z,upi_instant
TXN-D-0022,ACC001204,ACC001205,4284.75,INR,2026-12-10T14:03:00Z,upi_instant
```

**5. Cyclic wash:** money goes round a loop of three accounts and comes back. This raises **ALERT · Cyclic wash** when the third row closes the loop.
```
TXN-D-0023,ACC001301,ACC001302,12800.00,INR,2026-12-10T15:00:00Z,api_transfer
TXN-D-0024,ACC001302,ACC001303,12650.00,INR,2026-12-10T15:12:00Z,api_transfer
TXN-D-0025,ACC001303,ACC001301,12490.00,INR,2026-12-10T15:24:00Z,api_transfer
```

**Optional contrast:** ordinary payments don't alert, for example a salary and two bill payments.
```
TXN-D-0026,ACC000300,ACC000017,42000.00,INR,2026-12-10T16:00:00Z,neft
TXN-D-0027,ACC000017,ACC000910,1299.00,INR,2026-12-10T16:20:00Z,card
TXN-D-0028,ACC000017,ACC000066,850.00,INR,2026-12-10T16:45:00Z,upi_instant
```

Click **■ Stop watching** when you're done. The alerts stay on screen.

## Rules for the rows
| Column | Required | Notes |
|---|---|---|
| `transaction_id` | yes | Unique. Letters, digits and `_ . : -`, up to 40 characters. A row whose ID was already read is ignored, so editing an old row changes nothing. |
| `source_account`, `destination_account` | yes | Any ID format; they must differ. Reusing IDs from the history (`ACC000001`–`ACC000300`) links your rows to existing accounts. |
| `amount` | yes | A positive number, no currency sign or thousands separators. |
| `timestamp` | yes | ISO 8601 in UTC, e.g. `2026-12-10T09:00:00Z`. Must be **later than the history** (which ends 2026-12-10 06:39 UTC) and **in time order**: a row earlier than the last one read is skipped, and the status line says so. |
| `currency`, `channel` | no | Default `INR` and `unknown`. |
| `scenario_label` | no | Never read by the detector. If present, a ground-truth check is shown when you stop watching. |

Rows are added at up to 15 per second (faster at 50×), so a large paste streams in over a few seconds instead of appearing all at once.

## If something doesn't happen
| What you see | Why, and what to do |
|---|---|
| "Watching a file needs Chrome or Edge…" | The browser doesn't support it. Use Chrome or Edge on a computer. |
| Nothing changes after pasting | The file wasn't saved, or a different copy is open. Save with Ctrl+S and check the file name in the status line. |
| "N skipped (timestamp earlier than …)" | The rows are older than the history or than the last row read. Use later timestamps, in order. |
| "invalid row(s) in the file ignored" | A required value is missing, the amount isn't a number, or the source and destination are the same. |
| "Cannot read … right now" | The file is locked (Excel) or was moved. Close Excel, or pick the file again. |
| You want to start over | Click **Reset**. The detector goes back to the history and re-reads the whole file from the top. To start with an empty file, delete the rows below the header first. |

## How to explain what's happening
- The page re-reads the file every second and takes only rows it hasn't seen (matched by `transaction_id`).
- Each new transfer goes through the same in-browser detector as the replay (`web/shared/live.ts`). It scores patterns built from several transfers, never a single payment, so the alert appears only once the fan-out, the last hop, the fourth piece or the closing transfer arrives.
- Scores mark unusual flow for an analyst to review. They are not a finding that anyone is a mule, and nothing is frozen or blocked automatically.
- The example rows are synthetic, made up for the demo, the same as the bundled `mule_transactions.csv`.
