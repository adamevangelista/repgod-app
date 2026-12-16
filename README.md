# RepGod

RepGod is a workout tracker built to live on your iPhone home screen. Log sets and reps, load your own workout presets, run a rest timer, and see your progress for every exercise on a chart.

- **Backend:** Python + Flask, with a Postgres database (SQLite on your own computer is fine too)
- **Frontend:** plain HTML, CSS and JavaScript in `public/`, served by Flask
- **Hosting:** the app runs on a free [Oracle Cloud](https://www.oracle.com/cloud/free/) server behind [Caddy](https://caddyserver.com) for HTTPS, and the database on [Neon](https://neon.com). Both are free.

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

The new migration runs automatically when the next version starts on the server.

---

## Settings (environment variables)

| Variable | Required | What it does |
|---|---|---|
| `DATABASE_URL` | Yes, in the cloud | Where the data lives. Paste your Neon connection string. Left empty, the app uses a local SQLite file. |
| `SECRET_KEY` | Yes, in the cloud | Signs login cookies. The setup script generates one for you. It must be long, random and secret. If you change it, everyone gets logged out. |
| `FLASK_ENV` | Yes, in the cloud | `production` turns on secure (HTTPS-only) login cookies. The server setup sets it for you. |
| `SIGNUP_CODE` | No | If set, people need this code to create an account. See [Inviting friends](#inviting-friends). |
| `DOMAIN` | On the server | The web address Caddy gets an HTTPS certificate for, like `repgod.duckdns.org`. |
| `PORT` | No | The server setup sets this to 8080. Locally it defaults to 5000. |
| `TEST_DATABASE_URL` | No | A Postgres database for the tests to use instead of SQLite. Never point it at your real data. |

To generate a `SECRET_KEY`:

```bash
python3 -c "import secrets; print(secrets.token_hex(32))"
```

---

## Deploy to the cloud (first time)

This takes about 30 minutes, and you only do it once. The app runs on a free **Oracle Cloud** server, and your data lives in a free **Neon** database.

How it fits together: the Oracle server runs two containers. **Caddy** handles HTTPS: it gets and renews the certificate automatically. It passes requests to the **RepGod app**, which reads and writes your data in Neon. Because the data isn't on the server, you can rebuild or replace the server any time without losing a single workout.

**Regions:** create your Oracle account with home region **US East (Ashburn)** and the Neon database in **AWS US East 1 (N. Virginia)**. They're in the same area, which keeps every request fast. Oracle's home region can't be changed later.

### 1. Create the database on Neon

1. Sign up at [neon.com](https://neon.com). No credit card is needed.
2. Create a project named `repgod` in region **AWS US East 1 (N. Virginia)**. The region can't be changed later.
3. Click **Connect** on the project dashboard.
4. Turn **Connection pooling off**, then copy the connection string. It looks like:
   `postgresql://neondb_owner:...@ep-something-123456.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`

   The host should **not** contain `-pooler`. Database migrations need this direct connection, and it's plenty for a handful of users.

Keep this string somewhere private. It is the password to your data.

### 2. Get a free web address from DuckDNS

Your phone needs HTTPS, and HTTPS needs a domain name.

1. Go to [duckdns.org](https://www.duckdns.org) and sign in (GitHub works).
2. Add a subdomain, for example `repgod`. You get `repgod.duckdns.org`.
3. Copy the **token** shown at the top of the page. The setup script uses it to keep the address pointed at your server.

If you own a domain instead, add an **A record** pointing to the server's public IP address once you have it (step 4), and use that domain in step 6.

### 3. Create your Oracle Cloud account

1. Sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/). Choose **US East (Ashburn)** as your home region. Oracle asks for a card to verify you, but Always Free resources cost nothing.
2. **Recommended: upgrade to Pay As You Go** (**Billing → Upgrade and Manage Payment**). You keep the same free resources and only pay for things outside them. Oracle can reclaim Always Free servers it considers idle, and upgrading is the commonly recommended way to avoid that.
3. If you upgrade, set a spending alert: **Billing → Budgets → Create Budget**, amount **$1**, with an alert at 100%. A budget only emails you. It doesn't stop spending.

### 4. Create the server

1. In the Oracle console, open **Compute → Instances → Create instance**. Name it `repgod`.
2. **Image:** click **Change image** and pick **Canonical Ubuntu 24.04**.
3. **Shape:** click **Change shape**, then:
   - First choice: **Ampere → VM.Standard.A1.Flex** with **1 OCPU and 2 GB memory**. That's plenty for RepGod. A small size also matters because Oracle counts low memory use toward deciding a server is idle (see [What it costs](#what-it-costs)).
   - If Oracle says it's **out of capacity**, try another availability domain, or use **Specialty and previous generation → VM.Standard.E2.1.Micro**. That's a small AMD server, but it's enough for RepGod.

   Both show an **Always Free-eligible** label.
4. **Networking:** let it create a new virtual cloud network with a **public subnet**, and make sure **Automatically assign public IPv4 address** is on.
5. **SSH keys:** choose **Generate a key pair for me** and click **Save private key**. You need this file to log in. Keep it safe.
6. Click **Create**. When the instance shows **Running**, copy its **Public IP address**.

### 5. Open the web ports in Oracle's network

Oracle blocks web traffic at the network level until you allow it.

1. On the instance page, click the **subnet** name, then open its **Security** tab (older consoles: **Security Lists**). Click the **Default Security List**.
2. Click **Add Ingress Rules** and add a rule:
   - **Source CIDR:** `0.0.0.0/0`, **IP Protocol:** TCP, **Destination Port Range:** `80`
3. Add a second rule the same way with **Destination Port Range** `443`.
4. Optional, for faster HTTP/3: a third rule with **IP Protocol** UDP and **Destination Port Range** `443`.

The server has a second firewall of its own. The setup script opens that one for you.

### 6. Run the setup script on the server

On your computer, log in to the server. Use the exact name of the key file you saved in step 4 and your server's IP address:

```bash
chmod 400 ~/Downloads/ssh-key-2026-12-16.key
ssh -i ~/Downloads/ssh-key-2026-12-16.key ubuntu@YOUR.SERVER.IP
```

Then, on the server:

```bash
curl -fsSL https://raw.githubusercontent.com/adamevangelista/repgod-app/main/deploy/setup.sh -o setup.sh
less setup.sh
sudo bash setup.sh
```

The script asks for:
- your Neon connection string from step 1
- the web address, like `repgod.duckdns.org`
- a signup code, which is optional; see [Inviting friends](#inviting-friends)
- your DuckDNS token, if you use a DuckDNS address

Then it:
1. adds swap memory, which helps small servers build the app
2. installs Docker and opens the server's own firewall
3. downloads RepGod to `/opt/repgod`
4. saves your settings in `/opt/repgod/.env` with a new random `SECRET_KEY`
5. builds the app and starts it with HTTPS

The first build takes a few minutes. When it finishes, it checks that your site answers over HTTPS. It then prints your web address and the four values for the next step.

**If setup stops with an error,** read the message. It usually means a mistyped Neon connection string. Fix your settings with `sudo nano /opt/repgod/.env` and run `sudo bash setup.sh` again. It's safe to run as many times as you need.

When it's done, **log out of the server and back in**, so your account can run `docker` commands. Then open the web address. You should see the RepGod login page with a padlock in the address bar.

### 7. Turn on automatic deploys

In GitHub, open the repository's **Settings → Secrets and variables → Actions** and click **New repository secret** for each of the four values the script printed:

| Name | Value |
|---|---|
| `ORACLE_HOST` | your web address, like `repgod.duckdns.org` |
| `ORACLE_USER` | `ubuntu` |
| `ORACLE_KNOWN_HOSTS` | the line starting with your web address, then `ssh-ed25519` |
| `ORACLE_SSH_KEY` | everything from `-----BEGIN OPENSSH PRIVATE KEY-----` to `-----END OPENSSH PRIVATE KEY-----`, including those lines |

That key can only run RepGod's update script on the server. It can't open a shell or do anything else. The `ORACLE_KNOWN_HOSTS` value makes sure GitHub only ever sends updates to your real server.

Once all four secrets are saved, delete the server's copy of the key:

```bash
sudo rm /root/repgod-deploy-key
```

### 8. Put it on your iPhone

1. Open your web address in **Safari**.
2. Sign up.
3. Tap **Share → Add to Home Screen → Add**.

RepGod now opens full screen with its own icon. If you added an older version before, from Railway or Cloud Run, delete that icon first.

### 9. Remove old hosting

- **Railway:** open the old project, go to **Settings**, and delete the project.
- **Google Cloud Run**, if you set it up: delete the `repgod` service in Cloud Run, the trigger in **Cloud Build → Triggers**, and the repository in **Artifact Registry**. Or shut down the whole `repgod` project under **IAM & Admin → Settings**.

---

## How updates work

1. Make changes on a branch and open a pull request on GitHub.
2. Wait for the CI check to pass.
3. Merge into `main`.

After the tests pass on `main`, GitHub's **deploy** job logs in to the server and runs `deploy/update.sh` for the exact commit that passed. That script:
1. downloads the new code
2. rebuilds the app container
3. restarts it, applying any new database migrations as it starts
4. waits for the app to start
5. checks the database connection once

The deploy job then checks `https://your-address/api/health`. If anything fails, the job turns red in the **Actions** tab, with the app's recent logs.

Between deploys, Docker checks every 30 seconds that the app is running, using `/api/live`. That check doesn't touch the database, so Neon can go to sleep when nobody is using RepGod and your free allowance lasts all month.

Expect a few seconds of downtime while the new version starts. Your data is in Neon, so a deploy **never** wipes it.

The app tells your phone to check for new files on every load, so the home-screen app picks up changes after a deploy. If something still looks old, close RepGod from the app switcher and reopen it.

### Working on the server

Log in with `ssh -i your-key ubuntu@your-address`, then:

```bash
cd /opt/repgod
bash deploy/update.sh
docker compose -f deploy/compose.yml --env-file .env logs -f app
docker compose -f deploy/compose.yml --env-file .env ps
nano .env
docker compose -f deploy/compose.yml --env-file .env up -d
```

These commands, in order:
1. deploy the latest `main` by hand
2. follow the app's logs; press Ctrl+C to stop
3. show what's running
4. edit settings, for example `SIGNUP_CODE`
5. restart with the new settings

If the server is ever lost or reclaimed, create a new one (steps 4 to 6) and update the `ORACLE_KNOWN_HOSTS` and `ORACLE_SSH_KEY` secrets. Your data is still in Neon.

### Troubleshooting

- **The site doesn't load at all.**
  - Check the two ingress rules from step 5.
  - Check that your web address points to the server's current public IP. On duckdns.org, the IP shown next to your subdomain should match the instance page.
- **The site stopped loading after following another guide.** Some Oracle guides tell you to run `netfilter-persistent reload` or `iptables-restore`. Those wipe Docker's network rules while it's running. Fix it with `sudo systemctl restart docker`. Also avoid `netfilter-persistent save` while Docker is running: it saves Docker's temporary rules into the firewall file.
- **A deploy failed in GitHub Actions.**
  - Open the failed run, then the **deploy** step. It shows the app's recent logs.
  - "can't reach the database" means `DATABASE_URL` in `/opt/repgod/.env` is wrong, or Neon is down.
  - A failed deploy can leave the site down, because the old version is stopped before the new one starts. Fix the problem, then click **Re-run jobs** on the failed run, or run `bash /opt/repgod/deploy/update.sh` on the server.

---

## What it costs

A personal app with a few friends fits inside the free allowances, so it costs $0:

| Service | Free | What uses it |
|---|---|---|
| Oracle Compute (Always Free) | Arm (Ampere A1): 2 OCPUs and 12 GB in total. Or up to 2 small AMD servers (1 GB each) | The server that runs the app and Caddy |
| Oracle Block Volume | 200 GB total | The server's disk (about 50 GB) |
| Oracle outbound data | 10 TB per month | Pages sent to your phone |
| DuckDNS | Free | Your web address |
| Neon | 1 GB of database storage per project | Years of workout logs |

Things to know:

- **No wake-up delay.** The server is always on, so the app opens instantly. Neon puts the database to sleep after a few minutes without use, to save your free compute hours, so the first tap after a break can take a moment.
- **Idle reclaiming.** Oracle may reclaim an Always Free server if, over 7 days, its CPU use (95th percentile), network use and, on Arm servers, memory use are all below 20%. A small app will always have low CPU use. Two things help:
  - Keep the Arm server at 2 GB of memory.
  - Upgrade to Pay As You Go (step 3), which is the commonly recommended protection.

  If it happens anyway, your data is safe in Neon, so just create a new server.
- **Free tiers can change.** Oracle reduced its Arm limits in 2026, and Neon can change its plans too. Check **Billing → Cost Analysis** in Oracle now and then.

---

## Inviting friends

Anyone who finds your web address could sign up. To prevent that:

1. Log in to the server and run `nano /opt/repgod/.env`.
2. Add a line like `SIGNUP_CODE='ironclub42'` and save with Ctrl+O, Enter, then Ctrl+X.
3. Run `cd /opt/repgod && docker compose -f deploy/compose.yml --env-file .env up -d`.
4. Send the code to your friends along with the link.

The signup page asks for the code, and only people who have it can create an account. To stop new signups, change the code to a new random value and don't share it. Don't remove it: without a code, anyone with the link can sign up. Existing accounts keep working either way.

---

## Project layout

```
app.py                  Flask app: database models and API
public/                 Pages, styles, scripts, icons and the home-screen manifest
migrations/             Database migrations (Flask-Migrate / Alembic)
tests/                  Pytest tests
Dockerfile              How the app container is built and started
deploy/                 Oracle server setup: Docker Compose, Caddy (HTTPS), setup and update scripts
.github/workflows/      CI: tests on every push, deploys to the server from main
```
