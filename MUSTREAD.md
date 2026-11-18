# MUSTREAD — Media Hunter tarayıcı eklentisi

> **PROJE BİTTİ** (2. sohbet). Aşağıdaki "Yarım kalan işler" listesinin 1-6. adımlarının hepsi tamamlandı; ayrıntı "2. sohbette yapılanlar" bölümünde.

## 2. sohbette yapılanlar

- **Duration düzeltmesi doğrulandı:** fragment süreleri doğru (ör. hls-ts-muxed 25×10 sn = 250 sn). `tests/playback-check.mjs` artık Range destekli sunucuyla dosyanın sonuna atlayıp `ended` olayını bekliyor; 5 dosyanın hepsi sonuna kadar oynadı. `mp4.js` değiştirilmedi.
- **Locale:** `tools/build-locales.mjs` tek kaynak (178 anahtar, `[en, tr]`); `node tools/build-locales.mjs` → `extension/_locales/{en,tr}/messages.json`. Yeni metin eklerken sadece bu dosyayı düzenleyip çalıştırın. `$1` doğrudan yer tutucu olarak çalışıyor.
- **UI (`extension/ui/`):** `common.css` (tema değişkenleri, açık/koyu/sistem, `data-size`, `data-font`), `i18n.js` (t, applyI18n, applyAppearance, sendSw, el, icon, ensurePermission, openDownloadedFile), `panel.html/css/js`, `options.html/js`, `history.html/js`, `details.html/js`, `welcome.html/js`.
  - Panel `?sidebar=1` (yan panel, sekme değişince yenilenir) ve `?tabId=N` (test/hata ayıklama için sekme sabitleme) parametrelerini destekler.
  - Medya listesi sadece medya/ilgili ayarlar değişince yeniden çizilir (imza karşılaştırması), böylece açık seçim kutuları/menüler iş ilerlemesiyle kapanmaz.
  - `permissions.request` kullanıcı hareketini kaybetmemek için önce `contains` çağrılmadan direkt çağrılıyor.
- **E2E:** `tests/extension-e2e.mjs` eklentiyi `browser.installExtension` (pipe + enableExtensions) ile yükler; welcome açılışı, MP4/HLS/DASH tespiti, rozet, ToS, geçmiş sorusu, menü, 3 gerçek indirme (MP4, HLS seçili kalite, DASH sadece ses), geçmiş, ayar kaydı (koyu tema), details sayfası test edilir. Ekran görüntüleri `/tmp/v0-workspace/browser/screenshots/`. İndirilenler `~/Downloads` (CDP `Browser.setDownloadBehavior` blob indirmelerini GUID adıyla kaydettiği için KULLANILMIYOR).
- Çalıştırma sırası: `rm -rf /tmp/mh-test-out ~/Downloads && node tests/engine.test.mjs && node tests/playback-check.mjs /tmp/mh-test-out && node tests/extension-e2e.mjs && node tests/playback-check.mjs ~/Downloads`.
- ZIP: `/vercel/share/artifacts/media-hunter.zip` (sadece `extension/` içeriği).
- Git: çalışma `v0/media-hunter-ui` branch'ine push edildi, `v0/media-hunter-extension`'a PR açıldı.

## Olası sonraki iyileştirmeler (istenmedi)

- MKV çıktısı, MP3 dönüştürme, WebM video+ses birleştirme (şu an ayrı dosya).
- Gerçek sitelerde (YouTube, Vimeo vb.) manuel test; headless ortamda sadece yerel/test akışlarıyla denendi.

## İstek

Kullanıcı: `microsoftedge.microsoft.com/addons/detail/jmkaglaafmhbcpleggkmaliipiilhldn` eklentisini indir, tüm özelliklerini öğren, sonra
**tamamen bağımsız, sana ait** yerel bir eklenti yaz ve tüm özellikleri ekle.

## İncelenen eklenti

