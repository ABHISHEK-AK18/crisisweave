const mongoose = require('mongoose');

const SupplyItemSchema = new mongoose.Schema({
  sku: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  category: {
    type: String,
    enum: ['water', 'food', 'medical', 'rescue_gear', 'shelter', 'accessibility_aid'],
    required: true
  },
  depotName: { type: String, required: true },
  depotLocation: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true }
  },
  quantityAvailable: { type: Number, min: 0, required: true },
  quantityAllocated: { type: Number, min: 0, default: 0 },
  unit: { type: String, default: 'kits' },
  reorderThreshold: { type: Number, default: 20 }
}, { timestamps: true });

module.exports = mongoose.model('SupplyItem', SupplyItemSchema);
