const express = require('express');
const { AGENT_CONFIG, buildSystemPrompt } = require('./config/agent');

function apiRoutes(db) {
  const router = express.Router();

  const requireAuth = (req, res, next) => {
    // Log what we receive
    console.log('requireAuth middleware for', req.path, {
      userId: req.userId,
      sessionId: req.sessionId,
      userObj: req.user,
      cookies: req.cookies?.session_id?.substring(0, 8) + '...'
    });
    
    // Check our custom session validation from cookie
    if (!req.userId || !req.sessionId) {
      console.error('Auth failed for', req.path, {
        hasUserId: !!req.userId,
        hasSessionId: !!req.sessionId,
        userId: req.userId,
        sessionId: req.sessionId,
        cookies: req.cookies,
        headers: req.headers.cookie
      });
      return res.status(401).json({ error: 'Not authenticated' });
    }
    next();
  };

  router.get('/user/profile', requireAuth, async (req, res) => {
    const user = await db.db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
    
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const mcpUrl = user.mcp_url;

    res.json({
      id: user.id,
      email: user.email,
      hasApiKey: !!user.openai_api_key,
      hasMcpUrl: !!mcpUrl,
      mcpUrl: mcpUrl,
      createdAt: user.created_at
    });
  });

  router.put('/user/api-key', requireAuth, async (req, res) => {
    const { apiKey } = req.body;
    
    if (!apiKey) {
      return res.status(400).json({ error: 'API key required' });
    }
    
    // Validate OpenAI API key format
    if (!apiKey.startsWith('sk-') || apiKey.length < 40) {
      return res.status(400).json({ error: 'Invalid API key format' });
    }

    try {
      await db.updateUserApiKey.run(apiKey, req.userId);
      res.json({ success: true });
    } catch (error) {
      console.error('Failed to update API key:', error);
      res.status(500).json({ error: 'Failed to update API key' });
    }
  });

  router.put('/user/mcp-url', requireAuth, async (req, res) => {
    const { mcpUrl } = req.body;
    
    try {
      await db.updateUserMcpUrl.run(mcpUrl || null, req.userId);
      res.json({ success: true });
    } catch (error) {
      console.error('Failed to update MCP URL:', error);
      res.status(500).json({ error: 'Failed to update MCP URL' });
    }
  });

  router.put('/user/prompt', requireAuth, async (req, res) => {
    const { prompt } = req.body;
    
    try {
      await db.db.prepare('UPDATE users SET custom_prompt = ? WHERE id = ?').run(prompt || null, req.userId);
      res.json({ success: true });
    } catch (error) {
      console.error('Failed to update prompt:', error);
      res.status(500).json({ error: 'Failed to update prompt' });
    }
  });

  router.post('/session/token', requireAuth, async (req, res) => {
    try {
      const user = await db.db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
      
      if (!user || !user.openai_api_key) {
        return res.status(400).json({ error: 'No API key configured' });
      }

      // Get configuration for voice and audio settings
      const config = AGENT_CONFIG;
      
      const response = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${user.openai_api_key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          session: {
            type: 'realtime',
            model: 'gpt-realtime',
            // Audio configuration set during token creation
            audio: {
              output: {
                voice: config.voice?.model || 'alloy'
              }
            }
          }
        })
      });

      if (!response.ok) {
        const error = await response.text();
        console.error('OpenAI API error:', error);
        return res.status(response.status).json({ error: 'Failed to create session' });
      }

      const data = await response.json();
      
      // Store the ephemeral key for tracking (optional)
      // OpenAI returns expires_at as Unix timestamp in seconds, we need ISO string for SQLite
      let expiresAt;
      if (data.expires_at) {
        // Convert Unix timestamp (seconds) to ISO string
        expiresAt = new Date(data.expires_at * 1000).toISOString();
      } else {
        // Default to 1 hour from now
        expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      }
      
      // Only update ephemeral_key, don't touch the session expires_at
      // The session has its own expiry time (24 hours)
      await db.db.prepare('UPDATE sessions SET ephemeral_key = ? WHERE id = ?')
        .run(data.value, req.sessionId);

      res.json({ 
        token: data.value,
        expiresAt: data.expires_at
      });
    } catch (error) {
      console.error('Failed to create session token:', error);
      res.status(500).json({ error: 'Failed to create session token' });
    }
  });

  router.get('/kv/:key', requireAuth, async (req, res) => {
    const { key } = req.params;
    const result = await db.getKeyValue.get(req.userId, key);
    
    if (!result) {
      return res.status(404).json({ error: 'Key not found' });
    }

    res.json({ key, value: result.value });
  });

  router.put('/kv/:key', requireAuth, async (req, res) => {
    const { key } = req.params;
    const { value } = req.body;
    
    if (value === undefined) {
      return res.status(400).json({ error: 'Value required' });
    }

    try {
      await db.setKeyValue.run(req.userId, key, JSON.stringify(value));
      res.json({ success: true });
    } catch (error) {
      console.error('Failed to set key-value:', error);
      res.status(500).json({ error: 'Failed to set value' });
    }
  });

  router.delete('/kv/:key', requireAuth, async (req, res) => {
    const { key } = req.params;
    
    try {
      const result = await db.deleteKeyValue.run(req.userId, key);
      
      if (result.changes === 0) {
        return res.status(404).json({ error: 'Key not found' });
      }

      res.json({ success: true });
    } catch (error) {
      console.error('Failed to delete key-value:', error);
      res.status(500).json({ error: 'Failed to delete value' });
    }
  });

  router.get('/kv', requireAuth, async (req, res) => {
    try {
      const results = await db.listKeyValues.all(req.userId);
      const kvPairs = {};
      
      results.forEach(row => {
        kvPairs[row.key] = JSON.parse(row.value);
      });

      res.json(kvPairs);
    } catch (error) {
      console.error('Failed to list key-values:', error);
      res.status(500).json({ error: 'Failed to list values' });
    }
  });
  
  router.get('/config/descope', (req, res) => {
    const projectId = process.env.DESCOPE_PROJECT_ID;
    if (!projectId) {
      return res.status(404).json({ error: 'Descope not configured' });
    }
    res.json({ projectId });
  });

  router.get('/config/agent', requireAuth, async (req, res) => {
    console.log('Inside /config/agent handler:', {
      userId: req.userId,
      sessionId: req.sessionId,
      path: req.path,
      originalUrl: req.originalUrl
    });
    
    // IMPORTANT: Prevent caching of this endpoint
    // We need fresh config for each OpenAI session
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Expires': '0',
      'Surrogate-Control': 'no-store'
    });
    
    try {
      // Try to get the user with all columns
      const user = await db.db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
      
      const mcpUrl = user?.mcp_url;
      const customPrompt = user?.custom_prompt;
      
      const systemPrompt = buildSystemPrompt(customPrompt, mcpUrl);
      
      res.json({
        ...AGENT_CONFIG,
        systemPrompt,
        mcpUrl: mcpUrl || null,
        customPrompt: customPrompt || null,
        // Add a timestamp to ensure uniqueness
        timestamp: Date.now()
      });
    } catch (error) {
      console.error('Error fetching agent config:', error);
      // Return defaults if there's an error
      res.json({
        ...AGENT_CONFIG,
        systemPrompt: AGENT_CONFIG.defaultPrompt,
        mcpUrl: null,
        customPrompt: null,
        timestamp: Date.now()
      });
    }
  });

  return router;
}

module.exports = apiRoutes;