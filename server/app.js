const path = require('path');
const express = require('express');
const cors = require('cors');

const reportsRoutes = require('./routes/reports');
const zonesRoutes = require('./routes/zones');
const coordinationRoutes = require('./routes/coordination');
const simulationRoutes = require('./routes/simulation');
const adminRoutes = require('./routes/admin');
const externalRoutes = require('./routes/external');

function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '6mb' }));

  // Serve CrisisWeave Web Application (HTML, CSS, JS)
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // Backend Services Layer API Routes
  app.use('/api/reports', reportsRoutes);
  app.use('/api/zones', zonesRoutes);
  app.use('/api/coordination', coordinationRoutes);
  app.use('/api/simulation', simulationRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/external', externalRoutes);

  // SPA / root fallback
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'CrisisWeave API' });
  });

  // Centralized error handler
  app.use((err, req, res, _next) => {
    const status = err.statusCode || 500;
    res.status(status).json({
      error: err.message || 'Internal server error',
      status
    });
  });

  return app;
}

module.exports = { createApp };
