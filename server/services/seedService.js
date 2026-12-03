const User = require('../models/User');
const SystemConfig = require('../models/SystemConfig');
const RescueTeam = require('../models/RescueTeam');
const SupplyItem = require('../models/SupplyItem');
const Report = require('../models/Report');
const AffectedZone = require('../models/AffectedZone');
const AuditLog = require('../models/AuditLog');
const SimulationRun = require('../models/SimulationRun');
const { DEFAULT_SYSTEM_CONFIG } = require('../config/defaults');
const { reclusterActiveReports } = require('./clusteringService');
const { rescoreAllZones } = require('./urgencyService');

async function ensureSeedData({ forceReset = false } = {}) {
  if (forceReset) {
    await Promise.all([
      Report.deleteMany({}),
      AffectedZone.deleteMany({}),
      RescueTeam.deleteMany({}),
      SupplyItem.deleteMany({}),
      AuditLog.deleteMany({}),
      SimulationRun.deleteMany({})
    ]);
  }

  const existingConfig = await SystemConfig.findOne({ configKey: 'default' });
  if (!existingConfig) {
    await SystemConfig.create(DEFAULT_SYSTEM_CONFIG);
  }

  if ((await User.countDocuments()) === 0) {
    await User.insertMany([
      {
        username: 'citizen_priya',
        fullName: 'Priya Sharma (Citizen)',
        role: 'Citizen',
        email: 'priya.citizen@example.org',
        phone: '+91-9845011223',
        departmentOrWard: 'Yelahanka Old Town Ward 4',
        accessibilityPreference: 'high_contrast_screen_reader'
      },
      {
        username: 'coord_arjun',
        fullName: 'Arjun Rao (Response Coordinator)',
        role: 'Coordinator',
        email: 'arjun.coord@crisisweave.org',
        phone: '+91-9845099887',
        departmentOrWard: 'Bengaluru North Control Room'
      },
      {
        username: 'admin_belji',
        fullName: 'BMSIT&M Admin Oversight',
        role: 'Administrator',
        email: 'admin@crisisweave.org',
        phone: '+91-9845000001',
        departmentOrWard: 'System Governance & Configuration'
      }
    ]);
  }

  if ((await RescueTeam.countDocuments()) === 0) {
    await RescueTeam.insertMany([
      {
        teamCode: 'RES-01',
        name: 'Yelahanka Water & Flood Unit',
        specialization: 'flood_water',
        personnelCount: 8,
        vehicleType: 'Amphibious Rescue Truck + Inflatable Boat',
        status: 'AVAILABLE',
        baseLocation: { name: 'Yelahanka Fire & SDRF Depot', lat: 13.1085, lng: 77.5890 },
        currentLocation: { lat: 13.1085, lng: 77.5890, speedKmph: 34 }
      },
      {
        teamCode: 'RES-02',
        name: 'Hebbal Critical EMS Ambulance',
        specialization: 'medical_ems',
        personnelCount: 4,
        vehicleType: 'ALS Medical Evacuation Van',
        status: 'AVAILABLE',
        baseLocation: { name: 'Hebbal Trauma Hub', lat: 13.0410, lng: 77.5920 },
        currentLocation: { lat: 13.0410, lng: 77.5920, speedKmph: 44 }
      },
      {
        teamCode: 'RES-03',
        name: 'Peenya Fire & Hazmat Tender',
        specialization: 'fire_hazmat',
        personnelCount: 10,
        vehicleType: 'Foam Fire Tender',
        status: 'AVAILABLE',
        baseLocation: { name: 'Peenya Fire Station', lat: 13.0315, lng: 77.5230 },
        currentLocation: { lat: 13.0315, lng: 77.5230, speedKmph: 38 }
      },
      {
        teamCode: 'RES-04',
        name: 'BMSIT&M Search & Inclusion Squad',
        specialization: 'search_rescue',
        personnelCount: 7,
        vehicleType: 'Accessible Evacuation 4x4',
        status: 'AVAILABLE',
        baseLocation: { name: 'BMSIT&M Emergency Staging', lat: 13.1339, lng: 77.5674 },
        currentLocation: { lat: 13.1339, lng: 77.5674, speedKmph: 40 }
      },
      {
        teamCode: 'RES-05',
        name: 'Jakkur Road & Debris Clearance',
        specialization: 'engineering_clearance',
        personnelCount: 6,
        vehicleType: 'Hydraulic Crane & Tree Cutter',
        status: 'AVAILABLE',
        baseLocation: { name: 'Jakkur PWD Yard', lat: 13.0790, lng: 77.5985 },
        currentLocation: { lat: 13.0790, lng: 77.5985, speedKmph: 32 }
      }
    ]);
  }

  if ((await SupplyItem.countDocuments()) === 0) {
    await SupplyItem.insertMany([
      {
        sku: 'SUP-WAT-01',
        name: 'Clean Drinking Water Packs (20L)',
        category: 'water',
        depotName: 'Yelahanka Central Depot',
        depotLocation: { lat: 13.1050, lng: 77.5850 },
        quantityAvailable: 240,
        unit: 'packs'
      },
      {
        sku: 'SUP-MED-01',
        name: 'Emergency Trauma & Oxygen Kits',
        category: 'medical',
        depotName: 'Hebbal Trauma Hub',
        depotLocation: { lat: 13.0410, lng: 77.5920 },
        quantityAvailable: 85,
        unit: 'kits'
      },
      {
        sku: 'SUP-ACC-01',
        name: 'Accessible Evacuation & Wheelchair Kits',
        category: 'accessibility_aid',
        depotName: 'BMSIT&M Staging Hub',
        depotLocation: { lat: 13.1339, lng: 77.5674 },
        quantityAvailable: 40,
        unit: 'kits'
      },
      {
        sku: 'SUP-FOD-01',
        name: 'High-Energy Relief Food Rations',
        category: 'food',
        depotName: 'Yelahanka Central Depot',
        depotLocation: { lat: 13.1050, lng: 77.5850 },
        quantityAvailable: 320,
        unit: 'boxes'
      },
      {
        sku: 'SUP-RES-01',
        name: 'Life Jackets & Rope Rescue Gear',
        category: 'rescue_gear',
        depotName: 'Yelahanka Fire & SDRF Depot',
        depotLocation: { lat: 13.1085, lng: 77.5890 },
        quantityAvailable: 65,
        unit: 'sets'
      },
      {
        sku: 'SUP-SHL-01',
        name: 'Thermal Blankets & Portable Tarps',
        category: 'shelter',
        depotName: 'Jakkur PWD Yard',
        depotLocation: { lat: 13.0790, lng: 77.5985 },
        quantityAvailable: 150,
        unit: 'bundles'
      }
    ]);
  }

  if ((await Report.countDocuments()) === 0) {
    const now = Date.now();
    const min = 60000;

    await Report.insertMany([
      {
        reportCode: 'RPT-1001',
        channel: 'WEB',
        reporterName: 'Kavitha M',
        reporterContact: '+91-9845111001',
        category: 'trapped',
        severityReported: 5,
        description: 'Water entered ground floor near Yelahanka Old Town Lake, 6 people including two elderly wheelchair users trapped.',
        location: { lat: 13.1012, lng: 77.5958, address: 'Yelahanka Old Town Lake East Bank', provider: 'browser_gps' },
        affectedPeopleCount: 6,
        accessibilityNeeds: { elderly: true, mobilityImpaired: true, notes: '2 wheelchair users on ground floor' },
        autoCapturedFields: { capturedCount: 10, totalFields: 10, percentage: 100, fields: ['gps', 'timestamp', 'channel', 'severity'] },
        reportedAt: new Date(now - 52 * min)
      },
      {
        reportCode: 'RPT-1002',
        channel: 'SMS',
        rawSmsText: 'HELP FLOOD 13.1016,77.5964 6 people trapped ground floor elderly near Yelahanka Old Town Lake',
        reporterName: 'SMS Citizen (+91-9845111002)',
        reporterContact: '+91-9845111002',
        category: 'flood',
        severityReported: 5,
        description: 'HELP FLOOD 13.1016,77.5964 6 people trapped ground floor elderly near Yelahanka Old Town Lake',
        location: { lat: 13.1016, lng: 77.5964, address: 'Yelahanka Old Town Lake', provider: 'sms_gps_coordinates' },
        affectedPeopleCount: 6,
        accessibilityNeeds: { elderly: true },
        autoCapturedFields: { capturedCount: 9, totalFields: 10, percentage: 90, fields: ['sms_parse', 'gps', 'timestamp'] },
        reportedAt: new Date(now - 46 * min)
      },
      {
        reportCode: 'RPT-1003',
        channel: 'WEB',
        reporterName: 'Rohan Kulkarni',
        reporterContact: '+91-9845111003',
        category: 'flood',
        severityReported: 4,
        description: 'Rising knee-deep water along Yelahanka Lake road, transformer sparking nearby.',
        location: { lat: 13.1035, lng: 77.5939, address: 'Yelahanka Lake Approach Road', provider: 'browser_gps' },
        affectedPeopleCount: 12,
        accessibilityNeeds: { childrenOrInfants: true },
        autoCapturedFields: { capturedCount: 10, totalFields: 10, percentage: 100, fields: ['gps', 'timestamp', 'channel'] },
        reportedAt: new Date(now - 38 * min)
      },
      {
        reportCode: 'RPT-1004',
        channel: 'WEB',
        reporterName: 'Dr. Meenakshi',
        reporterContact: '+91-9845111004',
        category: 'medical',
        severityReported: 5,
        description: 'Dialysis patient stranded at Hebbal underpass flooding, urgent ambulance evacuation needed.',
        location: { lat: 13.0362, lng: 77.5974, address: 'Hebbal Flyover Service Road', provider: 'google_maps_geolocate' },
        affectedPeopleCount: 3,
        accessibilityNeeds: { medicalDependency: true, elderly: true, notes: 'Needs portable oxygen during transfer' },
        autoCapturedFields: { capturedCount: 10, totalFields: 10, percentage: 100, fields: ['gps', 'timestamp', 'channel'] },
        reportedAt: new Date(now - 30 * min)
      },
      {
        reportCode: 'RPT-1005',
        channel: 'OFFLINE_SYNC',
        reporterName: 'Suresh Gowda',
        reporterContact: '+91-9845111005',
        category: 'fire',
        severityReported: 5,
        description: 'Electrical short-circuit warehouse fire with thick smoke near Peenya 2nd Stage.',
        location: { lat: 13.0289, lng: 77.5194, address: 'Peenya Industrial Area 2nd Stage', provider: 'browser_gps' },
        affectedPeopleCount: 15,
        accessibilityNeeds: {},
        offlineMeta: { wasQueuedOffline: true, clientCreatedAt: new Date(now - 28 * min), syncedAt: new Date(now - 24 * min), clientQueueId: 'SEED-OFFLINE-1' },
        autoCapturedFields: { capturedCount: 10, totalFields: 10, percentage: 100, fields: ['gps', 'timestamp', 'offline_sync'] },
        reportedAt: new Date(now - 28 * min)
      },
      {
        reportCode: 'RPT-1006',
        channel: 'SMS',
        rawSmsText: 'URGENT FIRE 13.0295,77.5201 smoke spreading near Peenya workers quarters 8 workers',
        reporterName: 'SMS Citizen (+91-9845111006)',
        reporterContact: '+91-9845111006',
        category: 'fire',
        severityReported: 5,
        description: 'URGENT FIRE 13.0295,77.5201 smoke spreading near Peenya workers quarters 8 workers',
        location: { lat: 13.0295, lng: 77.5201, address: 'Peenya Industrial Area', provider: 'sms_gps_coordinates' },
        affectedPeopleCount: 8,
        accessibilityNeeds: {},
        autoCapturedFields: { capturedCount: 9, totalFields: 10, percentage: 90, fields: ['sms_parse', 'gps', 'timestamp'] },
        reportedAt: new Date(now - 22 * min)
      },
      {
        reportCode: 'RPT-1007',
        channel: 'WEB',
        reporterName: 'Ananya Rao',
        reporterContact: '+91-9845111007',
        category: 'road_blocked',
        severityReported: 3,
        description: 'Large uprooted banyan tree blocking two lanes near BMSIT&M campus gate.',
        location: { lat: 13.1332, lng: 77.5681, address: 'Doddaballapur Main Road near BMSIT&M', provider: 'browser_gps' },
        affectedPeopleCount: 4,
        accessibilityNeeds: {},
        autoCapturedFields: { capturedCount: 10, totalFields: 10, percentage: 100, fields: ['gps', 'timestamp', 'channel'] },
        reportedAt: new Date(now - 15 * min)
      }
    ]);

    await reclusterActiveReports({ role: 'System', name: 'Initial Seed Pipeline' });
    await rescoreAllZones();
  }
}

module.exports = {
  ensureSeedData
};
