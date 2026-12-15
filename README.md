<div align="center">

![ORIN — Local-First Client Acquisition & Outbound CRM Workstation](docs/orin-banner.svg)

<br/>

[![ORIN Capabilities](docs/orin-badges.svg)](LICENSE)

</div>

```text
  ╔══════════════════════════════════════════════════════════════════════════════╗
  ║                                                                              ║
  ║     ██████╗ ██████╗ ██╗███╗   ██╗       ┌────────────────────────────────┐   ║
  ║    ██╔═══██╗██╔══██╗██║████╗  ██║       │  LOCAL-FIRST LEAD ENGINE v0.1  │   ║
  ║    ██║   ██║██████╔╝██║██╔██╗ ██║       ├────────────────────────────────┤   ║
  ║    ██║   ██║██╔══██╗██║██║╚██╗██║       │  ▸ Agent Roster   : Multi-Bot  │   ║
  ║    ╚██████╔╝██║  ██║██║██║ ╚████║       │  ▸ AI Routing     : Per-Agent  │   ║
  ║     ╚═════╝ ╚═╝  ╚═╝╚═╝╚═╝  ╚═══╝       │  ▸ Skill Router   : 334 Skills │   ║
  ║                                         │  ▸ Engine Layers  : 16 Auto    │   ║
  ║    ▸ ZERO CLOUD LOCK-IN                 │  ▸ CRM Database   : SQLite     │   ║
  ║    ▸ ZERO CLIENT SETUP FRICTION         │  ▸ Channels       : Email + LI │   ║
  ║    ▸ OFFLINE Ed25519 LICENSED           └────────────────────────────────┘   ║
  ║                                                                              ║
  ╚══════════════════════════════════════════════════════════════════════════════╝
```

**ORIN** is a local-first Windows desktop workstation built for **B2B lead generation, candidate sourcing, and automated outbound CRM**—combining a clean multi-agent chat workspace, per-agent multi-API/multi-model routing, 334 auto-picked skills, 16 self-provisioning backend engine layers, LinkedIn MCP integration, and universal email outreach in one standalone `.exe`.

![Divider](docs/orin-divider.svg)

## Core Architecture & Capabilities

| Pillar | What It Does |
| :--- | :--- |
| **Agent Roster & Threads** | Ship with 6 ready-to-run starter agents and spin up unlimited custom agents with isolated memory, threads, attachments, and CSV/Excel/PDF/DOCX previewers for lead lists. |
| **Per-Agent Multi-API & Multi-Model** | Connect multiple APIs, CLIs, and IDEs simultaneously (**33+ built-in AI drivers** including Claude, Codex, Gemini, Freebuff, Ollama, OpenAI-compatible APIs, and custom MCP servers). Assign high-intelligence frontier models to complex agents and fast, low-cost models to high-volume agents individually. |
| **Auto-Skill Routing (334 Skills)** | Automatic task-to-skill selection engine (`orin-skill-router`) dynamically picks the exact right skills from 334 specialized playbooks per turn without bloating context. |
| **16 Auto-Orchestrated Engine Layers** | Zero-touch backend provisioning (`server/layers/`) automatically installs and orchestrates all 16 pinned lead-gen repositories on license activation and boot—no manual client CLI setup required. |
| **Local SQLite Outbound CRM** | Dedicated CRM dashboard built right into the workspace: Leads, Candidates, ICP Targeting, Campaigns, Outbox Scheduler, Approval Queue, Saved Views, and instant CSV export—100% local on disk. |
| **LinkedIn MCP + Universal Email** | Native LinkedIn automation through LinkedIn MCP, plus universal email outreach supporting **any email provider** via direct SMTP/IMAP app passwords or **1-click Composio OAuth**. |
| **Offline Ed25519 Licensing** | Cryptographically verified Ed25519 license activation (`~/.orin` / `%APPDATA%\ORIN` fully isolated) with zero-trust local verification and optional remote revocation support. |

![Divider](docs/orin-divider.svg)

## System Topology

```text
  ┌────────────────────────────────────────────────────────────────────────────┐
  │                       ORIN DESKTOP SHELL (Electron)                        │
  │  ┌──────────────────┐  ┌─────────────────────────┐  ┌───────────────────┐  │
  │  │   Agent Roster   │  │   Threads & Chat UI     │  │   CRM Dashboard   │  │
  │  │  (Multi-Agent)   │  │  (Per-Agent AI Model)   │  │ (Leads / Outbox)  │  │
  │  └────────┬─────────┘  └────────────┬────────────┘  └─────────┬─────────┘  │
  └───────────┼─────────────────────────┼─────────────────────────┼────────────┘
              │                         │                         │
              ▼                         ▼                         ▼
  ┌────────────────────────────────────────────────────────────────────────────┐
  │                    LOCAL ORIN SERVER (Node.js 24 ESM)                      │
  │                                                                            │
  │   ┌────────────────────┐  ┌────────────────────┐  ┌────────────────────┐   │
  │   │  33+ AI Drivers &  │  │  Auto-Skill Router │  │  16 Engine Layers  │   │
  │   │  Own MCP / Proxy   │  │   (334 Playbooks)  │  │ (Auto-Provisioned) │   │
  │   └─────────┬──────────┘  └─────────┬──────────┘  └─────────┬──────────┘   │
  │             │                       │                       │              │
  │   ┌─────────▼───────────────────────▼───────────────────────▼──────────┐   │
  │   │  SQLite CRM + Outbox   │   LinkedIn MCP   │  SMTP/IMAP + Composio  │   │
  │   └────────────────────────────────────────────────────────────────────┘   │
  └────────────────────────────────────────────────────────────────────────────┘
```

![Divider](docs/orin-divider.svg)

## Build & Packaging (Internal / Authorized Developers Only)

**Requirements:** Windows 10/11 (x64) · Node.js `>= 24`

```powershell
# 1. Typecheck (Frontend + Server)
npm run typecheck

# 2. Build Production UI & Server Bundles + 16 Layer Manifests
npm run build
npm run build:server
npm run build:layers

# 3. Harden Renderer & Package Windows Installer (.exe)
node scripts/harden-renderer.mjs
.\node_modules\.bin\electron-builder.cmd --win --publish never
```

Packaged installer output: `release/ORIN-0.1.0-setup.exe`

![Divider](docs/orin-divider.svg)

## Proprietary License & Ownership

```text
  Copyright (c) 2026 Vinayak Mahavar. All Rights Reserved.
```

This repository and all associated code, assets, engine manifests, installers, and brand identity (**ORIN**) are **strictly proprietary**.

- **No open-source license is granted.**
- **Do not** copy, fork, clone, modify, redistribute, reverse-engineer, sell, sublicense, or claim ownership of any part of this codebase without prior written authorization from **Vinayak Mahavar**.
- Commercial usage is permitted solely under an active, signed ORIN license key.

See the full terms in [`LICENSE`](LICENSE).