- Eklenti: **Video DownloadHelper 10.7.1.2** (MV3), downloadhelper.net.
- İndirme: `https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&x=id%3Djmkaglaafmhbcpleggkmaliipiilhldn%26installsource%3Dondemand%26uc`
  → `/tmp/ext/ext.crx`, açılmış hali `/tmp/ext/src` (sadece sandbox'ta, repoda YOK, repoya eklenmemeli; telif nedeniyle kodları kopyalanmadı).
- Özellikler (manifest + `_locales/en/messages.json` incelendi):
  - webRequest ile ağdan medya yakalama (mp4/webm/mp3/m4a/flv/mkv, HLS m3u8, DASH mpd), DOM'dan video/audio yakalama
  - HLS/DASH segment indirme + birleştirme (libav wasm ile), AES-128 şifre çözme, SAMPLE-AES/DRM uyarısı
  - Siteye özel enjeksiyonlar (YouTube, Vimeo, Facebook, Bilibili, VK, Kick, Twitcasting, iq.com, Canva vb.)
  - Popup + yan panel (sidePanel), konum seçimi
  - İndirme kuyruğu (eşzamanlı indirme sınırı), durdur/iptal/yeniden dene, dosya sil, klasörü göster, kaynak sekmeyi aç
  - "Download / Download As / Audio only / Copy URL / Always ... / Always audio only for this website", Details sayfası
  - Geçmiş sayfası (aç/kapa, X gün sonra unut, temizle), panelde tamamlananları göster
  - Smart naming (siteye göre CSS/XPath kuralıyla dosya adı), alt klasör
  - Ayarlar: tema (açık/koyu/sistem), pencere boyutu, yazı boyutu, önizleme modu (yok/resim/kısa video), sıralama (akıllı/yeni/eski),
    tercih edilen kalite (highest/1080/720/480), tercih edilen ses dili + orijinal ses, altyazı dilleri, MKV tercihi, bildirimler,
    gizli pencere bildirimleri, sağ tık menüsü, ayarları sıfırla, eklentiyi yeniden yükle
  - "No video?" → force detection (önbellek/çerez temizleyip sayfayı yenile)
  - Kısayollar: `default-action` (Alt+Down), `_execute_action` (Alt+Up); bildirimler; rozet sayısı + gri/renkli ikon
  - Premium/lisans/ToS/review kısımları → bizim eklentide YOK (bağımsız, ücretsiz, takip yok). ToS yerine "yasal kullanım" onayı planlandı.

## Yapılan iş (branch: `v0/media-hunter-extension`)

Yeni klasör `extension/` (Manifest V3, build adımı yok, saf ES modülleri). Tüm kod sıfırdan yazıldı.

| Dosya | Durum | Açıklama |
|---|---|---|
| `extension/manifest.json` | bitti | MV3; izinler, side_panel (`ui/panel.html?sidebar=1`), options_ui (`ui/options.html`), komutlar (Alt+Shift+M panel, Alt+Shift+D varsayılan eylem), içerik betikleri (hook MAIN world + detect ISOLATED, document_start, all_frames), `default_locale: en` |
| `extension/lib/util.js` | bitti | dosya adı temizleme, byte/süre biçimleme, ISO8601 süre, kalite etiketi, concatBytes, throttle |
| `extension/lib/hls.js` | bitti + test | master/media playlist ayrıştırıcı, EXT-X-MEDIA (ses/altyazı), KEY (AES-128, DRM tespiti), MAP (fMP4), BYTERANGE, live tespiti, IV yardımcıları |
| `extension/lib/xml.js` | bitti | DOMParser olmayan service worker için minimal XML ayrıştırıcı |
| `extension/lib/dash.js` | bitti + test | MPD: SegmentTemplate ($Number%0Nd$, $Time$, SegmentTimeline, r=-1), SegmentList, SegmentBase/BaseURL, ContentProtection→DRM, dinamik (live) MPD |
| `extension/lib/mp4.js` | bitti + test (son düzenleme test EDİLMEDİ) | fMP4 birleştirici: ayrı video+ses fMP4'leri tek MP4'te birleştirir, track ID yeniden numaralar, mfhd sıra no, tfhd base_data_offset düzeltme, sadece ses (`keep:['soun']`) çıkarma. **Son değişiklik:** trun'dan süre hesaplayıp mvhd/tkhd/mdhd süreleri + `mehd` yazılıyor (Chrome önceden yanlış süre gösteriyordu, ör. 160 sn video için 10 sn). Bu son değişiklik çalıştırılamadı. |
| `extension/lib/settings.js` | bitti | tüm ayarlar + varsayılanlar (`DEFAULT_SETTINGS`), varsayılan smart-naming kuralları |
| `extension/lib/naming.js` | bitti | şablon `{title} {pagetitle} {domain} {quality} {date} {time} {filename} {ext}`, başlık temizleme, sayfada CSS/XPath/regex kuralı çalıştırma |
| `extension/lib/history.js` | bitti | geçmiş ekle/sil/temizle/gün bazlı budama (storage.local `history`) |
| `extension/background/store.js` | bitti | sekme başına medya listesi, storage.session'da kalıcı (SW uyuyunca kaybolmaz) |
| `extension/background/net.js` | bitti | declarativeNetRequest oturum kuralı ile eklentinin isteklerine sayfanın Referer/Origin'i ekleniyor; fetchText |
| `extension/background/detector.js` | bitti | webRequest sınıflandırma, HLS/DASH manifest çözümleme, DOM medya, blob: playlist, YouTube player response |
| `extension/background/downloads.js` | bitti | iş kuyruğu (storage.session `jobs`), kalite/ses/altyazı seçimi, plan üretimi, chrome.downloads, offscreen yönetimi, bildirimler, geçmiş, durdur/iptal/yeniden dene/dosya sil |
| `extension/background/sw.js` | bitti | dinleyiciler, rozet + gri/renkli ikon, sağ tık menüsü, kısayol, popup/yan panel geçişi, force detect, mesaj yönlendirme |
| `extension/offscreen/engine.js` | bitti + test | HLS (TS→MP4 mux.js ile, fMP4, ayrı ses, AES-128, canlı kayıt + Durdur), DASH (canlı dahil), YouTube için parçalı (8MB range) indirme, altyazı (HLS WebVTT birleştirme, vtt/ttml/srt) |
| `extension/offscreen/offscreen.html/.js` | bitti | engine'i çalıştırır, Blob URL üretip SW'ye yollar, panoya kopyalama |
| `extension/content/hook.js` | bitti | MAIN world: `URL.createObjectURL` kancası (blob m3u8/mpd), YouTube `/youtubei/v1/player` + `movie_player.getPlayerResponse()` |
| `extension/content/detect.js` | bitti | `<video>/<audio>/<source>/<track>` + medya linkleri tarama, og:image/başlık, hook mesajlarını SW'ye aktarma |
| `extension/vendor/mux.min.js` + `mux.LICENSE` | eklendi | mux.js 6.3.0 (Apache-2.0), TS→fMP4 dönüştürme |
| `extension/icons/*.png` | üretildi | `node tools/make-icons.mjs` ile (renkli teal #0f766e + gri), 16/32/48/128 |
| `tools/make-icons.mjs` | bitti | bağımlılıksız PNG ikon üretici |
| `tests/engine.test.mjs` | bitti | birim testleri + gerçek test akışlarıyla engine testi |
| `tests/playback-check.mjs` | bitti | üretilen dosyaları headless Chrome'da `<video>` ile oynatıp doğrular |

Mesaj protokolü: UI→SW `{target:'sw', type:...}` (yanıt `{ok,result|error}`); içerik→SW `target:'sw-from-content'`; offscreen→SW `target:'sw-from-offscreen'`
(`jobProgress`, `jobBlob {files:[{blobUrl,ext,size,suffix}], partial}`, `jobError`); SW→offscreen `target:'offscreen'` (`startJob`, `stopJob`, `cancelJob`, `activeJobs`, `revoke`, `copy`).
UI mesaj türleri (`sw.js` `handleUiMessage`): `getTabState {tabId}`, `download {tabId, mediaId, variantId?, audioTrackId?, action: download|downloadAs|audio, title?}`,
`stopJob`, `cancelJob`, `retryJob`, `removeJob`, `deleteFile`, `clearCompleted`, `copyText`, `forceDetect {tabId, clearCache}`, `removeMedia`, `resetSettings`, `setupMenus`, `applyPanelPosition`, `reload`.
UI canlı güncelleme için `chrome.storage.onChanged` ile `session` alanındaki `tab:<id>` ve `jobs` anahtarlarını dinlemeli; dosya indirme ilerlemesi için `chrome.downloads.search({id: job.mainDownloadId})` ile yoklama yapılmalı.

## Test sonuçları (son çalışan durum, duration düzeltmesinden ÖNCE)

`node tests/engine.test.mjs` → birim testleri ok; 5 gerçek akış başarılı:
- hls-ts-muxed (mux.dev BBB TS) → mp4 (video+ses), hls-ts-audio → m4a (sadece ses), hls-fmp4-separate-audio (Apple bipbop fMP4 + ayrı ses) → mp4,
  hls-aes128 (longtailvideo oceans_aes) → mp4, dash-template (akamai bbb_30fps) → mp4.
`node tests/playback-check.mjs /tmp/mh-test-out` → 5 dosyanın hepsi Chrome'da oynadı (metadata, play, seek OK).
Testler `/tmp/muxtest/node_modules` içindeki mux.js ve puppeteer-core'u kullanıyor (`npm i mux.js@6.3.0 puppeteer-core` ile `/tmp/muxtest`'e kuruldu; sandbox yenilenirse tekrar kurun). Chrome: `/usr/bin/google-chrome` (153).

## YARIM KALAN İŞLER (sıradaki adımlar, sırayla)

1. **Duration düzeltmesini doğrula:** `rm -rf /tmp/mh-test-out && node tests/engine.test.mjs && node tests/playback-check.mjs /tmp/mh-test-out`.
   Süre artık gerçek uzunluğa yakın olmalı. Bozulursa `extension/lib/mp4.js` içindeki `setDuration`/`mehd` eklemesini geri al.
2. **Locale dosyaları (eklenti bunlar olmadan YÜKLENMEZ):** `extension/_locales/en/messages.json` ve `extension/_locales/tr/messages.json`.
   Kodda kullanılan anahtarlar: `appName` ("Media Hunter" / "Medya Avcısı"), `appDesc`, `cmd_open_panel`, `cmd_default_action`,
   `menu_download_this`, `menu_download_link`, `menu_download_best`, `menu_download_audio`, `menu_copy_media_url`, `menu_open_sidebar`,
   `menu_history`, `menu_settings`, `notif_done_title`, `notif_partial_title`, `notif_failed_title`, `no_media_found` + UI anahtarları.
3. **UI sayfaları (`extension/ui/`), hepsi yazılmadı:** ortak `ui/common.css` (tema değişkenleri, açık/koyu/sistem, boyut small 360/medium 440/big 560, yazı boyutu) + `ui/i18n.js` (`data-i18n` uygulayıcı).
   - `panel.html/.js` (popup + yan panel, `?sidebar=1`): aktif sekmenin medyası (önizleme, başlık, kalite seçici, boyut/süre/LIVE/DRM rozetleri),
     ana buton (varsayılan eylem) + menü (Download As, Audio, Copy URL, Details, Always…, Always audio for this site),
     aktif indirmeler (ilerleme, hız, canlı kayıtta süre, Durdur/İptal), tamamlananlar (aç, klasörü göster `chrome.downloads.show`, kaynak sekme, yeniden dene, dosya sil, temizle),
     "Video yok mu?" (force detection + optional `browsingData` izni ile önbellek temizleme), ilk açılışta yasal kullanım onayı (`tosAccepted`),
     geçmiş açık/kapalı sorusu (`historyEnabled === null`), popup↔yan panel geçiş butonu (`chrome.sidePanel.open`).
   - `options.html/.js`: `lib/settings.js` içindeki tüm ayarlar + smart naming kural editörü + ayar dışa/içe aktarma + sıfırla + yeniden yükle.
   - `history.html/.js`: arama, temizle, tek tek sil, aç/klasörü göster.
   - `details.html/.js`: medya JSON detayları, panoya kopyala.
   - `welcome.html` (kurulumda açılıyor, `sw.js` onInstalled).
4. Eklentiyi Chrome'da yükleyip uçtan uca test: branded Chrome'da `--load-extension` kapalı; puppeteer-core `browser.installExtension(path)`
   (pipe + `enableExtensions: true`) ile dene. Test sayfasında HLS/DASH/mp4 tespiti, rozet, panel, indirme.
5. Kullanıcıya ZIP olarak sun (`/vercel/share/artifacts/media-hunter.zip`, `ShowArtifact`) ve yükleme talimatı ver:
   `edge://extensions` / `chrome://extensions` → Geliştirici modu → "Paketlenmemiş öğe yükle" → `extension/` klasörü.
6. İş bitince commit + `v0/media-hunter-extension` branch'ine push, PR aç.

## Kararlar / notlar

- Kod VDH'den kopyalanmadı; sadece özellik listesi çıkarıldı. Premium/lisans/companion app/telemetri yok.
- MKV çıktısı yok (libav yerine mux.js + kendi fMP4 birleştirici); MP3 dönüşümü yok, sadece ses M4A (AAC) olarak kaydediliyor. WebM DASH/YouTube için video ve ses ayrı dosya.
- YouTube: sadece player response'ta doğrudan `url` olan formatlar indirilebilir; `signatureCipher`/PO token gerektirenler "desteklenmiyor" olarak işaretleniyor (`unsupported: true`).
- DRM (Widevine/PlayReady/FairPlay, SAMPLE-AES) bilinçli olarak desteklenmiyor, sadece uyarı.
- Ortam değişkeni kullanılmadı/eklenmedi. Projede mevcut: `NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL` (bu işle ilgisiz).
- Repodaki mevcut `server/` (credit-guard) ve `public/` dosyalarına dokunulmadı; eklenti tamamen `extension/`, `tools/`, `tests/` altında.
