const mongoose = require('mongoose');

// A registered account. Deleting the document (or letting it expire) revokes
// access immediately, because every API request re-checks it.
//   admin - everything, all classes, never expires
//   rep   - can edit only the classes in classIds; expires on expiresAt
// Viewing the tracker needs no account.
const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  role: { type: String, enum: ['admin', 'rep'], default: 'rep' },
  classIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Class' }],
  passwordHash: { type: String, required: true },
  mustChangePassword: { type: Boolean, default: false },
  failedLogins: { type: Number, default: 0 },
  lockUntil: { type: Date },
  // MongoDB deletes the document automatically shortly after this date (TTL index).
  expiresAt: { type: Date, index: { expireAfterSeconds: 0 } },
  addedBy: { type: String, default: '' },
  lastLogin: { type: Date }
}, { timestamps: true });

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
