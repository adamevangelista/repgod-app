# RepGod

RepGod is a workout tracker built to live on your iPhone home screen. Log sets and reps, load your own workout presets, run a rest timer, and see your progress for every exercise on a chart.

- **Backend:** Python + Flask, with a Postgres database (SQLite on your own computer is fine too)
- **Frontend:** plain HTML, CSS and JavaScript in `public/`, served by Flask
- **Hosting:** the app runs on [Railway](https://railway.com), the database on [Neon](https://neon.com). Both have free plans.

Your workouts are stored in the database, not inside the app. Redeploying or updating the code never touches them.

---

## Run it on your computer

You need Python 3.12.

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements-dev.txt

cp .env.example .env
export $(grep -v '^#' .env | xargs)

flask db upgrade
flask run --debug
```

Open http://127.0.0.1:5000 and sign up.

### Run the tests

The tests need a Postgres database to run against. Create an empty one, then point `TEST_DATABASE_URL` at it:

```bash
createdb repgod_test
export TEST_DATABASE_URL=postgresql://localhost:5432/repgod_test
pytest
```

GitHub runs the same tests automatically on every push and pull request (see the **Actions** tab). A red ✗ means something broke. Don't merge until it's green.

### Changing the database tables

If you change a model in `app.py`, create a migration and commit it along with your code change:

```bash
flask db migrate -m "describe the change"
flask db upgrade
```

The migration runs on Railway automatically the next time you deploy.

---

## Settings (environment variables)

| Variable | Required | What it does |
|---|---|---|
| `DATABASE_URL` | Yes, in the cloud | Where the data lives. Paste your Neon connection string. Left empty, the app uses a local SQLite file. |
| `SECRET_KEY` | Yes, in the cloud | Signs login cookies. It must be long, random and secret. If you change it, everyone gets logged out. |
| `FLASK_ENV` | Yes, in the cloud | Set to `production`. This turns on secure (HTTPS-only) login cookies. |
| `SIGNUP_CODE` | No | If set, people need this code to create an account. See [Inviting friends](#inviting-friends). |
| `PORT` | No | Railway sets this for you. Locally it defaults to 5000. |
| `TEST_DATABASE_URL` | Tests only | A Postgres database the tests can wipe. Never point it at your real data. |

To generate a `SECRET_KEY`:

```bash
python3 -c "import secrets; print(secrets.token_hex(32))"
```

---

## Deploy to the cloud (first time)

This takes about 10 minutes.

### 1. Create the database on Neon

1. Sign up at [neon.com](https://neon.com). No credit card is needed.
2. Create a project named `repgod`. Choose the region closest to you.
3. Click **Connect** on the project dashboard.
4. Turn **Connection pooling off**, then copy the connection string. It looks like:
   `postgresql://neondb_owner:...@ep-something-123456.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require`

   The host should **not** contain `-pooler`. Database migrations need this direct connection, and it's plenty for an app with a handful of users.

### 2. Create the app on Railway

1. Sign in at [railway.com](https://railway.com) with GitHub.
2. Click **New Project → Deploy from GitHub repo** and pick `repgod-app`. Railway sees the `Dockerfile` and uses it automatically.
   - If you already have an old RepGod project on Railway, delete it, or open its service settings and clear any custom **Start Command**. The Dockerfile now handles startup.
3. Open the service, go to **Variables**, and add:
   - `DATABASE_URL` = the Neon connection string from step 1
   - `SECRET_KEY` = the output of the command in [Settings](#settings-environment-variables)
   - `FLASK_ENV` = `production`
   - `SIGNUP_CODE` = optional, see below
4. Under **Settings**:
   - **Networking:** click **Generate Domain**. You'll get an address like `repgod-production.up.railway.app`.
   - **Deploy:** set **Healthcheck Path** to `/api/health`. Railway then waits until the app is really running before switching traffic to a new version.
5. Railway redeploys when variables change. Open the **Deployments** tab and wait for a green **Success**.

### 3. Put it on your iPhone

1. Open the Railway address in **Safari**.
2. Sign up.
3. Tap **Share → Add to Home Screen → Add**.

RepGod now opens full screen with its own icon. If you added an older version before, delete that icon and add it again.

---

## How updates work

1. Make changes on a branch and open a pull request on GitHub.
2. Wait for the CI check to pass.
3. Merge into `main`.

Railway notices the new commit on `main`, builds it, runs any new database migrations, checks `/api/health`, and only then switches over. If anything fails, the old version stays live.

Your data is in Neon, so it is **never** wiped by a deploy.

The app tells your phone to check for new files on every load, so the home-screen app picks up changes after a deploy. If something still looks old, close RepGod from the app switcher and reopen it.

---

## Free plan things to know

- **Wake-up delay.** On Railway's free plan, the app goes to sleep after several minutes with no activity. The first tap after that can take a few seconds while it wakes up. After that it's fast. Neon's database also pauses when idle and wakes in about a second.
- **Monthly credit.** Railway's free plan includes a small amount of usage each month. A sleeping app uses almost none of it, so one app with a few users should fit. If the credit runs out, the app stops until the next month. Your data is safe, because it's in Neon. Check usage under **Workspace → Usage** in Railway.
- **30-day trial first.** New Railway accounts start on a 30-day trial, then move to the free plan. During the trial the app doesn't sleep.
- **Always on.** If the wake-up delay bothers you, Railway's Hobby plan ($5/month) keeps the app awake.
- **Neon storage.** The free plan includes enough storage for years of workout logs for a few people.

---

## Inviting friends

Anyone who finds your Railway address could sign up and use your free quota. To prevent that:

1. In Railway, set the `SIGNUP_CODE` variable to something like `ironclub42`.
2. Send that code to your friends together with the link.

The signup page asks for the code, and only people who have it can create an account. To stop new signups, change or remove the code. Existing accounts keep working.

---

## Project layout

```
app.py                  Flask app: database models and API
public/                 Pages, styles, scripts, icons and the home-screen manifest
migrations/             Database migrations (Flask-Migrate / Alembic)
tests/                  Pytest tests
Dockerfile              How Railway builds and starts the app
.github/workflows/      CI that runs on every push
```
