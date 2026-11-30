# KNdataflow (DataFlow Assistant) — Product Steering

- **Product:** Browser-first, offline-capable data cleaning, independent verification, and analytics workspace for CSV, XLSX, and JSON spreadsheets.
- **Core Commitments:**
  1. **Zero Install / Live URL:** Runs entirely in the browser after bootstrap with zero external CDN/runtime fetches (`DF-R01`).
  2. **100% Local Raw Data:** Raw files and row records never leave the user's device; optional AI Gateway (`/api/plan`, `/api/suggest`) sends only session aliases (`p1..p40`), finite metric bands, and consented public catalog tokens (`DF-R10`).
  3. **Canonical Source Fidelity:** Preserves leading-zero IDs (`0012`) as `text`, distinguishes `missing`/`null`/`blank`, keeps exact 64-bit+ JSON integers (`9007199254740993`), and never silently coerces ambiguous `DMY/MDY` dates.
  4. **Human Approval & Independent Verification:** Every plan passes preview (`<= 1,000` UI sample rows, exact full-scope counts), one-time approval (15-min TTL), and independent verification before unlocking 100% full CSV/XLSX/HTML offline export (`DF-R04`, `DF-R06`, `DF-R08`).
- **Authoritative Docs:** See `AGENTS.md`, `docs/product/requirements.md`, `docs/architecture/system-design.md`, and `docs/quality/acceptance.md`.
