// Application entry point - exports all modules

const SourcesManager = require('./sources/sources');
const homeAssistant = require('./homeassistant/index');

module.exports = {
  SourcesManager,
  homeAssistant
};
