# MULEHUNTER Cross-Bank Blockchain Intelligence & Multi-Channel Money Mule Detection

> **Synthetic data only.** All scores and graph clusters are investigative prioritization signals for human analysts — never determinations of guilt. Nothing in this module automatically freezes or reports accounts.

## 1. Architecture

```
Web UI (/app/cross-bank-intelligence)       Rich Terminal (demo_runner.py)
                │                                        │
                └──────► FastAPI (/api/v1/cross-bank/*) ◄┘
                                    │
                       CrossBankService (shared engine)
         ┌──────────────────────────┼──────────────────────────┐
         ▼                          ▼                          ▼
  3 Bank Enclaves          DH-OPRF / DH-PSI           NetworkX + Risk Engine
  (Bank A/B/C isolated)    (RFC 3526 2048-bit)        (UPI→ATM→CASH→IMPS→WALLET)
         │                          │                          │
         └──────────────────────────┼──────────────────────────┘
                                    ▼
                 Permissioned Ledger & Authorization Manager
          (Local SHA-256 Hash-Linked + Ed25519 Simulator; Fabric-ready)
                                    │
                                    ▼
                  AI Investigation Agent & Report Exporter
                   (backend/data/cross_bank/reports/*.json|md)
```

Both the web UI (**RUN LIVE CROSS-BANK INVESTIGATION**) and the terminal demo (`python -m cross_bank_intelligence.demo_runner`) execute the exact same `CrossBankService` backend engine and share persisted ledger and report artifacts under `backend/data/cross_bank/`.

---

## 2. Folder Structure

- **Backend Module (`backend/src/mulehunter/cross_bank_intelligence/`)**:
  - `__init__.py`, `models.py` — Typed dataclasses & configurable `RiskWeights` (`0.30 / 0.30 / 0.40`).
  - `bank_simulator.py` — Isolated `BankEnclave` simulators for **Bank A** (`UPI`), **Bank B** (`ATM`, `CASH_DEPOSIT`), and **Bank C** (`IMPS`, `WALLET`, `NEFT`).
  - `transaction_ingestion.py` — Schema validation & sanitized per-bank telemetry (no raw PANs).
  - `oprf_engine.py` — **Blinded Diffie-Hellman OPRF & Commutative DH-PSI** over RFC 3526 Group 14 (2048-bit MODP prime-order subgroup).
  - `pan_matching.py` — 3-party DH-PSI coordinator returning pseudonymous references (`MH-ID-001`, `MH-ID-002`, `MH-ID-003`).
  - `multi_channel_detector.py` — Multi-channel pattern & sequence detection (`UPI → ATM → CASH DEPOSIT → IMPS → WALLET`), separating `OBSERVED` transactions from `INFERRED` identity/temporal bridges.
  - `graph_engine.py` — `networkx.MultiDiGraph` linking banks, pseudonymous identities, accounts, transactions, and channels.
  - `risk_engine.py` — Explainable collaborative risk scoring (`0.30 × Payment + 0.30 × Withdrawal + 0.40 × Graph`).
  - `blockchain_engine.py` — Modular `LedgerBackend` interface + `LocalHashChainLedger` (SHA-256 hash-linked blocks + Ed25519 signatures + strict on-chain PII guard).
  - `authorization.py` — Inter-bank request/approve/reject workflow and audit snapshot.
  - `investigation_agent.py` — Evidence-grounded investigation synthesis (uses deterministic rule synthesis when no external LLM is configured).
  - `report_generator.py` — Builds and persists JSON + Markdown investigation reports.
  - `service.py` — Unified 8-phase orchestrator & state store.
  - `router.py` — FastAPI REST + SSE streaming endpoints.
  - `demo_runner.py` — Rich live terminal presentation runner (also callable via top-level alias `cross_bank_intelligence.demo_runner`).
- **Frontend (`web/src/app/`)**:
  - `CrossBankView.tsx` — New **CROSS-BANK INTELLIGENCE NETWORK** dashboard (`/app/cross-bank-intelligence`, with `/cross-bank-intelligence` redirect).
  - `CrossBankGraph.tsx` — Interactive SVG node-link graph with click-to-inspect transaction evidence.
  - `../styles/cross_bank.css` — Isolated styling matching MULEHUNTER's existing dark glass theme.
- **Tests**:
  - `backend/tests/test_cross_bank.py`

---

## 3. Technologies Used

