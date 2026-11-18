# MUSTREAD — Media Hunter tarayıcı eklentisi

> **PROJE BİTTİ (tek açık nokta: 5. sohbetin testi çalıştırılamadı, aşağıya bakın).** Temel eklenti (2. sohbet) + YouTube imza çözme (3. sohbet) tamamlandı, `v0/media-hunter-ui` branch'ine push edildi (PR #1). YouTube bozulursa aşağıdaki "YouTube bakım" bölümüne bakın.

## 5. sohbet: YouTube HLS satırı VDH'deki gibi (KOD BİTTİ, TEST ÇALIŞTIRILMADI — branch `v0/youtube-fmt-hls`)

Kullanıcı: "VDH Edge'de YouTube'da HLS satırını nasıl getiriyor" → inceleme, sonra "Yap".

**VDH 10.7.1.2 incelemesi** (`/tmp/ext/src/injected/youtube.js`, sadece inceleme, kod kopyalanmadı):
- İstemci listesi uzaktan gelir: `https://files.downloadhelper.net/5/ruleset-stable-<tarayıcı>.json` (`microsoft`/`google` var, `mozilla` = Firefox; `edge`/`chrome` 404). `behaviours.gyt_scanner.media_scan_configuration` Edge için: `VISIONOS`, `ANDROID_VR`, `IOS` (hepsi `no_cookies_no_vdata`), sonra `MWEB`, `WEB` (`cookies`). `player_id` boş.
- Sayfaya (MAIN world) enjekte, `window.fetch` ile her istemci için ayrı `Innertube.create({retrieve_player:true, enable_session_cache:false})` + `getInfo(id,{client})`. `streaming_data.hls_manifest_url` varsa master m3u8'i indirip ayrıştırır; ayrıştırma başarılıysa `m3u8_playlist` medyası (`media_hash_<videoId+"hls">`). IOS'un FMT listesi kullanılmaz, HLS'i kullanılır. Daha çok varyantlı HLS seçilir.

**Bizde yapılan değişiklikler:**
- `extension/lib/ytresolve.js`: `HLS_CLIENTS = ['VISIONOS','ANDROID_VR','IOS','WEB']`. Uygulama istemcileri anonim oturumla (po_token/visitor_data YOK), sadece `WEB`/`MWEB` (`HLS_IDENTITY_CLIENTS`) sayfanın po_token + visitor_data'sı ile. Oturumlar istemci türüne göre tembel oluşturulup paylaşılıyor, `retrieve_player: true`, `user_agent: SAFARI_UA`, `enable_session_cache:false`. Yeni `checkHlsManifest(fetch,url)`: m3u8'i indirir, `#EXTM3U` + en az bir `#EXT-X-STREAM-INF`/`#EXTINF` ister; geçersizse sıradaki istemciye geçer. Dönüş `{url, client, variants}`.
- `extension/background/detector.js onYoutube`: sayfanın ya da çözücünün `hlsManifestUrl`'i `yt-hls:<id>` satırı üretmezse (403/boş), `lookupHlsInOffscreen` sonucu (zaten başlamışsa onu bekler, yoksa başlatır) ile ikinci deneme yapılır.
- `tests/youtube-resolve.mjs` 1b: sahte senaryo — VISIONOS 403 veren manifest, ANDROID_VR HLS yok, IOS geçerli 2 varyantlı master. Beklenen: `client==='IOS'`, `variants===2`, çağrı sırası `['VISIONOS','ANDROID_VR','IOS']`, uygulama istemcileri `PAGE_VISITOR` visitorData'sını göndermemeli.

**YARIM KALAN:** kredi koruması Bash'i engellediği için test çalıştırılamadı. Sıradaki adım: `node tests/youtube-resolve.mjs` (gerekirse `mkdir -p /tmp/ytjs && cd /tmp/ytjs && npm init -y && npm i youtubei.js@18.3.0`), sonra tam test sırası (aşağıda "Tam sıra"). Olası kırılma: `getBasicInfo(id,{client:'VISIONOS'})` vendor YouTube.js 18.3.0'da adı farklıysa hata `detail`'de görünür; mock'ta `context.client.clientName` farklı gelirse test sırası beklentisini güncelleyin. Gerçek YouTube'da kullanıcı tarayıcısında HLS satırı çıkmazsa offscreen konsolunda `[media-hunter][yt] hls manifest via <client>` ve SW konsolunda `YouTube HLS lookup failed <detail>` bakın. ZIP (`/vercel/share/artifacts/media-hunter.zip`) bu değişiklikle yeniden üretilmedi.

