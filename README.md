# Commitment Boxes

A personal task, schedule and grade tracker for the things you've committed to. It runs as an installable
web app on a phone and a computer, and a small server job sends notifications and syncs Moodle.

## What it does

- **Today, Timeline, Boxes, Grades.** Tabs on a phone, one long page on a computer (switch in Settings).
- **Notifications.** A morning schedule, a heads-up about tomorrow, and a reminder before each event.
- **Moodle sync.** Once a week (and on demand) it reads your Moodle calendar link and adds each deadline as a task in the module box with the matching module code. It never deletes anything, and a task you delete stays deleted.
- **Calendar feed.** Subscribe in the iPhone Calendar app to see events and due dates in the Calendar widget, including on the lock screen.
- **Grade tracker.** Enter each module's assessments, weights and marks. It works out the average the rest of your work needs to reach a 2:1 or a First, for the current year and for the whole degree.

## How it fits together

| Piece | Where | Does |
| --- | --- | --- |
| The app | `index.html`, `js/`, `styles.css` (static files, GitHub Pages) | Everything you see. No build step. |
| Database and sign-in | Supabase (Postgres, Auth, Realtime) | Stores your data, one user per row, protected by row-level security. |
| `cb` function | `supabase/functions/cb` (Supabase Edge Function) | `/tick` every 5 minutes (notifications, weekly Moodle sync), `/sync`, `/push-test`, `/feed`. |
| Scheduler | `pg_cron` calling `/tick` with a secret | Runs the function every 5 minutes. |
| Service worker | `sw.js` | Shows notifications and lets the app open offline. |

`config.js` holds three **public** values (Supabase address, public key, notification public key). The
database is protected by sign-in and row-level security, not by hiding these.
Your Moodle link is stored in a table the app cannot read back (`private_settings`); only the server can.

## Setup

1. Create a Supabase project. Run `supabase/migrations/0001_init.sql` in its SQL editor.
2. In Authentication, allow email sign-ups, create your account in the app, then turn sign-ups off.
3. Generate notification keys: `npx web-push generate-vapid-keys`.
4. Set the function secrets `VAPID_PUBLIC`, `VAPID_PRIVATE`, `VAPID_SUBJECT` (`mailto:you@example.com`) and `CRON_SECRET` (any long random string), then deploy: `supabase functions deploy cb`.
5. Schedule the function (replace the placeholders):
   ```sql
   create extension if not exists pg_cron; create extension if not exists pg_net;
   select cron.schedule('cb-tick', '*/5 * * * *', $$ select net.http_post(
     url := 'https://YOUR-PROJECT.supabase.co/functions/v1/cb/tick',
     headers := jsonb_build_object('x-cron-secret', 'YOUR-CRON-SECRET', 'Content-Type', 'application/json'),
     body := '{}'::jsonb) $$);
   ```
6. Put your Supabase address, anon key and VAPID public key in `config.js`, and publish the folder with GitHub Pages.
7. Optional: copy existing data across with `scripts/import-data.mjs`.

## iPhone

Open the site in **Safari**, tap Share, then **Add to Home Screen**, and open it from the Home Screen icon.
Notifications on iPhone only work from the Home Screen app (iOS 16.4 or later), not from a normal browser tab.
In Settings (inside the app), turn notifications on and press Send a test.

## Tests

```
npm test
```

Covers the server logic (`supabase/functions/cb/lib.js`: schedules, reminders, Moodle parsing and matching,
calendar feed) and the grade maths (`js/grades-math.js`). Change the version in `sw.js` whenever you change
a file it caches.