- **Backend**: Python 3.13, FastAPI, Pydantic v2, NetworkX, Cryptography (Ed25519), Rich (terminal UI), Pytest.
- **Cryptography**: RFC 3526 Group 14 (2048-bit MODP safe prime) Blinded DH-OPRF & Commutative DH-PSI; SHA-256 + Ed25519 hash-linked audit ledger.
- **Frontend**: React 19, TypeScript, Vite, Cloudflare Worker API proxy (`web/worker/index.ts`).

---

## 4. Installation & Execution

### Backend Setup
```bash
cd backend
python3.13 -m venv .venv        # or /opt/homebrew/bin/python3.13 -m venv .venv
. .venv/bin/activate
pip install -e ".[dev]"
```

### Run Backend Server
```bash
cd backend
./run-local.sh                  # http://127.0.0.1:8080
```

### Run Frontend Server
Ensure `web/.dev.vars` has `BACKEND_TOKEN` matching `MULEHUNTER_BACKEND_TOKEN` in `backend/.env` and `BACKEND_URL=http://localhost:8080`:
```bash
cd web
npm install
npm run dev                     # http://localhost:5173/app/cross-bank-intelligence
```

### Run Live Terminal Demonstration
```bash
cd backend
. .venv/bin/activate
python -m cross_bank_intelligence.demo_runner
```
Optional flags: `--seed 42`, `--fast` (skip short pacing delays), `--llm` (attempt configured external LLM narrative refinement).

---

## 5. API Documentation

All endpoints require `Authorization: Bearer <MULEHUNTER_BACKEND_TOKEN>` (automatically injected by the Cloudflare Worker proxy when called from `/api/v1/cross-bank/*` or `/api/cross-bank/*`).

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/cross-bank/run-investigation` | Execute all 8 phases and return full state |
| `GET` | `/api/v1/cross-bank/run-stream` | SSE stream emitting each live phase + `complete` |
| `GET` | `/api/v1/cross-bank/overview` | Dynamic network overview counters |
| `GET` | `/api/v1/cross-bank/banks` | Bank A, Bank B, Bank C telemetry & local risk drivers |
| `GET` | `/api/v1/cross-bank/matches` | PSI/OPRF pseudonymous identity matches (`MH-ID-*`) |
| `GET` | `/api/v1/cross-bank/transaction-graph` | Multi-channel detection + NetworkX nodes/edges |
| `GET` | `/api/v1/cross-bank/risk-assessment` | Collaborative weighted score & bank contributions |
| `POST` | `/api/v1/cross-bank/authorization/request` | Create inter-bank information request (`createInformationRequest`) |
| `POST` | `/api/v1/cross-bank/authorization/approve` | Receiving bank approval (`approveInformationRequest`) |
| `POST` | `/api/v1/cross-bank/authorization/reject` | Receiving bank rejection (`rejectInformationRequest`) |
| `GET` | `/api/v1/cross-bank/blockchain/audit` | Ledger blocks, requests, and integrity check |
| `GET` | `/api/v1/cross-bank/investigation-report` | AI agent synthesis & exportable report |

*(Every endpoint is also aliased at `/api/cross-bank/...`.)*

---

## 6. Privacy & Blockchain Architecture & Disclosures

- **Privacy Architecture (DH-OPRF / Commutative DH-PSI)**:
  - Each bank enclave retains its synthetic PAN table locally.
  - Matching uses real 2048-bit prime-order subgroup exponentiation ($H_G(x)^{k_A k_B} \bmod p$) with shuffled payloads and an automated OPRF blinding roundtrip self-check.
  - **Disclosure**: The cryptographic math is real, executed locally across the three in-process simulated bank enclaves (`SIMULATION MODE (local 3-party cryptographic execution)`).
- **Blockchain Architecture**:
  - Smart-contract interface exposes `createInformationRequest()`, `approveInformationRequest()`, `rejectInformationRequest()`, `registerEvidenceHash()`, and `verifyAuditRecord()`.
  - Only pseudonymous refs, request metadata, and SHA-256 hashes are written on-chain; raw PANs or customer PII are explicitly blocked before block creation.
  - **Disclosure**: Hyperledger Fabric is **not** deployed locally; the active implementation is a clearly labelled **Local Hash-Linked Ledger Simulator** (`SHA-256 + Ed25519`) behind a modular `LedgerBackend` interface.
- **AI Investigation Agent Disclosure**:
  - When no external LLM API key is configured, the agent generates findings deterministically from real engine outputs and labels `generation_mode: "DETERMINISTIC_RULES"`.
