# Owner test cases (before the VPS deploy)

Things to check by hand in the running app (`pnpm dev`, then http://localhost:4200). The automated tests already
cover the code; these cases check that it works with the real portals, your data and your browser.

Tick each box when it worked. If one fails, note what you saw (screenshot, the worker log lines) and tell Claude.

**Before you start:** restart the app (`pnpm dev`) so it runs the newest code. Keep the terminal with the worker
log visible: many checks read a log line.

---

## A. Must pass before the deploy

These are the open acceptance checks from `docs/PLAN.md`.

### A1. Portal URLs (F1.6)
- [ ] Open **Portals**. Each crawled portal shows its list of extra URLs (it may be empty).
- [ ] Remove the extra Kleinanzeigen URL `…/emmendingen/c203l9364` and any URL your searches already cover through
      their place and radius. Press **Save URLs**. Reload the page: the list is as you saved it.
- [ ] Open a search: it has portal checkboxes only, no URL fields.
- [ ] Worker log: each URL appears once per crawl (`[crawl] <portal> <url>: ok …`), not once per search.

### A2. Vonovia (F2.11)
- [ ] Tick **Vonovia** on a search (interval "hourly" is enough). The form lists the Vonovia page it will read.
- [ ] Worker log: `[crawl] vonovia …: ok` as a baseline, and no bell entry for it.
- [ ] Within a few days: a new Vonovia flat inside the radius appears in the bell.
- [ ] Press **Apply** on it: the dialog offers **Copy & open** on Vonovia, not Send.

### A3. 1a-immobilienmarkt.de (F2.12)
- [ ] Tick **1a-immobilienmarkt.de** on a search in a bigger town (hourly). The form lists the town page.
- [ ] Worker log: `[crawl] immobilienmarkt1a …: ok` as a baseline, no bell entry.
- [ ] Later: a new flat appears in the bell; Apply offers **Copy & open**.

### A4. Applications page (F4.6)
- [ ] Open **Applications** in the top bar. Your earlier hand-sent ImmoScout24 application shows
      **Sent · Sent by you** with its message.
- [ ] The filter (All / Needs a look / Waiting / Sent / Drafts) shows the right counts.
- [ ] A draft opens with **Edit / send** in the Apply dialog.

### A5. My message (F4.7)
- [ ] **Profile → My message**: write your message. Use **Insert {title}** and **Insert {town}** where the flat
      should be named. Press **Save message**, reload the page: the text is still there.
- [ ] Text longer than 1,200 characters shows the red warning.
- [ ] **Copy** puts the text on the clipboard (paste it into a text editor to check).
- [ ] On a match (bell or Matches), press **Apply**: the dialog starts with *your* message, with the flat's title and
      town filled in where you put the placeholders.
- [ ] **Copy & open**, paste on the portal and send it yourself, then **Mark as sent**. The flat shows as applied on
      Matches and as **Sent · Sent by you** on Applications.
- [ ] **Reset message** in the dialog brings back your saved message.
- [ ] Clear the message box and save: Apply now starts from the generated template again.
- [ ] Without an API key: the AI help area says it is off and how to switch it on; nothing else breaks.
- [ ] *(Only if you add `ANTHROPIC_API_KEY`)* **Fix my mistakes** on a text with typos: it comes back corrected,
      same meaning. **Write from my notes** on rough notes in another language with "German": you get a German
      message with {title}/{town}. **Undo** brings back what you had. Nothing is saved until **Save message**.

---

## B. Everyday flow (check once more end to end)

### B1. Searches and matching
- [ ] Create a search: place + radius, max rent, rooms, m², portals. Save. The **Searches** list shows
      "Town · N km" and no warning.
- [ ] The first crawl of a new search is a baseline: worker log shows it, the bell gets nothing.
- [ ] A new flat that fits appears in the bell with photo, rent, m², rooms, town and portal.
- [ ] A flat over your max rent, outside the radius, or with too few rooms never reaches the bell (Matches →
      "Show filtered-out flats" lists it with the reason).
- [ ] No swap offers ("Tausch"), no sublets/Zwischenmiete, no "Wohnung gesucht" posts in the bell.
- [ ] The same flat on two portals or in two searches shows only once in the bell.

### B2. Bell and Matches
- [ ] The bell count matches the unread entries; the browser tab title shows "(n)".
- [ ] Clicking an entry marks it read; **Mark all as read** clears the count.
- [ ] **Open** opens the flat on the portal in a new tab; **Skip** hides it as skipped on Matches.
- [ ] Matches: the search filter and "Show filtered-out flats" work and stay after a reload.

### B3. Applying by hand (every portal)
For one flat each on ImmoScout24, Kleinanzeigen, WG-Gesucht, immosuchmaschine.de, ohne-makler.net (and Vonovia /
1a-immobilienmarkt.de when one comes):
- [ ] Apply → the message is there, documents can be ticked, **Copy & open** opens the right page.
- [ ] After sending on the portal, **Mark as sent** → applied on Matches, Sent on Applications.
- [ ] **Discard** on a draft deletes it; Apply again starts fresh.

### B4. Profile and documents
- [ ] Save name, occupation, household, income, move-in date, members; reload: all kept.
- [ ] Upload a PDF (< 10 MB): it appears in the list; **Download** gives the same file.
- [ ] A non-PDF or a file over 10 MB is refused with a clear message.
- [ ] Delete a document: it disappears.

### B5. Portals and logins
- [ ] Portals page shows each portal's status. A login you saved earlier still shows as saved.
- [ ] If a portal blocks the app, the bell shows "<portal> blocked us" once, and later "<portal> works again".
- [ ] Kleinanzeigen: crawls stay `ok` with the calm pace (log shows `waited N s (calm pace …)` sometimes).

### B6. Pace and stability (leave it running)
- [ ] Leave the app running for a full day. Worker log has no repeating errors; every search crawls about at its
      interval (4 min / 10 min / hourly / daily).
- [ ] Stop and start `pnpm dev`: nothing is notified twice, nothing is lost.
- [ ] Sign out and sign in again: everything is as before.

### B7. Phone
- [ ] Open the app on your phone (same Wi-Fi: http://<your PC's IP>:4200, or after the deploy at its address).
      Bell, Matches, Apply dialog, Profile and Applications are readable and usable without sideways scrolling.

---

## C. After the deploy on the VPS (F5.x, later)

Done together with Claude once Phase 5 starts; listed here so nothing is forgotten.

- [ ] https://204.168.179.195:8443 opens (accept the certificate warning once); sign-in works with your usual e-mail and password.
- [ ] Push a small change to `main`: GitHub → Actions shows "Deploy" green and the change is live a few minutes later.
- [ ] Crawls run from the VPS for 24 h without blocks on any portal (the F0.4 connector test from the VPS).
- [ ] Your searches, matches, profile, documents and saved logins came over (or were set up again).
- [ ] Uploading and downloading a PDF works on the VPS.
- [ ] Nightly backup runs; a test restore into a scratch database works (F5.2).
- [ ] Health page shows the last crawl per portal; stopping the worker for 30 min raises an alert (F5.3).
- [ ] "Delete my data" removes your data after a confirmation (F5.4), tried on a test user, not on yours.
- [ ] Restarting the server brings everything back by itself.
