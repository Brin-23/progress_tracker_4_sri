const mongoose = require('mongoose');

const studentSchema = new mongoose.Schema({
  classId: { type: mongoose.Schema.Types.ObjectId, ref: 'Class', index: true },
  team: { type: Number, required: true },
  roll: { type: String, required: true },
  name: { type: String, required: true },
  guide: { type: String, required: true },
  weeks: { type: mongoose.Schema.Types.Mixed, default: {} }
});
studentSchema.index({ classId: 1, team: 1 });

module.exports = mongoose.models.Student || mongoose.model('Student', studentSchema);
