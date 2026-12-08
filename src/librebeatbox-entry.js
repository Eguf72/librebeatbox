// LibreBeatbox Application Entry Point
const { SourcesManager } = require('./sources/sources');
const HomeAssistantIntegration = require('./homeassistant');

async function main() {
  console.log('🎵 Starting LibreBeatbox v1.0.0 ...\n');
  
  // Initialize application
  const sources = await SourcesManager.load();
  console.log('✅ LibreBeatbox ready with sources:', Object.keys(sources));
  
  return { SourcesManager };
}

module.exports = { main };
