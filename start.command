#!/bin/bash

# Hayagriva Launcher

# Robust PATH setup for macOS environment
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# Load NVM (Node Version Manager) if installed
export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
    . "$NVM_DIR/nvm.sh"
fi

# Source profiles as fallback
if [ -f "$HOME/.zprofile" ]; then
    source "$HOME/.zprofile"
fi
if [ -f "$HOME/.zshrc" ]; then
    source "$HOME/.zshrc"
fi
if [ -f "$HOME/.profile" ]; then
    source "$HOME/.profile"
fi

set -e

TWILLM_DIR="/Users/atulgrover/Desktop/TWILLM/twillm"
THEIA_DIR="/Users/atulgrover/Desktop/TWILLM/ide/applications/electron"
LOGFILE="/tmp/hayagriva-launcher.log"

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOGFILE"
}

log "Hayagriva launcher starting"

# Check if twillm proxy is already running
PORT=3210
if lsof -Pi :$PORT -sTCP:LISTEN -t >/dev/null 2>&1 ; then
    log "Hayagriva proxy already running on port $PORT"
else
    log "Starting Hayagriva proxy..."
    cd "$TWILLM_DIR"
    nohup node cli.js --watch-all >> "$LOGFILE" 2>&1 &
    TWILLM_PID=$!
    log "Hayagriva proxy started (PID: $TWILLM_PID)"
    
    # Wait for proxy to be ready
    for i in {1..30}; do
        if lsof -Pi :$PORT -sTCP:LISTEN -t >/dev/null 2>&1 ; then
            log "Hayagriva proxy ready on port $PORT"
            break
        fi
        sleep 1
    done
fi

# Start Hayagriva Electron app
log "Starting Hayagriva Electron app..."
cd "$THEIA_DIR"
unset ELECTRON_RUN_AS_NODE
yarn start

# Clean up all background servers when user quits the app
/Users/atulgrover/Desktop/TWILLM/stop.command
