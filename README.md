# TikTok LIVE Song Request Bot

> Let your TikTok LIVE viewers pick the music — `!sr <song>` in chat drops the track straight into your Spotify queue, with a real-time on-stream overlay.

## Overview

When you're gaming on a TikTok LIVE, viewers want a say in the soundtrack — but there's no built-in way to hand them the aux. This bot reads your LIVE chat over TikTok's Webcast WebSocket, turns `!sr` comments into Spotify queue additions, and renders a live "now playing + up next" widget you drop into TikTok LIVE Studio. Everything is real-time: WebSocket chat ingest in, Socket.IO overlay updates out.

## Features

- 🎧 **Chat-driven requests** — viewers type `!sr Blinding Lights`, the track lands in your Spotify queue.
- 🧊 **Per-viewer cooldowns** — configurable rate limiting keeps one person from hogging the queue.
- 🧹 **De-duplication + size cap** — the same track can't be queued twice; the queue won't grow unbounded.
- 📺 **Real-time overlay** — transparent now-playing card + up-next list, updated instantly via Socket.IO.
- 🔁 **Resilient** — auto-reconnects to TikTok on drops; refreshes Spotify tokens transparently.
- 🛡️ **Graceful failure** — no active device, non-Premium accounts, and expired tokens are surfaced clearly, never crash the bot.

## Tech Stack

| Concern       | Choice                              | Why                                             |
| ------------- | ----------------------------------- | ----------------------------------------------- |
| Runtime       | Node.js 18+ · TypeScript (strict)   | Type-safe, modern `fetch` built in              |
| Chat ingest   | `tiktok-live-connector` v2          | Maintained; read-only, no login required        |
| Sign server   | Euler Stream API key                | v2 needs it to open the Webcast WebSocket       |
| Music API     | Spotify Web API (`fetch`, no SDK)   | `add to queue` endpoint (Premium)               |
| Realtime      | Express + Socket.IO                 | Push overlay updates without polling            |
| Validation    | Zod                                 | Fail-fast env + input validation                |

## How It Works

```
                         ┌──────────────────────────────┐
  TikTok LIVE chat ──WS──▶ tiktok/listener.ts           │
                         │   (emits typed CHAT events)   │
                         └──────────────┬────────────────┘
                                        │ comment
                                        ▼
                         ┌──────────────────────────────┐
                         │ commands/parser + cooldown    │
                         │  → is it !sr? allowed? args?  │
                         └──────────────┬────────────────┘
                                        │ query string
                                        ▼
        ┌───────────────┐   uri   ┌──────────────────────┐
        │ spotify/client│◀────────│ queue/queue.ts        │
        │ search + queue│────────▶│  (state: [] + caps)   │
        └───────┬───────┘         └──────────┬────────────┘
                │ REST                        │ queue:update
                ▼                             ▼
        ┌───────────────┐         ┌──────────────────────┐
        │  Spotify API  │         │ server (Express+IO)   │
        │  (Premium)    │         │  serves /overlay      │──▶ LIVE Studio
        └───────────────┘         │  emits socket events  │     (Link source)
                                  └──────────────────────┘
```

## Getting Started

### Prerequisites

- **Node.js 18+** (uses the built-in `fetch`).
- **Euler Stream API key** — free tier at [eulerstream.com](https://www.eulerstream.com); `tiktok-live-connector` v2 uses it as the sign key.
- **Spotify app** — create one at the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). Register the redirect URI **exactly** as `http://127.0.0.1:8888/callback`.
  - ⚠️ Spotify no longer accepts `http://localhost` — you must use the loopback IP `127.0.0.1`.
- **Spotify Premium** — the `add to queue` endpoint is Premium-only (free accounts get `403`).

### Installation

```bash
git clone <your-repo-url> tiktok-song-bot
cd tiktok-song-bot
npm install
cp .env.example .env    # then fill in your values
```

### Running

```bash
npm run dev
```

Then, in order:

1. Open **`http://127.0.0.1:8888/login`** once to authorize Spotify (redirects back with "Spotify connected").
2. Start playing something in the Spotify app so there's an **active device** (queueing needs one).
3. Open **`http://127.0.0.1:8888/overlay`** — this is the URL you add to LIVE Studio.
4. Go live and type `!sr <song>` in your own chat to test end-to-end.

> This bot runs **locally**, not in the cloud — the overlay is captured by LIVE Studio on the same machine, and Spotify's queue endpoint targets your active local device. Hosting it remotely would break device control.

### Running lean while live (recommended)

`npm run dev` keeps a file watcher + transpiler alive (~3 Node processes, ≈175 MB). For actual streams, double-click **`start-bot.cmd`** instead — it runs the compiled build as a single Node process (≈75 MB), no VS Code or terminal setup needed. It auto-builds on first run; after changing code, run `npm run build` once to refresh it.

