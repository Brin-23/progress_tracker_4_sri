const mongoose = require('mongoose');

// One class per (academic year, group): e.g. "IT G1" / "2023-27".
const classSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },   // "IT G1"
  year: { type: String, default: '', trim: true },      // "2023-27"
  slug: { type: String, required: true, unique: true }
}, { timestamps: true });

module.exports = mongoose.models.Class || mongoose.model('Class', classSchema);
