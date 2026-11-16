# v0 kredi koruması: v0'ın Bash aracı her komutu `bash -lc` ile açar ve bu dosya komuttan önce
# yüklenir (~/.bashrc.d/v0-credit-guard.sh ve /etc/profile.d/v0-credit-guard.sh; ikisini
# credit-guard.mjs kurar). Durdurma bayrağı (.credit-guard/stop.json) varsa her komutun çıktısına
# stop-message.txt basılır; sadece git/cd komutları çalışır, geri kalan her şey çalıştırılmadan kesilir.
if [ -n "${BASH_VERSION:-}" ] && [ -z "${__V0_CREDIT_GUARD_RAN:-}" ]; then
  __V0_CREDIT_GUARD_RAN=1
  __v0_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." 2>/dev/null && pwd)"
  if [ -n "$__v0_root" ] && [ -f "$__v0_root/.credit-guard/stop.json" ]; then
    __v0_cmd="${BASH_EXECUTION_STRING:-}"
    __v0_allowed=1
    [ -z "${__v0_cmd//[[:space:]]/}" ] && __v0_allowed=0
    __v0_split="${__v0_cmd//&&/;}"
    __v0_split="${__v0_split//||/;}"
    __v0_split="${__v0_split//$'\n'/;}"
    IFS=';' read -r -a __v0_parts <<< "$__v0_split"
    for __v0_part in "${__v0_parts[@]}"; do
      __v0_part="${__v0_part#"${__v0_part%%[![:space:]]*}"}"
      [ -z "$__v0_part" ] && continue
      case "$__v0_part" in
        git | git[[:space:]]* | cd | cd[[:space:]]* | "node server/credit-guard.mjs --status"*) ;;
        *) __v0_allowed=0 ;;
      esac
    done

    # stderr: /etc/profile sources profile.d scripts with stdout sent to /dev/null in non-interactive shells.
    {
      if [ -f "$__v0_root/server/stop-message.txt" ]; then
        cat "$__v0_root/server/stop-message.txt"
      else
        echo "v0 KREDİ SINIRI: her şeyi güvenli noktada bırak, MUSTREAD.md yaz, git ile main dalına push et."
      fi
      if [ "$__v0_allowed" = 1 ]; then
        echo "[kredi-koruması] Bu git komutuna izin verildi, çalıştırılıyor:"
        echo
      else
        echo "[kredi-koruması] KOMUT ENGELLENDİ, ÇALIŞTIRILMADI. Sadece sade git komutları çalışır."
      fi
    } >&2
    [ "$__v0_allowed" = 1 ] || exit 1
  fi
  unset __v0_root __v0_cmd __v0_allowed __v0_split __v0_parts __v0_part
fi
