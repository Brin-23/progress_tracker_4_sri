const mongoose = require('mongoose');

// An allowlisted account. Removing the document revokes access immediately,
// because every API request re-checks it.
//   admin  - everything, all classes
//   rep    - can edit only the classes in classIds
//   member - can sign in but cannot edit (promote to rep to give edit rights)
const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, default: '' },
  role: { type: String, enum: ['admin', 'rep', 'member'], default: 'member' },
  classIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Class' }],
  addedBy: { type: String, default: '' },
  lastLogin: { type: Date }
}, { timestamps: true });

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
