# TBL Studio

A Team-Based Learning app for live class sessions: an iRAT with partial-credit point spreading, a team tRAT with
scratch-off scoring, burning-question appeals, application exercises with a live shared notepad, a
debrief projector view, and score export. Peer evaluation (to replace TEAMMATES) is phase 3.

**Stack:** React (Vite) static site → Supabase (Postgres + Auth + Realtime). The free tiers of Supabase and GitHub Pages
cover a few sections of 30–60 students.

---

## How it works in class

| Step | You | Students |
|---|---|---|
| **iRAT** | Activity → **Open iRAT** | Spread each question's points across its options (5 options = 5 points). Score = points on the right answer. |
| **tRAT** | **Start tRAT** (closes the iRAT for everyone) | Each teammate picks an answer; teammates' initials appear on their picks live. When everyone *on the page* has picked, the **last person to pick** gets **Confirm team answer**. Right → full points. Wrong → that option is crossed out and the question is worth 1 point less. |
| **Burning questions** | — | On a question the team missed, any member can tick 🔥. When the team finishes, the appeal box opens; they write 2–3 sentences and one person submits. |
| **Review** | The results grid sorts **most-missed questions first**. Click a row to see iRAT point spread and teams' first choices. The projector view has a **Missed questions only** switch. | |
| **Appeals** | Approve/deny after class. Approval gives that team full points on that question, and everyone on the team gets full tRAT credit for it. | They see the decision and your note. |
| **Application exercise** | **Open**; on the projector step through **Question → Show team scores/choices → Reveal answer** | Same team mechanics plus a shared notepad. *Scratch-off* mode works like the tRAT. *Simultaneous report* mode locks one answer per team, hidden until you reveal. |
| **Close** | **Close**, then **Student scores → Download CSV** | Students see their scores and the key. |

Details:
- If a member isn't on the page (closed the tab, absent), they're listed as "not here", and the team doesn't wait for them.
- If someone mis-clicks, open the question in the results grid and use **reset** for that team.
- You can fix question wording or an answer key after students start; scores recalculate.

### Question format (paste into the editor)
```
1. Which factor most directly limits throughput in a serial process?
A. The average activity time
*B. The bottleneck resource
C. Total WIP
D. Customer demand

2. Little's Law relates which three quantities?
A. Cost, quality and time
B. Inventory, flow rate and flow time
Answer: B
```
Mark the answer with `*` or an `Answer: X` line. A question can have 2–8 options, and each option is worth one point.

### Roster CSV
Use the columns `name, email, team`, in any order. Students are matched by **the email they sign in with**. The Roster tab
lists anyone who signed in but isn't on the roster, so you can spot mismatches such as `jdoe@byui.edu` vs `doe123@byui.edu`.

---

## One-time setup (about 45 minutes)

### 1. Supabase project
1. Create a free project at supabase.com.
2. In **SQL Editor**, paste all of `supabase/schema.sql` and click **Run**.
3. Make yourself an instructor (also in SQL Editor):
   ```sql
   insert into app_instructors(email) values ('chapmanj@byui.edu');  -- your sign-in email
   ```
4. In **Project Settings → API**, copy the Project URL and the `anon` public key.

### 2. Microsoft sign-in
1. Go to portal.azure.com → **Microsoft Entra ID → App registrations → New registration**.
   - Supported account types: **Accounts in any organizational directory (multitenant)**.
   - Redirect URI (Web): `https://<your-project-ref>.supabase.co/auth/v1/callback`
2. Copy the **Application (client) ID**. Under **Certificates & secrets**, create a client secret and copy its **Value**.
   Note the expiry date so you can renew it before it lapses.
3. Under **Manifest**, set `optionalClaims` → `idToken`: `email` and `xms_edov`; `accessToken`: `xms_edov`.
4. In Supabase, go to **Authentication → Providers → Azure**, turn it on, and paste the client ID and secret.
   Leave the tenant URL empty (`common`).
5. In Supabase **Authentication → URL Configuration**, set the Site URL to your published site, and add it plus
   `http://localhost:5173` to the Redirect URLs.

> **Possible blocker:** some universities require IT admin approval before staff or students can sign in to an outside
> app. If students see "Need admin approval", send BYU-Idaho IT the app's client ID and ask them to grant consent. Until
> then, use the email-link fallback below.

### 3. Email-link fallback (optional, recommended)
The sign-in page also has **Email me a sign-in link**. Supabase's built-in email service is heavily rate-limited, so
connect a free SMTP sender (for example Resend or Brevo) under **Authentication → Emails → SMTP Settings** before
relying on it for a whole class. To hide the option, set `VITE_ENABLE_EMAIL_LINK=false`.

### 4. Run locally
```bash
npm install
cp .env.example .env.local      # paste your URL + anon key
npm run dev                     # http://localhost:5173
```

### 5. Publish (GitHub Pages)
1. Push this folder to a new GitHub repo.
2. In the repo, go to **Settings → Pages → Source: GitHub Actions**.
3. Under **Settings → Secrets → Actions**, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
4. Every push to `main` runs the database tests, builds the site and publishes it.

Netlify and Cloudflare Pages also work: the build command is `npm run build` and the output folder is `dist`.

---

## Notes
- **Security:** Students can never read answer keys while a question is live. All scoring happens in Postgres
  functions, and row-level security limits each student to their own team's data.
- **Free-tier pause:** Supabase pauses free projects after a week with no activity, for example between semesters.
  Click **Restore** in the dashboard before class.
- **Tests:** `npm run test:db` runs the schema in an in-memory Postgres and plays through iRAT, tRAT, appeals and
  scoring (40 checks). `npm run dev:mock` opens the interface with sample data and no database.

## Roadmap
- **Phase 2 polish:** timers, a "pace" mode that steps the whole class through exercises one question at a time, and a
  gallery view of every team's notepad on the projector.
- **Phase 3, peer evaluation (TEAMMATES replacement):** a contribution rating (equal share ± %), rubric questions,
  comments addressed to the teammate or only to you, self-evaluation, anonymous release, and reminders to anyone who
  hasn't submitted.
- **Canvas:** grade CSV matched to a Canvas gradebook export, then direct grade sync using your own Canvas token.
