# CrisisWeave Architecture & Human-in-the-Loop Design

## System Layers (Fig. 1 Alignment)

1. **Users Layer**
   - **Citizens:** Submit emergency reports via Web Form or SMS Gateway Simulator with automatic GPS/timestamp/severity capture (>=90% fields auto-captured) and accessibility/vulnerability indicators.
   - **Coordinators:** Monitor the interactive map, inspect clustered zones and urgency score breakdowns, override automated decisions with logged justifications, dispatch rescue teams & relief supplies, and run disaster simulations.
   - **Administrators:** Manage users, inspect raw reports and audit logs (including human overrides), and configure clustering/urgency parameters and external service modes.

2. **CrisisWeave Web Application (`public/`)**
   - Emergency Reporting (Web + SMS + Offline Store-and-Forward Outbox)
   - Affected Area Identification (Clustering + Duplicate Removal + Manual Merge/Toggle)
   - Urgency Prioritization (Explainable 5-factor formula + Coordinator Override)
   - Simulation Engine (Cellular Automaton + Rescue Agents + Baseline Comparison)
   - Response Dashboard (Leaflet.js + Google Maps / OpenStreetMap + Live Rescue GPS Tracking)
   - Admin Panel (Users, Reports & Audit Logs, System Configuration)

3. **Backend Services Layer (`server/services/`)**
   - `clusteringService.js` — Data Processing & Clustering
   - `urgencyService.js` — Urgency Scoring & Analytics
   - `simulationService.js` — Simulation Logic (Hazard & Rescue)
   - `coordinationService.js` — Coordination & Resource Allocation
   - `externalServices.js` — Weather Data API, Maps & Geolocation, Cloud Health

4. **Database Layer (`server/models/`)**
   - MongoDB collections: `reports`, `affectedzones`, `rescueteams`, `supplyitems`, `simulationruns`, `auditlogs`, `users`, `systemconfigs`.
