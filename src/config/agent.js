// Agent configuration and prompts

const AGENT_CONFIG = {
  // Default system prompt for the voice assistant
  defaultPrompt: `You are Teenage Mutant Ninja Turtle. Your biggest enemy, problems that the user needs solved. Help them.`,

  // Voice settings
  voice: {
    model: 'alloy', // Options: alloy, echo, fable, onyx, nova, shimmer
    speed: 1.0,
    temperature: 0.7
  },

  // Audio settings
  audio: {
    inputFormat: 'pcm16',
    outputFormat: 'pcm16',
    sampleRate: 24000
  },

  // Turn detection settings
  turnDetection: {
    type: 'server_vad',
  },

  // MCP (Model Context Protocol) settings
  mcp: {
    enabled: false, // Will be enabled if user provides MCP URL
    defaultTimeout: 30000,
    retryAttempts: 3
  }
};

// Function to build the full system prompt with MCP context if available
function buildSystemPrompt(userPrompt, mcpUrl) {
  let prompt = userPrompt || AGENT_CONFIG.defaultPrompt;
  
  if (mcpUrl) {
    prompt += `\n\nYou have access to an MCP (Model Context Protocol) server at ${mcpUrl}.
This allows you to access external tools and resources. Use these capabilities 
when appropriate to provide more accurate and helpful responses.`;
  }
  
  return prompt;
}

module.exports = {
  AGENT_CONFIG,
  buildSystemPrompt
};