### One-tap setup & sharing

The bot is friend-proof: double-click **`Start Song Bot.vbs`** and it runs **windowless** — no console; the browser dashboard at `http://127.0.0.1:8888/` is the whole UI (status lights, activity feed, "Stop the bot" link; logs go to `bot.log`). On first run it opens a **setup wizard in the browser** — no file editing. The Spotify login is **remembered across restarts** (`.spotify-tokens.json`). Double-clicking while it's already running just reopens the dashboard. `start-bot.cmd` still exists for a visible-console troubleshooting run.

To give the bot to someone else, double-click **`package-for-friend.cmd`** — it bundles the app, dependencies, and a portable Node.js runtime into `TikTok-Song-Bot.zip` on your Desktop (your keys and Spotify login are *not* included). Your friend unzips it and double-clicks `start-bot.cmd`; the wizard walks them through the rest. If they use your Spotify app keys, add their Spotify account email under **User Management** in your Spotify developer dashboard first.

## Adding the overlay to TikTok LIVE Studio

1. In LIVE Studio: **Add source → Link**.
2. Paste `http://127.0.0.1:8888/overlay`.
3. Size/position it over your scene. The background is transparent, so only the cards show.

**If the overlay stutters** (LIVE Studio's embedded browser is old): run the overlay URL as an **OBS Browser Source** instead, start **OBS Virtual Camera**, and add that virtual camera in LIVE Studio.

## Environment Variables

| Variable                | Description                                                        | Default                          |
| ----------------------- | ----------------------------------------------------------------- | -------------------------------- |
| `TIKTOK_USERNAME`       | Your TikTok handle, **without** the leading `@`                   | —                                |
| `EULER_API_KEY`         | Euler Stream sign-server key                                       | —                                |
| `SPOTIFY_CLIENT_ID`     | Spotify app client ID                                             | —                                |
| `SPOTIFY_CLIENT_SECRET` | Spotify app client secret                                         | —                                |
| `SPOTIFY_REDIRECT_URI`  | OAuth callback (must match the dashboard, use `127.0.0.1`)       | `http://127.0.0.1:8888/callback` |
| `PORT`                  | Port for the overlay + OAuth callback                            | `8888`                           |
| `COMMAND_PREFIX`        | Chat prefix that triggers a request (case-insensitive)          | `!sr`                            |
| `USER_COOLDOWN_SECONDS` | Seconds a viewer waits between successful requests               | `60`                             |
| `MAX_QUEUE_SIZE`        | Max requests held in the overlay queue                          | `50`                             |
| `MOD_USERNAMES`         | Comma-separated handles allowed to use `!skip`                  | _(empty)_                        |

## Project Structure

```
tiktok-song-bot/
├── src/
│   ├── config/env.ts         # Zod-validated environment
│   ├── tiktok/listener.ts    # TikTok chat connection → typed events
│   ├── commands/
│   │   ├── parser.ts         # parse prefix + args
│   │   └── cooldown.ts       # per-user rate limiting
│   ├── spotify/
│   │   ├── auth.ts           # OAuth flow + token refresh
│   │   └── client.ts         # search / addToQueue / nowPlaying
│   ├── queue/queue.ts        # in-memory queue state manager
│   ├── server/index.ts       # Express + Socket.IO + routes
│   ├── types/index.ts        # shared interfaces
│   └── main.ts               # entrypoint: wires everything
├── public/overlay.html       # the on-stream widget
├── .env.example
├── package.json
├── tsconfig.json
└── README.md
```

## What I Learned

- **Real-time WebSockets, both directions.** Ingesting an unreliable upstream (TikTok's Webcast socket, which dies when a LIVE ends) taught me to treat reconnection with backoff as a first-class concern, not an afterthought — and Socket.IO's "emit current snapshot on connect" pattern is what keeps a freshly-added overlay from flashing blank.
- **OAuth token lifecycles are a state machine.** Access tokens expire hourly; the clean fix was refreshing proactively inside a 60-second margin *and* forcing a refresh-and-retry on an unexpected `401`, rather than letting a stale token surface as a user-visible failure.
- **Third-party APIs fail in expected ways — model them.** Spotify's `404 no active device` and `403 not premium` aren't bugs, they're states. Encoding them as a typed `QueueResult` union (instead of thrown errors) made the calling code handle each case deliberately.

## Roadmap

- [ ] Persistence (Supabase) for request history + analytics
- [ ] `!skip` wired to Spotify's skip endpoint (mods only)
- [ ] Per-user daily request limits
- [ ] Gift-gated priority queue (gifters jump the line)

## License

MIT
#   T i k S R  
 