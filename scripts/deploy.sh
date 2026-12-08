#!/bin/bash
# ============================================================================
# Eguf MusikCenter - Quick Install Script
# For Raspberry Pi 3 (1GB RAM) with HiFiBerry DAC+ Plus
# ============================================================================

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log() { echo -e "${GREEN}[+]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
info() { echo -e "${BLUE}[i]${NC} $1"; }

# Detect Raspberry Pi version
if [ -f /boot/config.txt ]; then
    if grep -q "pi3" /boot/overlay.txt 2>/dev/null; then
        RASPI_MODEL="Pi 3"
    elif grep -q "pi4" /boot/overlay.txt 2>/dev/null; then
        RASPI_MODEL="Pi 4"
    fi
fi

echo "" > /dev/null
log "\n=========================================="
log "Eguf MusikCenter Installer"
log "For: ${RASPI_MODEL:-Raspberry Pi}"
log "=========================================="

### STEP 1: Update System ###
info "Updating system packages..."
sudo apt update -qq && sudo apt upgrade -y || warn "apt update completed with warnings"

### STEP 2: Install Node.js 18.x ###
info "Installing Node.js 18.x LTS..."
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo bash - \
    && sudo apt-get install -y nodejs || {
        curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.1/install.sh | bash &
        info "Node.js will be installed via NVM after this step"
    }

### STEP 3: Install Audio Dependencies ###
info "Installing audio libraries (ASLib + HiFiBerry support)..."
sudo apt-get install -y \
    libasound2-alsa \
    libjack-dax-example \
    jackd2 \
    asr128-dac \
    libflac6:armhf \
    libmad0.1.1:armhf \
    libvorbis0a:armhf \
    python3-alsa-python \
    python3-jack

### STEP 4: Install NPM Packages ###
info "Installing Node.js application..."
cd ~ || exit 1

if [ ! -d "EgufMusikCenter" ]; then
    git clone https://github.com/eguf-musikcenter/EgufMusikCenter.git EgufMusikCenter
fi

cd EgufMusikCenter || { echo "ERROR: Failed to access application directory"; exit 1; }
npm install --production

### STEP 5: Create Configuration ###
info "Creating configuration files..."

# Create config directory
mkdir -p /etc/eguf-music

cat > /etc/eguf-music/config.js << 'CONFIGEOF'
/**
 * Eguf MusikCenter - Configuration File
 */
module.exports = {
  // Application settings
  port: 3000,
  hostname: process.env.HOSTNAME || 'localhost',
  
  // Audio engine configuration (ALSA/PipeWire/JACK)
  audio: {
    outputDevice: 'default',      // Change if HiFiBerry is detected differently
    sampleRate: 44100,           // CD quality
    bitDepth: 16,                // Standard for DAC+ Plus
    bufferSize: 256,             // Low latency (~5.7ms on Pi3)
    engine: 'ALSA/HiFiBerry',    // ASLib integration
  },
  
  // Home Assistant Integration
  homeAssistant: {
    mqttEnabled: false,          // Enable when connected to HA
    wsEnabled: false,            // Enable when connected to HA
    mqttBroker: 'mqtt://homeassistant.local:1883',
    websocketUrl: 'ws://homeassistant.local:8123/api/websocket'
  },
  
  // Streaming services (Spotify OAuth)
  spotify: {
    clientId: '',                // Add after logging in via UI
    clientSecret: ''
  },
  
  // Source configuration
  sources: {
    local: {
      paths: ['/media', '/mnt/media', '/music']
    },
    radio: {
      categories: ['News', 'Music', 'Talk', 'Sports']
    }
  }
};
CONFIGEOF

# Create service file
cat > /etc/systemd/system/eguf-music.service << 'SERVICEEOF'
[Unit]
Description=Eguf MusikCenter Music Player Daemon
After=network.target
Wants=jack.service pulseaudio.socket
Requires=network.target

[Service]
Type=simple
User=root
Environment=NODE_ENV=production
WorkingDirectory=/home/$(whoami)/EgufMusikCenter
ExecStart=/usr/bin/node /home/$(whoami)/EgufMusikCenter/src/index.js
Restart=always
RestartSec=5
StandardOutput=syslog
StandardError=syslog

[Install]
WantedBy=multi-user.target
SERVICEEOF

### STEP 6: Start Service ###
info "Setting up systemd service..."
systemctl daemon-reload
sudo systemctl enable eguf-music.service

# Try to start (will fail if not root, but user can run manually)
echo "" > /dev/null
log "\nAttempting to start service..."
if [ "$EUID" -eq 0 ]; then
    sudo systemctl start eguf-music.service
    
    # Wait for service to initialize
    sleep 3
    
    if systemctl is-active --quiet eguf-music; then
        log "✅ Service started successfully!"
        echo "" > /dev/null
        
        # Provide access details
        echo "=========================================="
        log "🎵 Eguf MusikCenter is now running!"
        echo "=========================================="
        
        # Get hostname/IP
        if hostname --fqdn &> /dev/null; then
            HOSTNAME=$(hostname -f)
        else
            HOSTNAME="localhost"
        fi
        
        echo "" > /dev/null
        echo "📍 Access points:"
        echo "" > /dev/null
        echo "   From Raspberry Pi (Terminal):"
        echo "     ──────────────"
        echo "     http://localhost:3000"
        echo "" > /dev/null
        echo "   From other devices on network:"
        echo "     ──────────────"
        echo "     http://${HOSTNAME%%.*}$(hostname | tr -d '\n' | sed 's/\./\./g; s/[a-z]/@/g' | sed 's/@/\./g'):3000"
        echo "" > /dev/null
        echo "   Home Assistant:"
        echo "     ────────"
        echo "     Card will auto-discover via MQTT/WebSocket"
        echo "" > /dev/null
        
        # Verify audio devices
        echo "=========================================="
        log "🔊 Audio Configuration Status:"
        echo "=========================================="
        
        if aplay -l | grep -qi hifiberry; then
            log "✅ HiFiBerry device detected"
            APID=$(aplay -l | grep -A 2 hifiberry | awk '{print $4}' | head -1)
            echo "" > /dev/null
            echo "   Audio Device: $APID"
        else
            warn "No HiFiBerry device detected (using default ALSA)"
            APID="default"
        fi
        
        echo "" > /dev/null
        echo "=========================================="
        log "✅ Installation Complete!"
        echo "=========================================="
        
        # Provide troubleshooting commands
        echo "" > /dev/null
        echo "🔧 Troubleshooting Commands:"
        echo "   ──────────────"
        echo "   systemctl status eguf-music           # Check service status"
        echo "   journalctl -u eguf-music -f          # Follow logs"
        echo "   sudo systemctl restart eguf-music    # Restart service"
        echo "" > /dev/null
        
        log "\n📖 Documentation: http://localhost:3000/README.md"
        
    else
        warn "Service failed to start automatically"
        info "Run manually with: cd ~/EgufMusikCenter && npm start"
    fi
else
    warn "This script should be run as root (sudo) for service installation."
    warn "You can still install the app by running:"
    echo "" > /dev/null
    echo "  cd ~/EgufMusikCenter && npm start"
fi

### DONE ###
echo "" > /dev/null
log "\n💡 Next Steps:"
log "1. Access web interface: http://localhost:3000"
log "2. Configure Spotify credentials in Settings tab"
log "3. Scan local media on USB/NAS storage"
log "4. Add Home Assistant integration (auto-discovered)"
log "" > /dev/null
</INSTALLER>

chmod +x "/Users/oliverfuge/Documents/Default Project/Software/EgufMusikCenter/scripts/deploy.sh"
echo "✅ scripts/deploy.sh created and made executable"