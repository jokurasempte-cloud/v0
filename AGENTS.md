# v0 Kredi Koruması

**`MUSTREAD.md` varsa her şeyden önce onu oku** (Read aracıyla). Önceki v0 sohbeti kredi sınırında
durdurulmuştur; orada yapılanlar ve yarım kalan işler yazar. Kaldığın yerden devam et.

## Ne yapar

- Önizleme (port 3000, `pnpm run dev` = `node server/index.mjs`) sadece v0 API anahtarı girme ekranıdır.
- `server/credit-guard.mjs` her 15 sn'de v0 Platform API'den (`GET /v1/reports/usage`) en son kredi
  harcayan v0 sohbetinin toplamını hesaplar. Toplam **$4.20**'ye (`V0_CREDIT_STOP_AT`) ulaşınca:
  1. `.credit-guard/stop.json` yazılır,
  2. o anda çalışan Bash araç komutları (`bash -lc`, runtime'ın çocukları) kesilir (git çalışan ağaçlar hariç),
  3. `server/bash-hook.sh` sonraki **her** Bash komutunun çıktısına `server/stop-message.txt`'yi basar;
     sadece sade `git` / `cd` komutları çalışır, gerisi çalıştırılmadan exit 1 ile kesilir.
- Kanca, her `bash -lc` açılışında yüklenen `~/.bashrc.d/v0-credit-guard.sh` ve
  `/etc/profile.d/v0-credit-guard.sh` ile bağlanır; ikisini de watcher her açılışta yeniden kurar.
- Yeni bir v0 sohbeti kredi harcayınca durdurma kendiliğinden kalkar.

## Dosyalar

| Dosya | Görev |
| --- | --- |
| `server/index.mjs` | Bağımlılıksız HTTP sunucusu: anahtar ekranı, `GET /api/status`, `POST/DELETE /api/v0-key`; watcher'ı başlatır. |
| `server/credit-guard.mjs` | Kredi izleyici. `--status` durum, `--reset` durdurmayı kaldırır ve o sohbeti bir daha durdurmaz. |
| `server/v0-key.mjs` | Anahtar: ekrandan kaydedilen `.credit-guard/v0-api-key` (mod 600) önce, yoksa `V0_API_KEY`. |
| `server/bash-hook.sh` | Bash engelleme kancası. |
| `server/stop-message.txt` | Durdurmada her komut çıktısına basılan talimat metni. |
| `public/` | Anahtar ekranı (HTML/CSS/JS). |

## Kurallar

- Sadece `main` dalı kullanılır; başka dal oluşturma.
- `.credit-guard/` gitignore'dadır; anahtar ve harcanan tutar hiçbir commit'e girmez.
