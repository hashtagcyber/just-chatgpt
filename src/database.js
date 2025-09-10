const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { promisify } = require('util');

function initDatabase() {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.db');
  const db = new sqlite3.Database(dbPath);

  // Custom promisified run that returns the result object with lastID
  const runAsync = (sql, ...params) => {
    return new Promise((resolve, reject) => {
      db.run(sql, params, function(err) {
        if (err) reject(err);
        else resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
  };
  
  const getAsync = promisify(db.get.bind(db));
  const allAsync = promisify(db.all.bind(db));

  db.serialize(() => {
    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        descope_user_id TEXT UNIQUE NOT NULL,
        email TEXT,
        openai_api_key TEXT,
        mcp_url TEXT,
        custom_prompt TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        refresh_token TEXT,
        ephemeral_key TEXT,
        expires_at DATETIME NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);
    
    // Add refresh_token column if it doesn't exist (for existing databases)
    db.run(`ALTER TABLE sessions ADD COLUMN refresh_token TEXT`, (err) => {
      // Ignore error if column already exists
      if (err && !err.message.includes('duplicate column')) {
        console.error('Migration error:', err);
      }
    });

    db.run(`
      CREATE TABLE IF NOT EXISTS key_values (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        key TEXT NOT NULL,
        value TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, key),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);

    // Add custom_prompt column if it doesn't exist (for existing databases)
    db.run(`ALTER TABLE users ADD COLUMN custom_prompt TEXT`, (err) => {
      // Ignore error if column already exists
    });
    
    db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_key_values_user_key ON key_values(user_id, key)`);
  });

  setInterval(() => {
    db.run(`DELETE FROM sessions WHERE expires_at < datetime('now')`, (err) => {
      if (err) console.error('Error cleaning up sessions:', err);
    });
  }, 60 * 60 * 1000);

  return {
    getUserByDescopeId: {
      get: (descopeId) => getAsync('SELECT * FROM users WHERE descope_user_id = ?', descopeId)
    },
    
    createUser: {
      run: (descopeId) => runAsync('INSERT INTO users (descope_user_id) VALUES (?)', descopeId)
    },
    
    updateUserApiKey: {
      run: (apiKey, userId) => runAsync('UPDATE users SET openai_api_key = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', apiKey, userId)
    },
    
    updateUserMcpUrl: {
      run: (mcpUrl, userId) => runAsync('UPDATE users SET mcp_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', mcpUrl, userId)
    },
    
    createSession: {
      run: (id, userId, refreshToken, expiresAt) => 
        runAsync('INSERT INTO sessions (id, user_id, refresh_token, expires_at) VALUES (?, ?, ?, ?)', id, userId, refreshToken, expiresAt)
    },
    
    getSession: {
      get: (id) => getAsync('SELECT * FROM sessions WHERE id = ? AND expires_at > datetime("now")', id)
    },
    
    deleteSession: {
      run: (id) => runAsync('DELETE FROM sessions WHERE id = ?', id)
    },
    
    getKeyValue: {
      get: (userId, key) => getAsync('SELECT value FROM key_values WHERE user_id = ? AND key = ?', userId, key)
    },
    
    setKeyValue: {
      run: (userId, key, value) => runAsync(`
        INSERT INTO key_values (user_id, key, value) 
        VALUES (?, ?, ?) 
        ON CONFLICT(user_id, key) 
        DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
      `, userId, key, value)
    },
    
    deleteKeyValue: {
      run: (userId, key) => runAsync('DELETE FROM key_values WHERE user_id = ? AND key = ?', userId, key)
    },
    
    listKeyValues: {
      all: (userId) => allAsync('SELECT key, value FROM key_values WHERE user_id = ?', userId)
    },
    
    db: {
      prepare: (sql) => ({
        get: (...params) => getAsync(sql, ...params),
        run: (...params) => runAsync(sql, ...params),
        all: (...params) => allAsync(sql, ...params)
      })
    }
  };
}

module.exports = { initDatabase };