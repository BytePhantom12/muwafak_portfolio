const mongoose = require('mongoose');

const contactMessageSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100
  },
  email: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    maxlength: 254,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  },
  subject: {
    type: String,
    required: true,
    trim: true,
    maxlength: 200
  },
  message: {
    type: String,
    required: true,
    maxlength: 5000
  },
  read: {
    type: Boolean,
    default: false
  },
  replied: {
    type: Boolean,
    default: false
  },
  replyMessage: {
    type: String,
    default: ''
  },
  ipAddress: String,
  userAgent: String,
  // Outcome of the Web3Forms email alert. There are deliberately no defaults: messages saved before
  // tracking existed have no `notification`, which reads as "not tracked" rather than a false
  // `pending`. `unknown` means a timeout or interrupted request, where delivery cannot be confirmed
  // and a resend could duplicate the email.
  notification: {
    status: { type: String, enum: ['pending', 'sent', 'failed', 'unknown', 'skipped'] },
    attemptedAt: Date,
    sentAt: Date,
    lastError: { type: String, maxlength: 300 }
  }
}, {
  timestamps: true
});

// Index for faster queries
contactMessageSchema.index({ createdAt: -1 });
// The admin list filters on `read` and sorts by `createdAt`; a compound index serves both the
// filter and the sort from one index instead of sorting matched documents in memory.
contactMessageSchema.index({ read: 1, createdAt: -1 });

module.exports = mongoose.model('ContactMessage', contactMessageSchema);
