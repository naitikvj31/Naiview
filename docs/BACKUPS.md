# Backups and restore

What we keep, how to set it up once, the monthly drill, and what to do on a bad day.

## What is kept

| What | How | Where | Kept for |
|---|---|---|---|
| Database, all of it | The provider's point-in-time recovery | The database provider | At least 7 days |
| Database, all of it | Nightly `pg_dump`, encrypted to our public key (`.github/workflows/backup.yml`) | R2 bucket `naiview-backups` | 30 days |
| `HMAC_KEY`, `ENC_KEY` | Written down | Password manager and a printed copy kept safe | As long as any backup exists |
| The backup private key | Written down | The same two places | As long as any backup exists |
| Proof files | Not backed up | R2 bucket `naiview-proofs` | Deleted within 30 days anyway |

A backup is no use without the keys. `ENC_KEY` opens email addresses and proof-file keys; `HMAC_KEY` finds an account by its email, so without it nobody can sign in. Rotating either one means taking a fresh backup the same day.

Proof files are left out on purpose. A copy would keep them longer than the 30 days we promise.

## Set up once, before launch

1. Turn on point-in-time recovery at the database provider, 7 days or more.
2. Make a database role that can only read:
   `create role naiview_backup login password '…'; grant pg_read_all_data to naiview_backup;`
3. Create the R2 bucket `naiview-backups`:
   - a lifecycle rule that deletes objects after 30 days;
   - a bucket lock of 30 days, so nobody can delete a backup early, even with a stolen token;
   - an API token with Object Read & Write on this bucket only.
4. On your own computer, run `age-keygen -o naiview-backup.key`. It prints a public key starting `age1`.
   Put the private key file in the password manager and on paper, then delete the file. Never put it on a server.
5. In GitHub, create the environment `backups` and add these secrets:
   - `BACKUP_DATABASE_URL`: a direct connection (not Hyperdrive) as `naiview_backup`;
   - `BACKUP_AGE_RECIPIENT`: the `age1…` public key;
   - `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY` and `BACKUP_R2_ENDPOINT`: from step 3.
6. Run the workflow once by hand (Actions, Nightly backup, Run workflow), then do the drill below on that file.

The workflow can write backups but never read them: only the private key opens them.

## Every month: the restore drill (about 10 minutes)

1. Download the newest file from `naiview-backups`.
2. Decrypt it: `age -d -i naiview-backup.key naiview-….dump.age > naiview.dump`
3. Start a local PostgreSQL of the same major version as production.
4. Run:
   `DATABASE_URL=postgres://localhost/postgres HMAC_KEY=… ENC_KEY=… npm run drill:restore -- --from naiview.dump`
5. It must end with "Drill passed". The newest audit entry should be less than a day old.
6. Delete `naiview.dump` and the key file.

Run `npm run drill:restore` against a copy of production the same day as any migration that changes many tables.

On 22 Dec 2026, on the test database with 4,017 products and 176,106 reviews: the dump was 11.1 MB and took 1.3 s, the restore took 4.9 s, and all 208,788 rows matched.

## On a bad day: restoring

1. Write down the time to go back to, in UTC, just before the damage. Call it T.
2. At the provider, restore to T into a new database. Leave the damaged one alone until the end, for the record.
3. Run `DATABASE_URL=<new> npm run db:migrate`, in case T was before a migration.
4. Point Hyperdrive at the new database.
5. Put back what people asked for after T:
   - export the Worker logs since T with `msg = "privacy ledger"` as JSON;
   - `DATABASE_URL=<new> npx tsx scripts/privacy-replay.ts logs.json --since <T>` to see the list;
   - the same with `--apply` to put back delete requests and every Keep my account.
6. Erasures done after T come back, but only briefly: their date has passed, so housekeeping erases them again within the hour. After an hour, check that `select count(*) from identity.users where delete_at < now()` returns 0.
7. Expect these side effects:
   - Anything written after T is lost: reviews, replies, decisions and sign-ups.
   - Proof files for reviews decided after T are gone, so moderators must ask for them again.
   - A few emails sent just before T may go out twice.
8. Losing data people gave us can count as a personal data breach under the DPDP Act. Ask the lawyer the same day whether the Data Protection Board and the people affected must be told.
