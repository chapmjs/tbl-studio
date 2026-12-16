# Weekly database backups (home server)

`tbl-backup.sh` saves a full copy of each TBL Studio database once a week. It uses Docker to run Postgres's own
export tool, so there's nothing else to install. Files are compressed, dated, readable only by you, and the newest
26 per project are kept (about six months).

## 1. Get each project's connection string
In Supabase, click **Connect** at the top of the project, choose **Session pooler**, and copy the URI. It looks like:

```
postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-us-west-1.pooler.supabase.com:5432/postgres
```

Replace `[YOUR-PASSWORD]` with the database password from when you created the project. If you don't have it,
reset it under **Settings → Database**. Use the *Session pooler* string, not "Direct connection": the direct one
needs IPv6, which most home internet connections don't have.

## 2. Install the script and config
```bash
sudo cp scripts/backup/tbl-backup.sh /usr/local/bin/tbl-backup
sudo chmod 755 /usr/local/bin/tbl-backup
mkdir -p ~/.config
cp scripts/backup/tbl-backup.env.example ~/.config/tbl-backup.env
chmod 600 ~/.config/tbl-backup.env
nano ~/.config/tbl-backup.env        # paste your connection strings and pick BACKUP_DIR
```

Your user must be able to run Docker (`docker run hello-world` works without sudo). Otherwise run the job as root
and put the config in `/root/.config/`.

## 3. Test it once
```bash
tbl-backup
ls -lh /mnt/t7/tbl-backups/*/        # or wherever BACKUP_DIR points
```

## 4. Schedule it weekly
`crontab -e`, then add (Sundays at 3:17 am):
```
17 3 * * 0  /usr/local/bin/tbl-backup >> $HOME/tbl-backup.log 2>&1
```
If the T7 drive isn't always mounted, point `BACKUP_DIR` at an internal disk and copy to the T7 with your existing
backup job.

## Restoring
Into a **new, empty** Supabase project:
1. Run `supabase/schema.sql` and every file in `supabase/migrations/` in the SQL Editor (this creates the tables).
2. Load the data, replacing the connection string with the new project's:
   ```bash
   docker run --rm -i postgres:17 pg_restore --data-only --disable-triggers --no-owner \
     -d "postgresql://postgres.NEWREF:PASSWORD@aws-0-...pooler.supabase.com:5432/postgres" \
     < /mnt/t7/tbl-backups/personal/personal-2027-01-10.dump
   ```
Students sign in again as usual. Their work is tied to their email address, so nothing else needs reconnecting.

To look inside a backup without restoring it:
```bash
docker run --rm -i postgres:17 pg_restore --list < personal-2027-01-10.dump | head -40
```

## Privacy
These files contain student records. Keep `BACKUP_DIR` on a drive only you can read, delete old semesters on the
same schedule as the live data (see the privacy policy), and don't copy backups into the GitHub repo.
