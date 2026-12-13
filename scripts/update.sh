#!/bin/bash
# LibreBeatbox-Update: hol den neuesten Stand (origin/main) und starte den Dienst neu
set -u
cd /opt/librebeatbox || exit 1
echo "── Update von $(git rev-parse --short HEAD 2>/dev/null || echo '?') …"
git fetch origin 2>&1 | tail -1 || exit 1
LOCAL=$(git rev-parse --short HEAD)
REMOTE=$(git rev-parse --short origin/main)
if [ "$LOCAL" = "$REMOTE" ]; then
  echo "Bereits aktuell ($LOCAL)"
  exit 0
fi
git reset --hard origin/main 2>&1 | tail -1 || exit 1
echo "── Neuer Stand: $(git rev-parse --short HEAD)"
systemctl restart librebeatbox
echo "UPDATE OK"
