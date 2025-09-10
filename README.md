# Just ChatGPT - Voice Assistant Web Application

A self-hosted web application that provides a voice interface to OpenAI's Realtime API. Features authentication through Descope, support for MCP (Model Context Protocol) servers, and a clean voice-first interface optimized for both desktop and mobile devices.

**Live Demo:** [https://just-chatgpt.totallylegitsite.com](https://just-chatgpt.totallylegitsite.com)

## Features

- 🎤 **Voice-First Interface** - Clean, distraction-free voice assistant experience
- 🔐 **Authentication** - User authentication via Descope
- 🔑 **BYOK (Bring Your Own Key)** - Users provide their own OpenAI API keys
- 🌐 **MCP Integration** - Connect to Model Context Protocol servers for enhanced capabilities
- 📱 **Responsive Design** - Optimized for both desktop and mobile devices
- 🎨 **Customizable Prompts** - Users can customize the AI assistant's personality
- 💾 **Persistent Storage** - SQLite database for user preferences and session management
- 🐳 **Docker Support** - Easy deployment with containerization

## Prerequisites

Before setting up this application, you'll need:

### 1. OpenAI API Key
- Sign up at [OpenAI Platform](https://platform.openai.com)
- Generate an API key with access to the Realtime API
- Your users will need their own API keys

### 2. Descope Project
- Create a free account at [Descope.com](https://descope.com)
- Create a new project and note your Project ID
- Configure authentication methods (e.g., Magic Link, OAuth, etc.)

### 3. MCP Server (Optional but Recommended)
- For enhanced AI capabilities with external tool access
- [MCPTotal.io](https://mcptotal.io) provides a free tier with many useful integrations:
- Alternatively, you can run your own MCP server

## Installation

### Local Development

1. **Clone the repository:**
```bash
git clone https://github.com/yourusername/just-chatgpt.git
cd just-chatgpt
```

2. **Install dependencies:**
```bash
npm install
```

3. **Configure environment variables:**
```bash
cp .env.example .env
```

Edit `.env` and add your configuration:
```env
# Descope Configuration (required)
DESCOPE_PROJECT_ID=your-descope-project-id

# Server Configuration
PORT=3000
NODE_ENV=development

# Optional: Database path (defaults to ./data/app.db)
DB_PATH=/path/to/database.db
```

4. **Start the development server:**
```bash
npm run dev
```

The application will be available at `http://localhost:3000`

### Docker Deployment

1. **Build the Docker image:**
```bash
./build.sh
```

2. **Run the container:**
```bash
./run.sh
```

Or manually:
```bash
docker run -d \
  -p 3000:3000 \
  -e DESCOPE_PROJECT_ID=your-project-id \
  -e NODE_ENV=production \
  -v ./data:/app/data \
  chatgpt-wrapper
```

## Usage

### Initial Setup

1. **Access the application** at your configured URL
2. **Authenticate** using your configured Descope authentication method
3. **Configure your OpenAI API key** in Settings:
   - Click the hamburger menu (☰)
   - Select Settings
   - Enter your OpenAI API key
   - Save changes

### Optional Configuration

#### MCP Server
To enable MCP capabilities:
1. Go to Settings
2. Enter your MCP server URL (e.g., from MCPTotal.io)
3. Save changes

#### Custom AI Personality
1. Go to Settings
2. Enter a custom system prompt
3. Save changes

### Using the Voice Assistant

1. **Click the microphone button** to start a conversation
2. **Speak naturally** - the AI will respond with voice
3. **Use Push-to-Talk** or let the voice activity detection handle turn-taking
4. **Scroll** to adjust volume (mobile optimized)

## Architecture

### Technology Stack
- **Backend:** Node.js with Express
- **Database:** SQLite3
- **Authentication:** Descope SDK
- **AI:** OpenAI Realtime API
- **Frontend:** Vanilla JavaScript with responsive CSS

### Key Components

- `src/server.js` - Main Express server with session management
- `src/auth.js` - Descope authentication integration
- `src/api.js` - API endpoints for user management and OpenAI token generation
- `src/database.js` - SQLite database initialization and queries
- `src/config/agent.js` - AI agent configuration and prompts
- `src/public/app.js` - Frontend application logic
- `src/public/index.html` - Main UI with responsive design


## License

This project is licensed under the MIT License - see the LICENSE file for details.


## Try It Now

Scan this code with your R1 device to demo the application:

![R1 Demo Code](creations-code.png)