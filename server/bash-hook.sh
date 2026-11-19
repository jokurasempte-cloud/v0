# v0 kredi koruması: v0'ın Bash aracı her komutu `bash -lc` ile açar ve bu dosya komuttan önce
# yüklenir (~/.bashrc.d/v0-credit-guard.sh ve /etc/profile.d/v0-credit-guard.sh; ikisini
# credit-guard.mjs kurar). Durdurma bayrağı (.credit-guard/stop.json) varsa her komutun çıktısına
# stop-message.txt basılır. GitHub'a kayıt olmasın diye git de engellenir; sadece cd,
# `node server/credit-guard.mjs --status` ve `node server/credit-guard.mjs --zip` çalışır.
if [ -n "${BASH_VERSION:-}" ] && [ -z "${__V0_CREDIT_GUARD_RAN:-}" ]; then
  __V0_CREDIT_GUARD_RAN=1
  __v0_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." 2>/dev/null && pwd)"
  if [ -n "$__v0_root" ] && [ -f "$__v0_root/.credit-guard/stop.json" ]; then
    __v0_cmd="${BASH_EXECUTION_STRING:-}"
    __v0_allowed=1
    [ -z "${__v0_cmd//[[:space:]]/}" ] && __v0_allowed=0
    # Command substitution and pipes could smuggle other commands into an allowed one.
    case "$__v0_cmd" in
      *'$('* | *'`'* | *'|'* | *'>'* | *'<'*) __v0_allowed=0 ;;
    esac
    __v0_split="${__v0_cmd//&&/;}"
    __v0_split="${__v0_split//$'\n'/;}"
    IFS=';' read -r -a __v0_parts <<< "$__v0_split"
    for __v0_part in "${__v0_parts[@]}"; do
      __v0_part="${__v0_part#"${__v0_part%%[![:space:]]*}"}"
      __v0_part="${__v0_part%"${__v0_part##*[![:space:]]}"}"
      [ -z "$__v0_part" ] && continue
      case "$__v0_part" in
        cd | cd[[:space:]]* | "node server/credit-guard.mjs --status" | "node server/credit-guard.mjs --zip") ;;
        *) __v0_allowed=0 ;;
      esac
    done

    # stderr: /etc/profile sources profile.d scripts with stdout sent to /dev/null in non-interactive shells.
    {
      if [ -f "$__v0_root/.credit-guard/stop-message.txt" ]; then
        cat "$__v0_root/.credit-guard/stop-message.txt"
      elif [ -f "$__v0_root/server/stop-message.txt" ]; then
        sed 's/{{LIMIT}}/ayarlanan sınır/' "$__v0_root/server/stop-message.txt"
      else
        echo "v0 KREDİ SINIRI: her şeyi güvenli noktada bırak, MUSTREAD.md yaz, 'node server/credit-guard.mjs --zip' çalıştır, zip'i ShowArtifact ile göster. GitHub'a kaydetme."
      fi
      if [ "$__v0_allowed" = 1 ]; then
        echo "[kredi-koruması] Bu komuta izin verildi, çalıştırılıyor:"
        echo
      else
        echo "[kredi-koruması] KOMUT ENGELLENDİ, ÇALIŞTIRILMADI. git dahil her şey kapalı; sadece 'node server/credit-guard.mjs --zip' ve '--status' çalışır."
      fi
    } >&2
    [ "$__v0_allowed" = 1 ] || exit 1
  fi
  unset __v0_root __v0_cmd __v0_allowed __v0_split __v0_parts __v0_part
fi
