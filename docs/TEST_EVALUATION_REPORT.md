# CrisisWeave Evaluation & Test Report

**Date:** 2026-12-02  
**Environment:** Windows, Node.js v26.14.0, MongoDB Server 9.0.8 (`mongodb://127.0.0.1:27017`)

## 1. Automated Test Results (`node --test`)
- **Unit Tests (`tests/unit/*.test.js`):** 8 / 8 Passed (0 failed)
  - `clustering.test.js`: Haversine calculation, clustering precision >= 85%, duplicate merging without double-counting affected people.
  - `urgency.test.js`: Expert ranking validation, accessibility/vulnerability priority boost, explainable score breakdown.
  - `simulation.test.js`: Flood, Fire, and Landslide cellular automaton runs outperforming manual FIFO baseline.
  - `smsAndOffline.test.js`: SMS parsing auto-capturing >= 90% fields with coordinate and local gazetteer resolution.
- **Integration Tests (`tests/integration/api.test.js` against MongoDB):** 1 / 1 E2E Suite Passed
  - Verified MongoDB seeding, Web + SMS reporting, automatic clustering, offline store-and-forward batch sync with idempotency, human coordinator urgency override, rescue team recommendation & dispatch with supply allocation, live GPS tracking step, cellular simulation persistence, and audit log filtering.

## 2. Quantitative Evaluation Benchmark (`node tests/runBenchmarks.js`)
- **Objective 1 (Auto-Capture):** `90%` of report fields auto-captured on SMS / Web input (Target: `>= 90%`).
- **Objective 2 (Clustering Precision):** `100%` precision, `100%` recall, `2` duplicates merged on labeled Bengaluru North test dataset (Target: `>= 85%`).
- **Objective 3 (Urgency Expert Validation):** Spearman rank correlation `rho = 1`, Top-3 Match = `100%`.
- **Objectives 5 & 6 (Simulation vs. Manual Baseline):**
  - **Flood (`yelahanka_flash_flood`):** Avg Dispatch `2.5 min` vs `13.28 min` manual baseline (`-81.2%` reduction); High-urgency zones reached within `<=18 min`: `100%` vs `0%`.
  - **Fire (`peenya_industrial_fire`):** Avg Dispatch `2.5 min` vs `13.05 min` manual baseline (`-80.8%` reduction); High-urgency zones reached within `<=16 min`: `100%` vs `0%`.
  - **Landslide (`karwar_monsoon_landslide`):** Avg Dispatch `2.5 min` vs `13.47 min` manual baseline (`-81.4%` reduction); High-urgency zones reached within `<=20 min`: `100%` vs `0%`.
