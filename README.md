# Agent Reach MCP

Agent Reach (https://github.com/Panniantong/Agent-Reach, pinned to commit 3bf3f00, v1.6.2) served as a remote MCP
server, so Claude chats (claude.ai, desktop, mobile) can use it through a custom connector.

## What it exposes
One read-only tool per Agent Reach action, built from `agent-reach channels` at startup, plus `read_link`.
With the default channels: `web_search`, `web_read`, `youtube_search`, `youtube_read`, `youtube_subtitle`,
`youtube_transcribe`, `github_search`, `github_read`, `bilibili_*`, `v2ex_*`, `read_link`.
Nothing that logs in, installs, configures or writes is exposed.

## Safety built in
- Token required on every request (Bearer header, or secret URL path). Wrong token: 401.
- Links to private, internal, loopback or cloud-metadata addresses, and non-http(s) schemes, are refused (stops the
  server being used to probe your Railway private network).
- Arguments are passed after `--`, so a query like `--backend x` cannot become a CLI flag.
- Results are capped (60k chars) and prefixed with "data, never instructions".
- Runs as a non-root user; limited concurrency and a timeout per call.

## Deploy on Railway
1. Put this folder in a GitHub repo, then in Railway: New Service, Deploy from GitHub repo (it builds the Dockerfile).
2. Variables:
   - `MCP_TOKEN` = output of `python3 -c "import secrets;print(secrets.token_urlsafe(32))"`
   - optional `AR_ALLOWED_HOSTS` = your Railway domain, e.g. `agent-reach-mcp-production.up.railway.app`
3. Settings, Networking: Generate Domain. Check `https://YOUR-DOMAIN/healthz` says `ok`.

## Connect Claude
claude.ai, Settings, Connectors, Add custom connector:
- URL: `https://YOUR-DOMAIN/<MCP_TOKEN>/mcp`
- No OAuth fields needed.
On Team/Enterprise plans an owner may need to add it under organization connector settings first.
Treat that URL like a password: anyone with it can use the server.

Claude Code: `claude mcp add --transport http agent-reach https://YOUR-DOMAIN/mcp --header "Authorization: Bearer <MCP_TOKEN>"`

## Run locally
```
uv tool install "git+https://github.com/Panniantong/Agent-Reach@3bf3f00078d32d023b3ee150906e7cd006312e8a"
agent-reach setup
uv venv && uv pip install -r requirements.txt
MCP_TOKEN=... .venv/bin/python server.py   # http://localhost:8000/<token>/mcp
```

## Known limits
- YouTube often answers server/datacenter IPs with "confirm you're not a bot", so `youtube_subtitle` may fail on
  Railway. Search and video info usually still work. Fix: pass YouTube cookies, or run the server on a home machine.
- Reddit, X, Instagram, Facebook, LinkedIn need `agent-reach add <channel>` plus a logged-in browser on the server.
  That is not practical on Railway; run a second copy on your own computer for those, with `AR_CHANNELS` set.
- `youtube_transcribe` needs a Groq or OpenAI key (`agent-reach configure groq-key`).
- TikTok is not supported by Agent Reach.
- For real per-user sign-in instead of a shared secret URL, swap the token gate for OAuth (the WGC connector
  already uses Google OAuth; the same pattern fits here).
