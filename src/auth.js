const express = require('express');
const { v4: uuidv4 } = require('uuid');

function authRoutes(db) {
  const router = express.Router();

  router.post('/login', async (req, res) => {
    try {
      const { sessionToken, refreshToken } = req.body;
      
      console.log('Received token:', sessionToken ? `${sessionToken.substring(0, 50)}...` : 'none');
      
      if (!sessionToken) {
        return res.status(400).json({ error: 'No session token provided' });
      }

      const descopeUser = await verifyDescopeToken(sessionToken, refreshToken);
      console.log('Verification result:', descopeUser);
      
      if (!descopeUser) {
        return res.status(401).json({ error: 'Invalid token' });
      }

      let user;
      try {
        user = await db.getUserByDescopeId.get(descopeUser.userId);
      } catch (error) {
        console.error('Database error fetching user:', error);
        return res.status(500).json({ error: 'Database error' });
      }
      
      if (!user) {
        try {
          const result = await db.createUser.run(descopeUser.userId);
          user = { 
            id: result.lastID, 
            descope_user_id: descopeUser.userId
          };
        } catch (error) {
          console.error('Database error creating user:', error);
          return res.status(500).json({ error: 'Failed to create user' });
        }
      }

      const sessionId = uuidv4();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      
      try {
        // Store refresh token if available
        const storedRefreshToken = descopeUser.refreshToken || refreshToken;
        await db.createSession.run(sessionId, user.id, storedRefreshToken, expiresAt);
      } catch (error) {
        console.error('Database error creating session:', error);
        return res.status(500).json({ error: 'Failed to create session' });
      }

      // Set session cookie - this is our primary auth mechanism
      const isProduction = process.env.NODE_ENV === 'production';
      const cookieOptions = {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000,
        path: '/'  // Ensure cookie is available on all paths
      };
      
      console.log('Setting session cookie:', { 
        sessionId: sessionId.substring(0, 8) + '...', 
        secure: cookieOptions.secure,
        env: process.env.NODE_ENV || 'development'
      });
      
      res.cookie('session_id', sessionId, cookieOptions);

      res.json({ 
        success: true,
        sessionId: sessionId,  // Return sessionId for R1 secure storage
        user: {
          id: user.id,
          hasApiKey: !!user.openai_api_key
        }
      });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ error: 'Login failed' });
    }
  });

  router.post('/logout', async (req, res) => {
    try {
      // Use the sessionId from our custom middleware
      const sessionId = req.sessionId || req.cookies.session_id;
      
      if (sessionId) {
        // Get the refresh token from session to logout from Descope
        const session = await db.db.prepare('SELECT refresh_token FROM sessions WHERE id = ?').get(sessionId);
        
        if (session?.refresh_token) {
          try {
            const DescopeClient = require('@descope/node-sdk');
            const descopeClient = DescopeClient({ 
              projectId: process.env.DESCOPE_PROJECT_ID
            });
            
            // Logout from Descope to invalidate the session
            await descopeClient.logout(session.refresh_token);
            console.log('Logged out from Descope');
          } catch (error) {
            console.error('Descope logout error:', error);
            // Continue with local logout even if Descope logout fails
          }
        }
        
        await db.deleteSession.run(sessionId);
      }
      
      res.clearCookie('session_id', {
        path: '/',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax'
      });
      res.json({ success: true });
    } catch (error) {
      console.error('Logout error:', error);
      res.status(500).json({ error: 'Logout failed' });
    }
  });

  router.get('/me', async (req, res) => {
    // Use our custom session validation
    if (!req.userId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const user = await db.db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
    
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      id: user.id,
      hasApiKey: !!user.openai_api_key,
      hasMcpUrl: !!user.mcp_url
    });
  });

  router.post('/restore-session', async (req, res) => {
    try {
      const { sessionId } = req.body;
      
      if (!sessionId) {
        return res.status(400).json({ error: 'No session ID provided' });
      }
      
      // Verify the session exists and is valid
      const session = await db.db.prepare(
        'SELECT s.*, u.* FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.id = ? AND datetime(s.expires_at) > datetime("now")'
      ).get(sessionId);
      
      if (!session) {
        return res.status(401).json({ error: 'Invalid or expired session' });
      }
      
      // Set the session cookie for this request
      const isProduction = process.env.NODE_ENV === 'production';
      const cookieOptions = {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000,
        path: '/'
      };
      
      console.log('Restoring session cookie from R1 storage:', { 
        sessionId: sessionId.substring(0, 8) + '...', 
        secure: cookieOptions.secure
      });
      
      res.cookie('session_id', sessionId, cookieOptions);
      
      // Extend session expiry
      const newExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await db.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(newExpiry, sessionId);
      
      res.json({
        id: session.user_id,
        hasApiKey: !!session.openai_api_key,
        hasMcpUrl: !!session.mcp_url
      });
    } catch (error) {
      console.error('Session restore error:', error);
      res.status(500).json({ error: 'Failed to restore session' });
    }
  });

  router.post('/refresh', async (req, res) => {
    try {
      const sessionId = req.sessionId || req.cookies.session_id;
      
      if (!sessionId) {
        return res.status(401).json({ error: 'No session' });
      }

      const session = await db.db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
      
      if (!session || !session.refresh_token) {
        return res.status(401).json({ error: 'No refresh token available' });
      }

      const DescopeClient = require('@descope/node-sdk');
      const descopeClient = DescopeClient({ 
        projectId: process.env.DESCOPE_PROJECT_ID
      });

      try {
        const refreshResponse = await descopeClient.refresh(session.refresh_token);
        
        // Update stored refresh token if a new one is provided
        if (refreshResponse.refreshToken) {
          await db.db.prepare('UPDATE sessions SET refresh_token = ? WHERE id = ?')
            .run(refreshResponse.refreshToken, sessionId);
        }

        res.json({ success: true });
      } catch (error) {
        console.error('Token refresh failed:', error);
        res.status(401).json({ error: 'Token refresh failed' });
      }
    } catch (error) {
      console.error('Refresh error:', error);
      res.status(500).json({ error: 'Refresh failed' });
    }
  });

  return router;
}

