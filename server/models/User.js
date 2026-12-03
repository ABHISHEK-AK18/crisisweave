const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  fullName: { type: String, required: true },
  role: { type: String, enum: ['Citizen', 'Coordinator', 'Administrator'], required: true },
  email: { type: String, default: '' },
  phone: { type: String, default: '' },
  departmentOrWard: { type: String, default: 'Yelahanka Ward 4' },
  active: { type: Boolean, default: true },
  accessibilityPreference: { type: String, default: 'standard' }
}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);
