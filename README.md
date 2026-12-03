# CrisisWeave — Community Crisis Simulation and Response Intelligence

**BMSrinivas Institute of Technology and Management (BMSIT&M)**  
Department of Computer Science and Engineering | Societal Project (2026–27)  
**Domain:** Safety, Accessibility and Social Inclusion (SDG 11 — Target 11.5)  
**Batch 18:** Shravana A N (`1TD25CS277`), Abhishek A K (`1TE25CS009`), Mourya Reddy T M (`1TE25CS165`), Prajwal N Poojari (`26UG1BYCS483-T`)  
**Guide:** Prof. Belji T

---

## Core Design Principle
> **CrisisWeave assists human coordinators and never replaces their judgment.**  
> Every automated clustering decision, urgency score, dispatch recommendation, and simulation outcome is **visible, explainable, and overridable** by a human coordinator, with full audit logging in MongoDB.

---

## Architecture & Tech Stack
Matches the **CrisisWeave System Architecture (Fig. 1)** and **Tools & Technologies (Table 1.2)**:
- **Frontend (CrisisWeave Web Application):** Semantic HTML5, CSS3 (with WCAG High-Contrast & Large-Text accessibility modes), Vanilla ES6+ JavaScript.
- **Mapping & Geolocation:** Leaflet.js with selectable **Google Maps (Street & Hybrid Satellite)** and **OpenStreetMap** tile layers, live moving rescue GPS tracking, route polylines, browser GPS capture, Google Maps geocoding/deep-link directions, and local Bengaluru/Karnataka landmark gazetteer fallback.
- **Backend Services Layer:** Node.js + Express.js modular services:
  - `server/services/clusteringService.js` — Spatial Haversine clustering + duplicate merging + human split/merge overrides
  - `server/services/urgencyService.js` — Multi-criteria explainable urgency scoring (Category, Density, Elapsed Time, Accessibility/Vulnerability, Weather Risk) + human overrides
  - `server/services/simulationService.js` — Cellular Automaton & Multi-Agent Disaster Simulation (Flood, Fire, Landslide) with Manual Baseline comparison
  - `server/services/coordinationService.js` — Rescue team & supply allocation + live GPS route tracking
  - `server/services/externalServices.js` — Weather Data API (Open-Meteo + simulator fallback), Maps & Geolocation, Cloud Health telemetry
- **Database Layer:** MongoDB (`mongoose`) storing `Report`, `AffectedZone`, `RescueTeam`, `SupplyItem`, `SimulationRun`, `User`, `SystemConfig`, and `AuditLog`.
- **Offline Store-and-Forward:** Local browser outbox (`localStorage`) retains citizen reports during simulated or real network outages and syncs idempotently to MongoDB on reconnection with zero data loss.

---

## Local Setup & Run Instructions

### Prerequisites
- **Node.js** (v18+ / LTS)
- **MongoDB Community Server** running locally on `mongodb://127.0.0.1:27017`

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment (optional)
Copy `.env.example` to `.env` if you want to customize `PORT`, `MONGODB_URI`, or add a `GOOGLE_MAPS_API_KEY`:
```bash
cp .env.example .env
```

### 3. Start CrisisWeave
```bash
npm start
```
Open **http://localhost:3000** in your browser. On first startup, CrisisWeave seeds realistic Bengaluru North / BMSIT&M / Yelahanka emergency reports, rescue teams, relief supply depots, and users into MongoDB.

---

## Running Automated Tests & Benchmarks
Ensure local MongoDB (`mongod`) is running, then execute:
```bash
# Run all unit and MongoDB integration tests
npm test

# Print quantitative evaluation benchmarks (Objectives 1–6)
npm run benchmark
```
