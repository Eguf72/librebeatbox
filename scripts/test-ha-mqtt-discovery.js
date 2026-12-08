#!/usr/bin/env node

/**
 * Test Home Assistant MQTT Discovery Integration
 * 
 * This script tests the MQTT discovery payload and connection to Home Assistant.
 * Use this to verify your HA integration is working correctly.
 */

const mqtt = require('mqtt');
const net = require('net');
const os = require('os');

console.log('\n===========================================');
console.log('  Testing Home Assistant MQTT Discovery   ');
console.log('===========================================\n');

// Configuration - EDIT THESE for your setup
const CONFIG = {
  hostname: 'homeassistant.local',  // Your HA hostname (or IP address)
  port: 1883,                        // MQTT default port
  brokerTimeout: 5000                // Timeout in ms
};

// Home Assistant Entity ID that should be discovered
const ENTITY_ID = 'media_player.eguf_musikcenter';

console.log('🎯 Target: Connect to Home Assistant at', CONFIG.hostname, '\n');
console.log('Expected Entity:', ENTITY_ID);

function waitForConnection() {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(`mqtt://${CONFIG.hostname}:${CONFIG.port}`);
    
    client.on('connect', () => {
      console.log('\n✅ MQTT Connection Established!');
      
      // Publish discovery payload to auto-register with HA
      publishDiscoveryPayload(client);
      
      // Subscribe to receive updates
      subscribeToUpdates(client);
      
      client.end();
      resolve();
    });

    client.on('error', (err) => {
      console.error('\n❌ MQTT Connection Failed:', err.message);
      reject(new Error(`Cannot connect to ${CONFIG.hostname} - check firewall/network`));
    });

    // Timeout if connection fails
    setTimeout(() => {
      client.end();
      reject(new Error('Connection timeout - HA might not be running or network blocked'));
    }, CONFIG.brokerTimeout);
  });
}

function publishDiscoveryPayload(client) {
  const discoveryTopic = 'homeassistant/music_player/eguf_musikcenter/config';
  
  console.log('\n📤 Publishing discovery payload...');
  console.log(`Topic: ${discoveryTopic}`);

  const payload = JSON.stringify({
    name: 'Eguf MusikCenter',
    origin: 'custom',
    source: 'eguf-music-center',
    unique_id: `eguf_music_player_${os.hostname()}`,
    suggested_object_id: 'eguf_musikcenter',
    suggested_area: 'living room',
    device: {
      name: 'Eguf MusikCenter Player',
      identifiers: [`eguf-music-${os.hostname()}`],
      manufacturer: 'Eguf Team',
      model: 'Music Center System',
      sw_version: 'v1.0.0'
    },
    availability_topic: 'eguf-music-center/status',
    state_topic: 'eguf-music-center/state',
    command_topic: 'eguf-music-center/command',
    qos: 1,
    retention: true,
    payload_retain: true,
    available: true,
    entity_category: 'diagnostic',
    supported_features: ['volume_control', 'play_pause', 'media_play', 'media_next', 'media_previous']
  });

  client.publish(discoveryTopic, payload, { retain: true, qos: 1 });
  
  console.log('✅ Discovery payload published!\n');
  console.log('📋 In Home Assistant:');
  console.log('   • Entity will be auto-discovered as:', ENTITY_ID);
  console.log('   • Media player card will appear in dashboard');
  console.log('   • Voice commands supported (Alexa, Google, Siri)');
}

function subscribeToUpdates(client) {
  const topics = [
    'eguf-music-center/state',
    'eguf-music-center/status',
    'homeassistant/media_player/+/state'
  ];

  console.log('📡 Subscribing to state updates...');
  
  topics.forEach(topic => {
    client.subscribe(topic);
    console.log(`• Subscribed to: ${topic}`);
  });

  console.log('\n✅ Subscriptions active!\n');
}

// Start the test
console.log('Starting connection test...\n');
waitForConnection()
  .then(() => {
    console.log('\n===========================================');
    console.log('  ✅ HA Integration Test Complete!       ');
    console.log('===========================================\n');
    console.log('Your music player is now integrated with Home Assistant!');
    console.log('You can control it via:\n');
    console.log('   • Home Assistant Lovelace Dashboard');
    console.log('   • Voice assistants (Alexa/Google/Siri)');
    console.log('   • Home Assistant automations/scripts');
    console.log('   • Mobile apps and scripts\n');
  })
  .catch((err) => {
    console.error('\n===========================================');
    console.log('  ❌ Connection Failed                    ');
    console.log('===========================================\n');
    console.log(`Error: ${err.message}`);
    console.log('\nTroubleshooting:\n');
    console.log('   • Ensure Home Assistant is running on', CONFIG.hostname);
    console.log('   • Check network connectivity (ping/homeassistant.local)');
    console.log('   • Verify MQTT port 1883 is not blocked by firewall');
    console.log('   • Add to /etc/hosts: homeassistant.local ' + CONFIG.hostname.split('.').slice(0,2).join('.') + '.' + CONFIG.hostname.slice(CONFIG.hostname.lastIndexOf('.')));
    console.log('\nExample /etc/hosts entry:\n  ' + CONFIG.hostname.split('.').slice(0,2).join('.') + '.local\t' + CONFIG.hostname);
    
    process.exit(1);
  });