async function verifyDescopeToken(sessionToken, refreshToken) {
  try {
    const DescopeClient = require('@descope/node-sdk');
    
    console.log('Descope Project ID:', process.env.DESCOPE_PROJECT_ID);
    
    const descopeClient = DescopeClient({ 
      projectId: process.env.DESCOPE_PROJECT_ID
    });

    console.log('Validating token with Descope SDK...');
    console.log('Has session token:', !!sessionToken);
    console.log('Has refresh token:', !!refreshToken);
    
    let validationResult;
    
    // According to the Node SDK docs, validateAndRefreshSession is preferred when both tokens available
    if (refreshToken && sessionToken) {
      try {
        // This will validate the session and refresh if needed
        validationResult = await descopeClient.validateAndRefreshSession(sessionToken, refreshToken);
        console.log('Used validateAndRefreshSession successfully');
      } catch (error) {
        console.log('validateAndRefreshSession failed:', error.message);
        // If refresh fails, try just validating the session
        try {
          validationResult = await descopeClient.validateSession(sessionToken);
          console.log('Fallback to validateSession succeeded');
        } catch (validateError) {
          console.error('Session validation also failed:', validateError.message);
          return null;
        }
      }
    } else if (sessionToken) {
      // Only have session token, just validate it
      try {
        validationResult = await descopeClient.validateSession(sessionToken);
        console.log('Used validateSession successfully');
      } catch (error) {
        console.error('Session validation failed:', error.message);
        return null;
      }
    } else {
      console.error('No session token provided');
      return null;
    }
    
    console.log('Validation response received');
    console.log('Has token data:', !!validationResult?.token);
    console.log('Has new session token:', !!validationResult?.sessionToken);
    console.log('Has new refresh token:', !!validationResult?.refreshToken);
    
    if (!validationResult || !validationResult.token) {
      console.error('Descope token validation failed - no token in response');
      return null;
    }
    
    const tokenData = validationResult.token;
    
    // Extract user ID from the token claims
    const userId = tokenData.sub || tokenData.userId;
    
    if (!userId) {
      console.error('No user ID (sub) found in token claims');
      return null;
    }
    
    console.log('Extracted user ID:', userId);
    
    // Return the user info and any refreshed tokens
    return { 
      userId,
      sessionToken: validationResult.sessionToken || sessionToken,  // Use new token if refreshed
      refreshToken: validationResult.refreshToken || refreshToken   // Use new refresh token if provided
    };
  } catch (error) {
    console.error('Descope verification error:', error.message);
    console.error('Stack trace:', error.stack);
    return null;
  }
}

module.exports = authRoutes;