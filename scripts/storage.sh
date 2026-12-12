#!/usr/bin/env bash
# ============================================================================
#  LibreBeatbox Storage-Helper — Netzwerk-Ordner für Musik mounten/trennen
#  Aufruf (NOPASSWD-sudoers): sudo /usr/local/bin/librebeatbox-storage <aktion> …
#
#  Aktionen:
#    mount-smb  <//SERVER/SHARE>   <EINHÄNGEPUNKT> [CRED-DATEI]
#    mount-nfs  <SERVER:/PFAD>     <EINHÄNGEPUNKT>
#    umount     <EINHÄNGEPUNKT>
#    fstab      <QUELLE> <EINHÄNGEPUNKT> <smb|nfs> [CRED-DATEI]
#    fstab-remove <EINHÄNGEPUNKT>
# ============================================================================
set -euo pipefail
ACTION="${1:-}"

# fstab-Zeile für EINHÄNGEPUNKT ersetzen (idempotent, reboot-befestigt)
apply_fstab() {
  local MP="$1" LINE="$2"
  touch /etc/fstab
  grep -vF "$MP" /etc/fstab > /etc/fstab.lb 2>/dev/null || true
  printf '%s\n' "$LINE" >> /etc/fstab.lb
  mv /etc/fstab.lb /etc/fstab
}
remove_fstab() {
  touch /etc/fstab
  grep -vF "$1" /etc/fstab > /etc/fstab.lb 2>/dev/null || true
  mv /etc/fstab.lb /etc/fstab
}

case "$ACTION" in
  mount-smb)
    SRC="$2"; DST="$3"; CRED="${4:-}"
    mkdir -p "$DST"
    if [[ -s "$CRED" ]]; then
      mount -t cifs "$SRC" "$DST" -o "credentials=${CRED},noserverino,iocharset=utf8,file_mode=0644,dir_mode=0755,nofail"
    else
      mount -t cifs "$SRC" "$DST" -o "guest,noserverino,iocharset=utf8,file_mode=0644,dir_mode=0755,nofail"
    fi
    ;;
  mount-nfs)
    SRC="$2"; DST="$3"
    mkdir -p "$DST"
    mount -t nfs "$SRC" "$DST" -o "ro,soft,timeo=30,retrans=2,nofail"
    ;;
  umount)
    # Komplett trennen: systemd-Einheiten stoppen (fstab-generiert + evtl. automount),
    # alle Schichten aushaengen UND die fstab-Zeile entfernen (Trennen = ganz raus;
    # wieder fest einhaengen macht anschliessend „Verbinden“).
    MP="$2"
    ESCAPED="$(systemd-escape -p --suffix=mount "$MP" 2>/dev/null || true)"
    [ -n "$ESCAPED" ] && systemctl stop "$ESCAPED" 2>/dev/null || true
    [ -n "$ESCAPED" ] && systemctl stop "${ESCAPED%.mount}.automount" 2>/dev/null || true
    for i in 1 2 3 4; do umount "$MP" 2>/dev/null || umount -l "$MP" 2>/dev/null || true; done
    touch /etc/fstab
    grep -vF "$MP" /etc/fstab > /etc/fstab.lb 2>/dev/null || true
    mv /etc/fstab.lb /etc/fstab
    systemctl daemon-reload 2>/dev/null || true
    echo "getrennt + fstab-Zeile entfernt: $MP"
    ;;
  fstab)
    SRC="$2"; DST="$3"; TYPE="$4"; CRED="${5:-}"
    if [[ "$TYPE" == "smb" ]]; then
      if [[ -s "$CRED" ]]; then
        LINE="${SRC} ${DST} cifs credentials=${CRED},noserverino,iocharset=utf8,file_mode=0644,dir_mode=0755,uid=1000,gid=1000,nofail 0 0"
      else
        LINE="${SRC} ${DST} cifs guest,noserverino,iocharset=utf8,file_mode=0644,dir_mode=0755,uid=1000,gid=1000,nofail 0 0"
      fi
    else
      LINE="${SRC} ${DST} nfs ro,soft,timeo=30,retrans=2,nofail 0 0"
    fi
    apply_fstab "$DST" "$LINE"
    ;;
  fstab-remove)
    remove_fstab "$2"
    ;;
  *)
    echo "USAGE: librebeatbox-storage mount-smb|mount-nfs|umount|fstab|fstab-remove …"
    exit 1
    ;;
esac
