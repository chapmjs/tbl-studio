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
2. In **SQL Editor**, paste all of `supabase/schema.sql` and click **Run**. Then run each file in
   `supabase/migrations/` in order (each one once).
3. Make yourself an instructor (also in SQL Editor):
   ```sql
   insert into app_instructors(email) values ('chapmanj@byui.edu');  -- your sign-in email
   ```
4. Click **Connect** at the top of the project (or **Settings → API Keys**) and copy the Project URL and the
   **publishable** key (`sb_publishable_…`). Never use the secret key in the app.

### 2. Email sign-in (code + link)
Students type their email, receive a one-time code, and type it in. The email also has a link, which works if they
open it in the same browser. The code is the reliable option on lab computers or when the email is read on a phone.

1. **Connect an email sender.** Supabase's built-in email is only for testing and is heavily rate-limited, so 40
   students signing in at 9:00 would hit the limit. Create a free account with an SMTP service (Resend, Brevo or
   Postmark), verify a sending domain such as `bbfarm.org`, and enter its SMTP details under
   **Authentication → Emails → SMTP Settings**. Then raise the email rate limit under **Authentication → Rate Limits**.
2. **Put the code (and no link) in the email.** School email systems such as Microsoft Defender
   open links to scan them, which uses up the one-time code before the student sees it. Under **Authentication → Emails → Templates → Magic Link**, replace the body with:
   ```html
   <h2>Your TBL Studio sign-in code</h2>
   <p style="font-size:28px;letter-spacing:6px"><b>{{ .Token }}</b></p>
   <p>Type this code on the sign-in page. It expires in one hour.</p>
   ```
3. Under **Authentication → URL Configuration**, set the Site URL to your published site, and add it plus
   `http://localhost:5173` to the Redirect URLs.

Tell students to use the email that's on your roster (their school email). If someone signs in with a different
address, the Roster tab shows them under "Signed in but not on this roster".

### 2b. Google sign-in (main sign-in button)
Free. It requests only name and email, so Google doesn't review the app.
1. Go to console.cloud.google.com and create a project (for example "TBL Studio").
2. Open **Google Auth Platform → Get started**. Enter the app name and your support email, choose Audience
   **External**, and finish.
3. Open **Clients → Create client → Web application**.
   - Authorized JavaScript origins: `https://chapmjs.github.io`
   - Authorized redirect URIs: `https://<your-project-ref>.supabase.co/auth/v1/callback`
4. Copy the Client ID and Client secret into Supabase under **Authentication → Sign In / Providers → Google**, and turn
   it on.
5. Back in Google, open **Audience** and click **Publish app** so the status reads **In production**. While it says
   "Testing", only accounts you list as test users can sign in.

Students see a Google screen saying they're signing in to `<ref>.supabase.co`. That's expected. Google's optional
brand verification can show "TBL Studio" instead.

If a student signs in with a different Google account than the one on your roster (for example a personal Gmail), the
Roster tab lists them under **Signed in but not on this roster**. Match them to their roster entry in one click.

### 3. Run locally
```bash
npm install
cp .env.example .env.local      # paste your URL + publishable key
npm run dev                     # http://localhost:5173
```

### 4. Publish (GitHub Pages)
1. Push this folder to a new GitHub repo.
2. In the repo, go to **Settings → Pages → Source: GitHub Actions**.
3. Under **Settings → Secrets → Actions**, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (paste the `sb_publishable_…` key as its value).
4. Every push to `main` runs the database tests, builds the site and publishes it.

Netlify and Cloudflare Pages also work: the build command is `npm run build` and the output folder is `dist`.

---

## Team photos and the projector's Team work view
Teams can add photos to their notepad (📷 Add photo — on a phone this offers the camera), e.g. of a whiteboard.
Photos are private to the team and instructors, shrunk before upload, and stored in Supabase Storage.
On the projector, **Team work** shows every team's notepad and photos for the current question; click a team to show it alone.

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
- **Peer evaluation, built:** after each tRAT or application exercise, students rate each teammate 1–5 on "came prepared" and "contributed", with an optional comment for the teammate (released anonymously) and an optional private note to you. The Peer evaluations tab shows course-wide averages.
- **Peer evaluation, still to add (TEAMMATES-style end-of-unit eval):** a contribution rating (equal share ± %), rubric questions,
  comments addressed to the teammate or only to you, self-evaluation, anonymous release, and reminders to anyone who
  hasn't submitted.
- **Canvas:** grade CSV matched to a Canvas gradebook export, then direct grade sync using your own Canvas token.

## Backups and exports
- **Weekly database backups** to your own server: see `scripts/backup/README.md`.
- **Export course data** (button on each course page): a zip of spreadsheet files with the roster, every score, iRAT spread, team attempt, appeal, peer rating and notepad.
