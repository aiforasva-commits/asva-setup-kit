# Database backups

The Supabase project is on the Free plan, which keeps no backups we can
restore. `.github/workflows/supabase-backup.yml` makes our own: every night at
02:37 UTC it copies the whole `public` schema (every table and its rows, the
row level security rules, grants, views and functions), encrypts it, and keeps
it on that night's run for 35 days. If a night fails, it opens a GitHub issue
called "Supabase backup failed".

The backup is encrypted with [age](https://github.com/FiloSottile/age) to a
public key. Only the matching private key can open it, and that key is never
on GitHub. **If the private key is lost, the backups can't be opened**, so keep
it in the password manager.

Not included: Supabase Auth users (not used), the `share-images` Storage
bucket (rebuilt by the share-images workflow), and project settings.

## One-time setup

1. **Make the key pair** on your own computer (install `age` first:
   `brew install age` on a Mac, `winget install FiloSottile.age` on Windows):

   ```bash
   age-keygen -o asva-backup-key.txt
   ```

   It prints `Public key: age1…`. Put the whole file `asva-backup-key.txt` in
   the password manager, then delete it from the computer.

2. **GitHub → the repo → Settings → Secrets and variables → Actions:**
   - **Variables** tab → New repository variable: name
     `BACKUP_AGE_RECIPIENT`, value the `age1…` public key.
   - **Secrets** tab → New repository secret: name `SUPABASE_DB_URL`, value
     the connection string from Supabase → **Connect** (top of the project
     page) → **Session pooler**, with `[YOUR-PASSWORD]` replaced by the
     database password. Use the Session pooler one: GitHub's machines can't
     reach the "Direct connection" address.

3. **Run it once:** Actions → Supabase Backup → Run workflow. A green run
   with an `asva-supabase-…` artifact at the bottom of its page means it
   worked.

## Downloading a backup

Actions → Supabase Backup → pick a night → **Artifacts** → download. The zip
contains `asva-supabase-<date>.dump.age`.

## Restoring

You need `pg_restore` 17 (PostgreSQL client tools) and the private key.

```bash
age --decrypt -i asva-backup-key.txt -o asva.dump asva-supabase-<date>.dump.age
```

```bash
pg_restore --no-owner --dbname "<connection string of the database to restore into>" asva.dump
```

Restoring into a new, empty Supabase project prints 4 errors that can be
ignored: `schema "public" already exists` and three `permission denied to
change default privileges`. Afterwards, delete `asva.dump`: it holds members'
details unencrypted.

To restore over the live project after an accident, ask before doing it:
restoring into a database that still has the tables needs `--clean`, which
drops them first.

Tested on 7 Dec 2026 against a local Supabase: back up, encrypt, decrypt and
restore into an empty database gave identical row counts, rules and table
locks.
