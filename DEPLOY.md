# Deploying a public demo

HaLeeCo is built to run entirely local-first, but the server can also run in
a single container for a hosted, no-login demo — useful for showing the
project to someone who isn't going to clone and run it themselves.

## What demo mode changes

Setting `DEMO_MODE=true` makes the server seed a small sample deck (a dozen
or so real public problems across LeetCode, Codeforces, and HackerRank) on
first boot if the database is empty, so a fresh deploy has something to show
immediately with no LeetCode login required. It only seeds once — if the
database already has problems, it's a no-op.

Real account features (Connect LeetCode, Sync Mine) still work if a visitor
wants to try them, but obviously require their own LeetCode session — they
aren't part of what demo mode sets up.

## AI features on a public deploy: bring-your-own-key

If you deploy this publicly, do **not** set `GEMINI_API_KEY` on the hosting
platform — every visitor's AI-generated solutions/quizzes would draw down
your own personal Gemini quota. Instead, leave it unset: the client shows a
"SET AI KEY" button (sidebar) / "Use your own Gemini key" prompt (Add Cards
panel) that lets each visitor paste their own free key
(https://aistudio.google.com/apikey). It's stored only in their browser's
localStorage and sent only as a per-request header on their own AI calls —
never persisted anywhere server-side. Without a key, everything still works
except AI generation; cards just get blank code instead.

## Build and run locally with Docker

```bash
docker build -t haleeco .
docker run -p 5174:5174 -e DEMO_MODE=true haleeco
```

Then open http://localhost:5174 — the same container serves both the API
and the built client.

To carry over AI-generated solutions/quizzes, pass a Gemini key:

```bash
docker run -p 5174:5174 -e DEMO_MODE=true -e GEMINI_API_KEY=your-key haleeco
```

The SQLite database lives inside the container at `/app/server/flashcards.db`
by default, so it resets on every redeploy — fine for a demo, mount a volume
at `/app/server` if you want it to persist.

## Hosting it publicly (free tier)

Any platform that can run a Dockerfile and give you a public URL works.
Render, Fly.io, and Railway all have free tiers as of this writing:

1. Push this repo to GitHub (already done if you're reading this from there).
2. Create a new "Web Service" (Render) / "app" (Fly.io) / project (Railway)
   pointed at the repo — most of these auto-detect the `Dockerfile`.
3. Set environment variables on the platform's dashboard:
   - `DEMO_MODE=true`
   - `HOST=0.0.0.0` (already the Docker image default, only needed if the
     platform overrides it)
   - `GEMINI_API_KEY=...` (optional, for AI-generated solutions/quizzes)
4. Deploy. First boot will take a bit longer than usual while it seeds the
   demo deck (a dozen or so requests to the judges' public APIs).

None of this requires creating any accounts here in this session — it's a
few clicks on whichever platform you pick.

### Fastest path: Render Blueprint

This repo includes a `render.yaml` at the root, so Render can create and
configure the service for you instead of doing step 2-3 above by hand:

1. Go to https://dashboard.render.com/blueprints and click "New Blueprint
   Instance".
2. Connect your GitHub account (first time only) and pick this repo.
3. Render reads `render.yaml` and pre-fills the service (Docker runtime,
   `DEMO_MODE=true`, `HOST=0.0.0.0`, port 5174) — no fields to fill in.
   Don't add a `GEMINI_API_KEY` yourself here; see "bring-your-own-key"
   above for why.
4. Click "Apply". Render builds the image and gives you a permanent
   `https://<something>.onrender.com` URL — bookmark that instead of
   running the app locally each time.

Free-tier web services on Render spin down after 15 minutes idle and take
~30-60s to wake back up on the next request — expect that cold-start delay
the first time you open the link after a while.

## Making data persist on the free tier

By default the SQLite database lives only inside the container's own
filesystem, so it's wiped on every redeploy **and** every time a Render free
web service spins down after 15 minutes idle and respins on your next
visit — that respin is a brand-new container with an empty database, which
looks exactly like "yesterday's solved problems disappeared." Render's
persistent disks require a paid plan, so the free-tier fix is
[Litestream](https://litestream.io): it streams the SQLite file's changes to
a free S3-compatible bucket in the background and restores from it on
startup, with zero app code changes. It's already built into the Dockerfile
(`docker-entrypoint.sh`) — it only activates once you set
`LITESTREAM_REPLICA_URL`; without it, behavior is unchanged from before.

Cloudflare R2 has a free tier (10GB storage, no egress fees) and works well
for this:

1. Create an R2 bucket at https://dash.cloudflare.com → R2 → "Create bucket"
   (any name, e.g. `haleeco-db`).
2. Create an API token: R2 → "Manage API tokens" → "Create API token" with
   "Object Read & Write" permission, scoped to that bucket. Copy the Access
   Key ID and Secret Access Key it gives you — the secret is shown once.
3. Note your R2 **Account ID** (Cloudflare dashboard sidebar) — you'll need
   it for the endpoint URL below.
4. On Render, open your service → Environment, and set:
   - `LITESTREAM_REPLICA_URL` =
     `s3://haleeco-db/flashcards.db?endpoint=https://<ACCOUNT_ID>.r2.cloudflarestorage.com&region=auto`
     (swap in your bucket name and account ID)
   - `LITESTREAM_ACCESS_KEY_ID` = the Access Key ID from step 2
   - `LITESTREAM_SECRET_ACCESS_KEY` = the Secret Access Key from step 2
5. Redeploy. First boot with an empty bucket seeds/creates the DB as usual;
   from then on every write streams to R2, and any future cold start
   restores from it before the server starts.

Any other S3-compatible provider (Backblaze B2, AWS S3, MinIO) works the
same way — just adjust the `LITESTREAM_REPLICA_URL` per
[Litestream's S3 docs](https://litestream.io/guides/s3/).

## Known limitation: "Sync Companies" GitHub API rate limit

"Sync Companies" and "Browse by Company" fetch a public dataset's file list
from `api.github.com`, unauthenticated, capped at 60 requests/hour **per
source IP**. On a hosted deploy that IP is shared with other tenants of the
same platform, so this can 403 ("Could not list company data files") much
sooner than it ever would on a home network — the app now caches that file
list for an hour to minimize its own footprint, but if you still hit it,
set a `GITHUB_TOKEN` env var (a fine-grained token with no scopes, just
public repo read, from https://github.com/settings/personal-access-tokens/new)
to raise the limit to 5000/hour.

## Known limitation: Codeforces fetching inside a container

`codeforcesClient.js` shells out to `curl` to get past Cloudflare (Node's
own `fetch` and headless Chromium are both blocked there; plain `curl`
isn't, at least from a typical home/dev network). Verified locally by
actually building and running this Dockerfile: from inside a Docker
container, Cloudflare returned `403` to the same `curl` request that works
fine outside the container — almost certainly a network/TLS-fingerprint
difference for traffic coming from cloud/container IP ranges, not something
fixable by installing a different package.

In practice this means the demo seed's two Codeforces problems get silently
skipped when deployed (the seed script already tolerates per-item failures),
leaving a LeetCode + HackerRank demo deck. LeetCode and HackerRank fetching
use plain HTTPS requests and aren't affected. If you deploy this and want
Codeforces problems to actually resolve, you'd need a proxy or a different
fetch strategy for that one client — not something this session could
verify further without an actual hosting account to test against.
