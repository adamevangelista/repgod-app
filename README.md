# RepGod

RepGod is a workout tracker built to live on your iPhone home screen. Log sets and reps, load your own workout presets, run a rest timer, and see your progress for every exercise on a chart.

- **Backend:** Python + Flask, with a Postgres database (SQLite on your own computer is fine too)
- **Frontend:** plain HTML, CSS and JavaScript in `public/`, served by Flask
- **Hosting:** the app runs on [Google Cloud Run](https://cloud.google.com/run), the database on [Neon](https://neon.com). Both have free tiers.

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

```bash
pytest
```

By default the tests use a throwaway in-memory SQLite database. To test against Postgres, the way GitHub does, point `TEST_DATABASE_URL` at an empty database the tests are allowed to wipe:

```bash
createdb repgod_test
TEST_DATABASE_URL=postgresql://localhost:5432/repgod_test pytest
```

GitHub runs the tests against Postgres on every push and pull request (see the **Actions** tab). A red ✗ means something broke. Don't merge until it's green.

### Changing the database tables

If you change a model in `app.py`, create a migration and commit it along with your code change:

```bash
flask db migrate -m "describe the change"
flask db upgrade
```

The new migration runs automatically when the next version starts on Cloud Run.

---

## Settings (environment variables)

| Variable | Required | What it does |
|---|---|---|
| `DATABASE_URL` | Yes, in the cloud | Where the data lives. Paste your Neon connection string. Left empty, the app uses a local SQLite file. |
| `SECRET_KEY` | Yes, in the cloud | Signs login cookies. It must be long, random and secret. If you change it, everyone gets logged out. |
| `FLASK_ENV` | Yes, in the cloud | Set to `production`. This turns on secure (HTTPS-only) login cookies. |
| `SIGNUP_CODE` | No | If set, people need this code to create an account. See [Inviting friends](#inviting-friends). |
| `PORT` | No | Cloud Run sets this for you. Locally it defaults to 5000. |
| `TEST_DATABASE_URL` | No | A Postgres database for the tests to use instead of SQLite. Never point it at your real data. |

To generate a `SECRET_KEY`:

```bash
python3 -c "import secrets; print(secrets.token_hex(32))"
```

---

## Deploy to the cloud (first time)

This takes about 20 minutes, mostly clicking through the Google Cloud console. You only do it once.

**Region:** use **us-east4 (Northern Virginia)** for Cloud Run and **AWS US East 1 (N. Virginia)** for Neon. Putting the app and the database in the same area keeps every request fast, and us-east4 is one of Cloud Run's cheapest (Tier 1) regions.

### 1. Create the database on Neon

1. Sign up at [neon.com](https://neon.com). No credit card is needed.
2. Create a project named `repgod` in region **AWS US East 1 (N. Virginia)**. The region can't be changed later.
3. Click **Connect** on the project dashboard.
4. Turn **Connection pooling off**, then copy the connection string. It looks like:
   `postgresql://neondb_owner:...@ep-something-123456.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`

   The host should **not** contain `-pooler`. Database migrations need this direct connection, and it's plenty for a handful of users.

Keep this string somewhere private. It is the password to your data.

### 2. Create a Google Cloud project with a spending alert

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in with your Google account.
2. At the top, open the project picker and click **New project**. Name it `repgod` and click **Create**. Make sure `repgod` is selected in the picker afterwards.
3. Open **Billing** from the menu and link a billing account (or create one). Google requires a card even if you stay inside the free tier.
4. Set an alert so you hear about any charges early:
   - Go to **Billing → Budgets & alerts → Create budget**.
   - Name it `repgod`. Under **Projects**, pick only `repgod`.
   - Choose **Specified amount** and enter **$5**.
   - Keep the default alert thresholds (50%, 90%, 100%), then click **Finish**.

   A budget only **emails** you. It does **not** stop spending. The settings in step 3 are what keep costs at or near $0.

### 3. Create the Cloud Run service from GitHub

1. Open **Cloud Run** from the menu. If asked, click **Enable** for the APIs it needs (Cloud Run, Cloud Build, Artifact Registry).
2. Click **Connect repo** (on some screens: **Deploy container → Service → Continuously deploy from a repository**).
3. Choose **Cloud Build** and click **Set up with Cloud Build**.
4. **Repository:** pick GitHub. Authenticate if asked, install the Google Cloud Build app on your GitHub account, select `adamevangelista/repgod-app`, accept the terms and click **Next**.
5. **Build configuration:**
   - **Branch:** `^main$`
   - **Build Type:** **Dockerfile**
   - **Source location:** `/Dockerfile`
   - Click **Save**.
6. Fill in the service settings:
   - **Service name:** `repgod`
   - **Region:** `us-east4 (Northern Virginia)`
   - **Authentication:** **Allow public access**. The app has its own login; this only lets your phone reach the page.
   - **Billing:** **Request-based**. You only pay while a request is being handled, and the free tier covers a lot.
   - **Service scaling / Auto scaling:** **Minimum number of instances `0`**, **Maximum number of instances `1`**. Zero means nothing runs (or costs anything) while you're not using it. One instance easily handles you and a few friends, and caps the worst-case cost.
   - **Ingress:** **All**
7. Expand **Containers, Volumes, Networking, Security**:
   - **Container port:** `8080`
   - **Resources:** **Memory `512 MiB`**, **CPU `1`**. The app uses about 100 MiB.
   - Check **Startup CPU boost**. It makes the app wake up faster after it has been idle.
   - **Variables & Secrets → Add variable**, four times:
     - `DATABASE_URL` = your Neon connection string from step 1
     - `SECRET_KEY` = the output of the command in [Settings](#settings-environment-variables)
     - `FLASK_ENV` = `production`
     - `SIGNUP_CODE` = optional, see [Inviting friends](#inviting-friends)
8. Click **Create**. The first build takes a few minutes. When it finishes, the service page shows a green check and a URL like `https://repgod-xxxxxxxxxx.us-east4.run.app`.

If the build fails with a permissions error, open **Cloud Build → Settings**, find the service account it lists, and turn on the **Cloud Run Admin** and **Service Account User** roles there. Then rerun the build from **Cloud Build → History**.

### 4. Stop old app images from piling up

Every deploy stores a new copy of the app (a container image) in **Artifact Registry**. The free allowance is 0.5 GB, so keep only the newest two:

1. Open **Artifact Registry → Repositories**.
2. Click the repository in `us-east4` that Cloud Build created for this service (usually `cloud-run-source-deploy`), then **Edit repository**.
3. Under **Cleanup policies**, select **Delete artifacts**.
4. **Add a cleanup policy:** name `keep-latest`, type **Keep most recent versions**, **Keep count `2`**.
5. **Add a cleanup policy:** name `delete-old`, type **Conditional delete**, **Tag state: Any**.
6. Click **Update**.

The keep policy wins over the delete policy, so only the two newest images stay. Cleanup runs in the background and takes up to a day to start.

### 5. Put it on your iPhone

1. Open the Cloud Run URL in **Safari**.
2. Sign up.
3. Tap **Share → Add to Home Screen → Add**.

RepGod now opens full screen with its own icon. If you added an older version before (for example from Railway), delete that icon and add the new one.

### 6. Delete the old Railway app

The old Railway service isn't needed anymore, and its data was going to be wiped anyway. In Railway, open the old project, go to **Settings**, and delete the project.

---

## How updates work

1. Make changes on a branch and open a pull request on GitHub.
2. Wait for the CI check to pass.
3. Merge into `main`.

Cloud Build notices the new commit on `main` and builds the Dockerfile. Cloud Run then starts the new version, which applies any new database migrations as it boots. Traffic only moves to the new version once it's up. If it fails to start, the previous version keeps serving.

Watch builds in **Cloud Build → History**, and see app logs on the Cloud Run service's **Logs** tab.

Your data is in Neon, so a deploy **never** wipes it.

The app tells your phone to check for new files on every load, so the home-screen app picks up changes after a deploy. If something still looks old, close RepGod from the app switcher and reopen it.

---

## What it costs

With the settings above, a personal app with a few friends should stay inside the free allowances and cost $0. They reset every month:

| Service | Free each month | What uses it |
|---|---|---|
| Cloud Run (request-based) | 2 million requests, 180,000 vCPU-seconds, 360,000 GiB-seconds | Only time spent actually handling requests |
| Cloud Build | 2,500 build-minutes | Each deploy takes a few minutes |
| Artifact Registry | 0.5 GB of storage | Stored app images; the cleanup policy keeps this small |
| Network | 1 GiB of outbound data within North America | Pages sent to your phone and traffic to Neon |
| Neon | 1 GB of database storage per project | Years of workout logs |

Things to know:

- **Wake-up delay.** With minimum instances at 0, the app shuts down when nobody is using it. The first tap after that takes a couple of seconds while the app starts and Neon wakes up. After that it's fast.
- **Always on costs money.** Setting minimum instances to 1 removes the delay but keeps an instance running all month, which is outside the free tier. Leave it at 0.
- **Free tiers can change.** Google and Neon can change their free allowances. Your $5 budget alert will email you if charges ever start, and **Billing → Reports** shows exactly what is being charged.

---

## Inviting friends

Anyone who finds your Cloud Run URL could sign up and use your free quota. To prevent that:

1. In Cloud Run, open the `repgod` service and click **Edit & deploy new revision**.
2. Under **Variables & Secrets**, set `SIGNUP_CODE` to something like `ironclub42`, then click **Deploy**.
3. Send that code to your friends together with the link.

The signup page asks for the code, and only people who have it can create an account. To stop new signups, change the code to a new random value and don't share it. Don't remove it: without a code, anyone with the link can sign up. Existing accounts keep working either way.

---

## Project layout

```
app.py                  Flask app: database models and API
public/                 Pages, styles, scripts, icons and the home-screen manifest
migrations/             Database migrations (Flask-Migrate / Alembic)
tests/                  Pytest tests
Dockerfile              How Cloud Build builds the app and Cloud Run starts it
.github/workflows/      CI that runs on every push
```
