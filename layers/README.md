# ORIN Layers

**Status:** manifest only, not installed.

One folder per upstream repo. Each `layer.json` follows
[`ORIN/docs/LAYER_SCHEMA.md`](../../ORIN/docs/LAYER_SCHEMA.md) (`schemaVersion: 1`).
Nothing here is installed, built, or wired into the app yet.

| Layer | Upstream repo | Kind | License | UI category |
|---|---|---|---|---|
| `uv` | `astral-sh/uv` | runtime | MIT OR Apache-2.0 | Runtimes |
| `go` | `golang/go` | runtime | BSD-3-Clause | Runtimes |
| `jobspy` | `speedyapply/JobSpy` | engine | MIT | Signals |
| `google-maps-scraper` | `gosom/google-maps-scraper` | engine | MIT | Signals |
| `obscura` | `h4ckf0r0day/obscura` | engine | Apache-2.0 | Web |
| `agent-browser` | `vercel-labs/agent-browser` | engine | Apache-2.0 | Web |
| `theharvester` | `laramies/theHarvester` | engine (subprocess, GPL) | GPL-2.0 | OSINT |
| `linkedin-mcp-server` | `stickerdaniel/linkedin-mcp-server` | mcp | Apache-2.0 | Connections |
| `check-if-email-exists` | `reacherhq/check-if-email-exists` | engine | MIT | Verification |
| `checkdmarc` | `domainaware/checkdmarc` | engine | Apache-2.0 | Deliverability |
| `aiosmtplib` | `cole/aiosmtplib` | engine | MIT | Mail |
| `imap-tools` | `ikvk/imap_tools` | engine | Apache-2.0 | Mail |
| `marketingskills` | `coreyhaines31/marketingskills` | skill-pack | MIT | Skills |
| `gtm-agents` | `gtmagents/gtm-agents` | skill-pack | MIT | Skills |
| `linkedin-skills` | `sergebulaev/linkedin-skills` | skill-pack | MIT | Skills |
| `linkedin-agent-skill` | `Jakeschincariol/linkedin-agent-skill` | skill-pack | MIT | Skills |

## Open items

- Some layers still have `version: TBD`; upstream pins are set when engines are
  installed. `go` pins `go1.27.5` and `google-maps-scraper` pins `v1.30.1`.
- `engines[].install` / `health` commands are `TBD` for most layers; they are
  owned by the engine-installer work.
- Skill file indexes for the four skill-pack layers are not enumerated yet, so
  `skills` is empty.
- Permissions are placeholders: obvious network hosts are listed, filesystem
  scopes are provisional.
- Licenses come from the implementation-plan repo table. `uv` is dual-licensed;
  re-check each upstream `LICENSE` before shipping `NOTICE`/attribution.
- Python engine manifests pin `3.13`; the 3.13 vs 3.14 split per engine is not
  decided yet.