## 4. sohbet: YouTube'da FMT + HLS (+ DASH) satırları (BİTTİ, branch `v0/youtube-fmt-hls`)

Kullanıcı VDH gibi YouTube videosunda tüm etiketlerin her zaman çıkmasını istedi.
- Panel etiketi `kind:'youtube'` → **FMT** (eskiden "YouTube"). Akıllı sıralamada FMT, HLS/DASH'in üstünde (`panel.js sortMedia`, rank 1.5).
- `lib/ytresolve.js findHlsManifest`: ayrı Innertube (`user_agent: SAFARI_UA`, `enable_session_cache:false` — yoksa Safari UA önbellekten normal çözücüye sızar, `retrieve_player:false`), sırayla `WEB` (gövdede Safari userAgent = yt-dlp `web_safari`) ve `IOS`; `streaming_data.hls_manifest_url` döner. Offscreen mesajı `ytHls` (`offscreen/youtube.js findHls`), detector'da 30 sn zaman aşımı, FMT çözümüyle paralel başlar.
- `detector.js onYoutube`: canlı yayında (`isLive` + manifest) sadece HLS/DASH; normalde FMT satırı + HLS (sayfanın `hlsManifestUrl`'i > çözücü sonucu > Safari araması) + varsa `dashManifestUrl` (hook artık yolluyor). Manifest satırları sabit anahtarlı (`yt-hls:<id>`, `yt-dash:<id>`), `videoId/title/thumbnail` taşır (`detectHls/detectDash` `extra` parametresi). FMT çözülemezse ve manifest satırı eklendiyse FMT hata satırı kaldırılır.
- İndirme adı: `source==='youtube'` olan HLS/DASH da video başlığını kullanır.
- Testler: `youtube-resolve.mjs` 1b (sahte player yanıtı, sadece WEB+Safari UA'ya HLS) geçti; `youtube-e2e.mjs` player yanıtına `hlsManifestUrl` eklendi, panelde `['FMT','HLS']` doğrulandı; tüm regresyonlar geçti. Gerçek YouTube'da Safari HLS araması bu sandbox'ta denenemedi (bot kontrolü); kullanıcı tarayıcısında HLS satırı çıkmazsa SW konsolunda `YouTube HLS lookup failed` ayrıntısına bakın, `HLS_CLIENTS`'e `/pot/<token>` ya da başka istemci eklemeyi deneyin.

## 3. sohbette yapılanlar: YouTube imza çözme (BİTTİ)

**Mimari:**
- `content/hook.js` (MAIN world, youtube.com): player response'tan formatları `signatureCipher`, `isDrc`, `otf` (FORMAT_STREAM_TYPE_OTF), `drm` ile birlikte alır; ayrıca `playerUrl` (`ytcfg PLAYER_JS_URL` ya da `script[src*=/s/player/]`), `visitorData` ve sayfanın `/youtubei/v1/player` istek gövdesindeki `serviceIntegrityDimensions.poToken`'ı (videoId'ye bağlı) yollar. Gövde, orijinal fetch Request'i tüketmeden ÖNCE okunuyor.
- `background/detector.js` `onYoutube`: `settings.youtubeDecipher` açıksa önce `resolving: true` yer tutucu medya ekler, `sendToOffscreen({type:'ytResolve', request})` (60 sn zaman aşımı), sonuçla `variants/audioTracks` kurar; `resolving:false, unsupported:false`. Başarısızsa `unsupported:true, unsupportedReason: 'youtube_blocked' | 'youtube_decipher'`. Aynı istek imzası (`ytRequests` haritası) tekrar çözülmez; çözüm sırasında sayfa değiştiyse sonuç atılır. DRC ses, OTF ve DRM formatları atlanır.
- `offscreen/youtube.js`: `vendor/youtubei.min.js`'i tembel `import()` ile yükler, `Platform.shim.eval = (data) => sandboxEval(data.output)`; `UniversalCache(true)` (IndexedDB, player id'ye göre önbellek). `sandboxEval` gizli iframe `sandbox/eval.html` ile `postMessage` (`__mhEval`, id, 15 sn zaman aşımı).
- `sandbox/eval.html/js`: manifest `sandbox.pages`, CSP `sandbox allow-scripts; script-src 'self' 'unsafe-eval'; object-src 'none'; connect-src 'none'`. `new Function(code)()` çalıştırır, sonucu JSON olarak döndürür. Eklenti API'si yok.
- `lib/ytresolve.js` (`resolveYoutube(lib, req, opts)`, Node'da da aynı kod): 1) sayfanın formatlarını `Player.create(cache, fetch, poToken, playerId)` + `player.decipher(url, signatureCipher, cipher, nsigCache)` ile çözer, ilk video URL'sini `Range: bytes=0-1` ile yoklar (2xx → kaynak `page`). 2) Olmazsa `Innertube.create({retrieve_player, generate_session_locally, po_token, visitor_data, player_id})` ile sırayla `WEB, MWEB, TV, WEB_EMBEDDED` istemcileri (`getBasicInfo`), her biri çözülüp yoklanır. Hepsi başarısızsa `youtube_blocked` (LOGIN_REQUIRED/UNPLAYABLE/bot/403/429) ya da `youtube_decipher`, `detail` alanında nedenler.
- Offscreen belgesi artık `IFRAME_SCRIPTING` nedeniyle de açılıyor (`downloads.js ensureOffscreen`).
- `downloads.js startDownload`: `resolving` ise `resolving` hatası, `unsupported` ise `unsupportedReason`.
- UI: panelde "Çözülüyor" rozeti + "Akış bağlantıları hazırlanıyor…"; hata metinleri `err_youtube_blocked`, `err_youtube_decipher`, `err_resolving`. Ayar: `youtubeDecipher: true` (Options → Detection → "YouTube imzalarını çöz"). Locale 184 anahtar.
- İndirme sınırı yok (VDH'deki 2 saatte bir sınırı bizde yok).

**Vendor:** `tools/build-youtubei.mjs` → `extension/vendor/youtubei.min.js` (YouTube.js 18.3.0, esbuild ile minify, ~667 KB, sadece `Innertube, Platform, Player, UniversalCache, Log` dışa aktarılır) + `vendor/youtubei.LICENSE` (MIT). Kurulum: `mkdir -p /tmp/ytjs && cd /tmp/ytjs && npm init -y && npm i youtubei.js@18.3.0 esbuild mux.js@6.3.0 puppeteer-core && ln -sfn /tmp/ytjs /tmp/muxtest`.

**Testler (hepsi geçti):**
- `node tests/youtube-resolve.mjs`: canlı player script (ör. `b559f50c`) indirilip sahte `signatureCipher` + `n` çözülüyor (sig ve n dönüştü, n önbelleği tutarlı). Gerçek video (`aqz-KE-bpKQ`) kısmı bu sandbox'ta **SKIP**: YouTube datacenter IP'sine tüm istemcilerde "Sign in to confirm you’re not a bot" veriyor (MUSTREAD'deki eski "HTTP 200 doğrulandı" notu sadece sayfa/statik dosyalar içindi). Kullanıcının tarayıcısında sayfanın kendi player response'u kullanıldığı için bu sorun yok.
- `node tests/youtube-e2e.mjs`: gerçek eklenti; `https://www.youtube.com/watch?v=mhTest00001` istek yakalamayla sunuluyor, sadece `signatureCipher`'lı formatlar yerel sunucuya işaret ediyor (imzasız/n çözülmemiş istekte 403). Sonuç: ~2 sn'de çözüldü, 360p (A+V) + ses indirildi, tüm range istekleri çözülmüş `sig`/`n` ile; `playback-check` iki dosyayı da sonuna kadar oynattı.
- Regresyon: `engine.test.mjs`, `playback-check.mjs`, `extension-e2e.mjs` geçti.
- Tam sıra: `rm -rf /tmp/mh-test-out ~/Downloads && node tests/engine.test.mjs && node tests/playback-check.mjs /tmp/mh-test-out && node tests/extension-e2e.mjs && node tests/playback-check.mjs ~/Downloads && rm -rf ~/Downloads && node tests/youtube-resolve.mjs && node tests/youtube-e2e.mjs && node tests/playback-check.mjs ~/Downloads`.

## YouTube bakım (bozulursa)

1. Çoğu kırılma YouTube player script değişikliğidir → `/tmp/ytjs`'de `npm i youtubei.js@latest`, `node tools/build-youtubei.mjs`, `node tests/youtube-resolve.mjs` (sig/n dönüşmeli). YouTube.js API'si değiştiyse `lib/ytresolve.js` (Player.create imzası, decipher parametreleri, `data.output` evaluator sözleşmesi) güncellenir.
2. 403 / bot kontrolü: önce sayfanın PO token'ı (`hook.js readPoToken`) hâlâ geliyor mu bakın; `FALLBACK_CLIENTS` sırasını değiştirin (`ANDROID_VR`, `IOS`, `TV_SIMPLY` YouTube.js'te mevcut).
3. Hata ayrıntısı SW konsolunda: `[media-hunter] YouTube resolve failed: <kod> <detail>`; offscreen konsolunda `[media-hunter][yt]`.
4. Bilinen sınırlar: çözülmüş URL'ler ~6 saat geçerli (eski işi "Yeniden dene" 403 verebilir → sayfayı yenileyip yeniden indirin); SABR-only yanıtlar (URL'siz) Innertube yedeğine düşer; WebM video+ses ayrı dosya kalır.

## (Arşiv) 3. sohbet öncesi plan: YouTube imza çözme

Kullanıcı: "bizim eklentimize de ekle, ileride sorun olursa güncellersin, sadece ben kullanacağım". Yani kişisel kullanım; mağaza uyumu gerekmez.

**Araştırma (orijinal VDH 10.7.1.2, `/tmp/ext/src`, sadece inceleme, kod kopyalanmadı):** VDH Edge sürümü `injected/youtube.js` içinde açık kaynak **YouTube.js** (npm `youtubei.js`, LuanRT, MIT) paketini gömüyor. Oynatıcı `base.js`'i indirip sig/n çözme fonksiyonlarını çıkarıyor, `po_token` ve SABR desteği var. VDH Premium olmadan YouTube indirmesini 2 saatte bire sınırlıyor; bizde sınır OLMAYACAK. npm'deki son sürüm: `youtubei.js@18.3.0` (11/2026).

**Uygulama planı:**
1. `youtubei.js@18.3.0`'ı `/tmp/ytjs`'e kurun, tarayıcı ESM build'ini (`bundle/browser.js` veya paketteki web build'i; `package.json` `exports` alanına bakın) `extension/vendor/youtubei.js` olarak kopyalayın + `vendor/youtubei.LICENSE` (MIT). Gerekirse `esbuild` ile tek dosya ESM'e paketleyin (build adımını `tools/` altına script olarak ekleyin).
2. **Evaluator sorunu:** YouTube.js çözme için kendi JS evaluator'ınızı istiyor (hata: "To decipher URLs, you must provide your own JavaScript evaluator. See https://ytjs.dev/guide"). MV3 eklenti sayfalarında `eval`/`new Function` CSP ile yasak. Çözüm: manifest'e `"sandbox": {"pages": ["sandbox/eval.html"]}` ve `content_security_policy.sandbox: "sandbox allow-scripts; script-src 'self' 'unsafe-eval'"`. Offscreen belgesi `sandbox/eval.html`'i iframe olarak açar, `postMessage({id, code})` ile kodu çalıştırıp sonucu döndürür. YouTube.js'te `Platform.shim.eval = (data, env) => sandboxEval(...)` (sürüme göre API adı değişebilir, ytjs.dev guide'daki "evaluator" bölümünü okuyun).
3. **Nerede çalışacak:** Innertube'u offscreen belgesinde oluşturun (`Innertube.create({ fetch, retrieve_player: true, generate_session_locally: true })`). Eklentinin `<all_urls>` izni olduğu için youtube.com'a CORS'suz fetch yapılabilir. `offscreen/offscreen.js`'e yeni mesaj: `ytResolve {videoId}` → `{title, duration, thumbnail, formats:[{itag, url, mimeType, width, height, bitrate, contentLength, audioTrack}]}` (deciphered URL'lerle).
4. **Detector bağlantısı:** `background/detector.js` `onYoutube` içinde şu an `f.url` olmayan formatlar atılıyor ve hiç URL yoksa `unsupported: true` işaretleniyor (satır ~356-385). Yeni akış: `signatureCipher`/`cipher` olan ya da hiç URL olmayan durumda `sendToOffscreen({type:'ytResolve', videoId})` çağırın, dönen formatlarla aynı `variants`/`audioTracks` yapısını kurun (`unsupported` kalksın). `ensureRefererRule` deciphered URL'ler için de çağrılmalı.
5. **PO token / bot kontrolü:** Önce `WEB` istemcisi; 403 gelirse sırayla `MWEB`, `TV`, `WEB_EMBEDDED` istemcilerini deneyin (`yt.getBasicInfo(id, { client })`). Hâlâ 403 ise kullanıcıya "YouTube engelledi, sonra deneyin" (`err_youtube_blocked`, `tools/build-locales.mjs`'e en+tr ekleyin).
6. **Throttle:** n-sig çözülmezse indirme çok yavaş olur. Chunked indirmede (`offscreen/engine.js` `chunked`, 8MB range) `&range=` parametresi zaten var; deciphered URL'de `n` parametresinin dönüştürüldüğünü doğrulayın.
7. **Ayar:** `lib/settings.js`'e `youtubeDecipher: true`, options sayfasına "Detection" altında bir kutu ekleyin.
8. **Test:** `tests/youtube-resolve.mjs`: Node'da YouTube.js ile `aqz-KE-bpKQ` (Big Buck Bunny) çözüp bir formattan 1MB range indirin (sandbox'tan youtube.com'a erişim var, HTTP 200 doğrulandı). Sonra `tests/extension-e2e.mjs`'e isteğe bağlı YouTube vakası (`YT=1` ortam değişkeniyle) ekleyin: sayfayı açın, medya `kind:'youtube'` ve `unsupported` olmamalı, 360p indirip `playback-check` ile doğrulayın.
9. ZIP'i yeniden üretin (`/vercel/share/artifacts/media-hunter.zip`, 2. sohbetteki python zipfile komutu), `v0/media-hunter-ui` branch'ine commit + push (PR #1 güncellenir), MUSTREAD'i "PROJE BİTTİ" yapın.

## Eski durum (2. sohbet sonunda)

Temel eklenti tamamlandı. Aşağıdaki "Yarım kalan işler" listesinin 1-6. adımlarının hepsi bitti; ayrıntı "2. sohbette yapılanlar" bölümünde. 2. sohbette ayrıca kullanıcıya orijinalle karşılaştırma verildi. Eksik olarak belirtilenler: siteye özel destek (Vimeo, Facebook, Bilibili, VK, Kick, Twitcasting, iq.com, Canva; sadece YouTube var), YouTube şifreli imza (yukarıdaki yeni iş), MKV/MP3, WebM video+ses birleştirme. Kullanıcı şimdilik sadece YouTube imza çözmeyi istedi.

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
- YouTube: 3. sohbetten beri `signatureCipher` ve `n` YouTube.js ile çözülüyor (yukarıya bakın); `unsupported` sadece çözüm/bot kontrolü başarısız olursa.
- DRM (Widevine/PlayReady/FairPlay, SAMPLE-AES) bilinçli olarak desteklenmiyor, sadece uyarı.
- Ortam değişkeni kullanılmadı/eklenmedi. Projede mevcut: `NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL` (bu işle ilgisiz).
- Repodaki mevcut `server/` (credit-guard) ve `public/` dosyalarına dokunulmadı; eklenti tamamen `extension/`, `tools/`, `tests/` altında.
