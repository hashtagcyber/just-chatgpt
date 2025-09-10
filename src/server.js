const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const path = require('path');
const { createServer } = require('http');
const dotenv = require('dotenv');

const { initDatabase } = require('./database');
const authRoutes = require('./auth');
const apiRoutes = require('./api');

dotenv.config();

const app = express();
const server = createServer(app);
const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: process.env.FRONTEND_URL || `http://localhost:${PORT}`,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Cookie'],
  exposedHeaders: ['Set-Cookie']
}));

app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

const db = initDatabase();

// Custom session validation middleware
app.use(async (req, res, next) => {
  const sessionId = req.cookies.session_id;
  
  // Log cookie status for debugging
  if (req.path === '/api/auth/me' || req.path === '/api/config/agent' || req.url.includes('/config/agent')) {
    console.log(`Auth check for ${req.path} (URL: ${req.url}) - Cookies:`, req.cookies);
    console.log(`Auth check for ${req.path} - Session ID:`, sessionId ? sessionId.substring(0, 8) + '...' : 'none');
  }
  
  if (sessionId) {
    try {
      // Log before query
      if (req.path === '/api/config/agent' || req.url.includes('/config/agent')) {
        console.log(`Querying session for ${req.path} with ID:`, sessionId);
      }
      
      // Query sessions - comparing ISO datetime strings directly
      const session = await db.db.prepare(
        `SELECT s.*, u.* FROM sessions s 
         JOIN users u ON s.user_id = u.id 
         WHERE s.id = ? 
         AND s.expires_at > datetime('now')`
      ).get(sessionId);
      
      if (req.path === '/api/config/agent' || req.url.includes('/config/agent')) {
        console.log(`Session query result:`, {
          found: !!session,
          userId: session?.user_id,
          expiresAt: session?.expires_at
        });
      }
      
      if (session) {
        req.userId = session.user_id;
        req.sessionId = sessionId;
        req.user = {
          id: session.user_id,
          descopeUserId: session.descope_user_id,
          hasApiKey: !!session.openai_api_key,
          hasMcpUrl: !!session.mcp_url
        };
        
        // Extend session on activity (sliding expiration)
        const newExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        await db.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(newExpiry, sessionId);
        
        if (req.path === '/api/auth/me' || req.path === '/api/config/agent' || req.url.includes('/config/agent')) {
          console.log(`Auth check for ${req.path} - Session valid for user:`, session.user_id);
          console.log(`req.userId set to:`, req.userId);
          console.log(`req.sessionId set to:`, req.sessionId);
        }
      } else {
        if (req.path === '/api/auth/me' || req.path === '/api/config/agent' || req.url.includes('/config/agent')) {
          console.log(`Session not found or expired for ${req.path}`);
          // Check if session exists but is expired
          const expiredSession = await db.db.prepare(
            'SELECT *, typeof(expires_at) as expires_type FROM sessions WHERE id = ?'
          ).get(sessionId);
          if (expiredSession) {
            console.log('Session exists but expired:', {
              expiresAt: expiredSession.expires_at,
              expiresAtType: typeof expiredSession.expires_at,
              expiresTypeInDB: expiredSession.expires_type,
              now: new Date().toISOString(),
              nowTimestamp: Date.now(),
              // Try to interpret the value
              asDate: new Date(expiredSession.expires_at).toISOString()
            });
          } else {
            console.log('Session does not exist in database');
          }
        }
      }
    } catch (error) {
      console.error('Session validation error for', req.path, ':', error);
    }
  } else {
    if (req.path === '/api/config/agent' || req.url.includes('/config/agent')) {
      console.log('No session cookie present for', req.path);
    }
  }
  
  next();
});

// Add logging middleware right before route handlers
app.use((req, res, next) => {
  if (req.path.includes('/config/agent')) {
    console.log('Pre-route middleware check:', {
      path: req.path,
      url: req.url,
      userId: req.userId,
      sessionId: req.sessionId,
      cookies: req.cookies?.session_id?.substring(0, 8) + '...'
    });
  }
  next();
});

app.use('/api/auth', authRoutes(db));
app.use('/api', apiRoutes(db));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});