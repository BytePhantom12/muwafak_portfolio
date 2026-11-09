const jwt = require('jsonwebtoken');
const User = require('../models/User');

const auth = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    
    if (!token) {
      return res.status(401).json({ message: 'No token, authorization denied' });
    }
    
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(503).json({ message: 'Authentication service is not configured' });
    }
    const decoded = jwt.verify(token, secret);
    // Runs on every protected request. lean() plus an explicit projection avoids hydrating a
    // full Mongoose document just to read four session fields.
    const user = await User.findById(decoded.userId)
      .select('name email role status createdAt updatedAt activeSessionId activeSessionExpiresAt')
      .lean();
    
    if (!user) {
      return res.status(401).json({ message: 'Token is not valid' });
    }
    if (user.status !== 'active' || user.role !== 'admin') {
      return res.status(403).json({ message: 'Administrator access required' });
    }
    
    // Validate session ID and expiration against MongoDB
    if (!decoded.sessionId) {
      return res.status(401).json({ message: 'Token is missing session identification', code: 'SESSION_INVALID' });
    }

    if (!user.activeSessionId || user.activeSessionId !== decoded.sessionId) {
      return res.status(401).json({ 
        message: 'Your session has ended because your account was signed in from another location.',
        code: 'SESSION_REPLACED'
      });
    }

    if (user.activeSessionExpiresAt && new Date(user.activeSessionExpiresAt) < new Date()) {
      return res.status(401).json({ 
        message: 'Session expired',
        code: 'SESSION_EXPIRED'
      });
    }
    
    req.userId = decoded.userId;
    // Keep session identifiers available for authorization above, but never expose them through
    // the authenticated-user response consumed by the frontend.
    const { activeSessionId, activeSessionExpiresAt, ...safeUser } = user;
    req.user = safeUser;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error.message);
    res.status(401).json({ message: 'Token is not valid' });
  }
};

module.exports = auth;
