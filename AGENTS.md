# Kullanım kılavuzu (sıfır hafızayla başlayan ajan için)

Bu dosya, bu repoda yeni bir sohbete hiçbir hafıza olmadan başlayan ajanın (v0) bilmesi gerekenleri anlatır. Ayrıntılı geçmiş, bulgular ve kararlar `comparison/CALISMA_RAPORU.md` dosyasında. Kullanıcıyla Türkçe konuş.

## 0. Kesin kurallar (özet)

Ayrıntı ilgili bölümde; buradaki her madde bağlayıcıdır. Bir kural değişirse hem bu listeyi hem ilgili bölümü aynı committe güncelle.

- Dal açma; doğrudan `main`'e commit et ve it, push'tan önce `git pull --rebase origin main` (bölüm 8).
- Dinleme modunda işi Claude Code araçlarıyla yap; v0 araçları yalnızca istisnalar için (bölüm 6).
- `wait`'i kısa ve ön planda çalıştır (`wait 100`), uzun `sleep` ile yoklama yapma (bölüm 6, Bekleme döngüsü).
- `CREDIT_STOP` (exit 4) görünce yeni işe başlama: `MUSTREAD.md` + `--finalize`. Kredi tutarı hiçbir yere yazılmaz (bölüm 6, Kredi koruması).
- Bypass, auto mod, güncelleyici, gizli anahtar ve varsayılan model/effort (`claude-fable-5-2`, `high`) ayarlarını bozma (bölüm 4).
- `comparison/CALISMA_RAPORU.md`'yi yalnızca teknik yenileme ya da sorun olduğunda oku ve düzenle (bölüm 2, 8).
- Testte ana `:3000` örneğini durdurma ve arayüzünü agent-browser ile açma; ikinci örneğe her zaman `BRIDGE_DIR` ver (bölüm 7).
- Anahtarları asla repoya yazma; commit öncesi `sk-ant-` / `vck_` ara (bölüm 7).
- `history/`'yi proje klonunda elle değiştirme (bölüm 8).

## 1. Proje ne?

Tarayıcıda çalışan bir **Claude Code terminali** (xterm.js + node-pty) ve onun arkasında **Anthropic uyumlu bir router**. Claude Code'un modeli v0'dır:

- Claude Code (`node_modules/@anthropic-ai/claude-code`; doğrulanmış sürüm `scripts/verify-baseline.json` → `claudeCodeVersion`) `ANTHROPIC_BASE_URL` olarak bu sunucuya bağlanır.
- Her gerçek model isteği posta kutusuna düşer: `.bridge/pending/<id>.json`. v0 bunları `server/bridge-cli.mjs` ile okur ve cevaplar.
- Arka plan/yardımcı istekleri (başlık, kota kontrolü, alt-ajan etiketi, prompt önerisi, hafıza fork'ları…) router `backgroundKind()` ile tanır ve **otomatik** cevaplar. Bunlar posta kutusuna düşmez.
- Oturum her zaman `--dangerously-skip-permissions` ile açılır (bkz. bölüm 4).

Önizleme servisi: `preview` (`pnpm run dev` → `node server/index.mjs`, port 3000). Oturum, tarayıcıdaki terminal bağlandığında başlar.

## 2. Yeni sohbette ilk adımlar

0. **`MUSTREAD.md` varsa önce onu oku.** Önceki v0 sohbeti kredi eşiğinde durdurulmuştur; orada o sohbette yapılanlar ve (iş yarım kaldıysa) yapılacaklar yazar. Kaldığı yerden devam et; listelenen işler bitince `MUSTREAD.md`'yi sil.
1. Bu dosyayı oku. `comparison/CALISMA_RAPORU.md`'yi açılışta **okuma**; ona yalnızca teknik bir yenileme (ör. Claude Code sürüm güncellemesi) ya da bir sorun olduğunda bak ve yalnızca o durumlarda düzenle.
2. `git status` ve `git log --oneline | head` ile durumu gör.
3. `Workspace inspect` ile `preview` servisine bak. Çalışmıyorsa `start_service preview`, sonra `show_preview preview`. Servis hiç yoksa (başka v0 hesabı/ekibi, kayıtlı blueprint yok): `CI=true pnpm install --no-frozen-lockfile`, sonra `pnpm run dev`'i (cwd proje kökü, port 3000, TCP health) `preview` adıyla `show_preview` blueprint'iyle başlat ve kaydet. Yeni hesapta kredi koruması için o hesabın v0 API anahtarı önizlemedeki **Kredi** panelinden girilmeli; anahtar yoksa koruma kapalıdır, kullanıcıya söyle.
4. Claude Code güncellendiyse, sandbox sıfırlandıysa ya da emin değilsen: `node scripts/verify-setup.mjs` (bölüm 5).

## 3. Dosya haritası

| Yol | Görevi |
|---|---|
| `server/index.mjs` | HTTP + WebSocket sunucusu: uç noktalar, yükleme, açılış davranışı (bkz. 3.1). |
| `server/claude-session.mjs` | Claude Code'u PTY'de başlatır. Bayraklar (`claudeArgs`), ortam (`claudeEnv`), `~/.claude-router` ayarları (`prepareClaudeConfig`), `/fork` daemon temizliği. |
| `server/router.mjs` | İstek sınıflandırma (`backgroundKind`), otomatik yanıtlar ve sezgiler (başlık, ad, etiket), token/cache tahmini, SSE akışı ve v0 yazarken bağlantıyı açık tutma (bkz. 3.2). |
| `server/anthropic-responder.mjs` | Anthropic biçiminde SSE/JSON yanıt (ID'ler, usage, ping, stop_details). |
| `server/bridge.mjs` | Dosya tabanlı posta kutusu (`BRIDGE_DIR`, varsayılan `.bridge/`). Yanıt biçimi doğrulama (`normalizeReply`). |
| `server/bridge-cli.mjs` | v0'ın dinleme aracı: `listen / wait / list / show / reply / stop`. |
| `server/credit-guard.mjs` | Kredi koruması: v0 sohbeti eşiği geçince konuşmayı güvenli noktada durdurur, dinlemeyi kendisi keser; `--finalize` (sohbet geçmişi + `MUSTREAD.md` → `main`) (bkz. bölüm 6). |
| `MUSTREAD.md` | Sadece kredi durdurmasında var: durdurulan v0 sohbetinin çalışma günlüğü (yapılanlar, yarım kaldıysa yapılacaklar). Kredi tutarı yazılmaz. |
| `server/v0-key.mjs` | Kredi korumasının v0 API anahtarı: önizlemeden kaydedilen `.bridge/v0-api-key` önce, yoksa `V0_API_KEY`. Deneme (`testKey`), maskeli bilgi (`keyInfo`). |
| `server/history-sync.mjs` | Sohbet geçmişini ve terminal eklerini `main`'deki `history/`'ye iter; **sadece kredi durdurmasında** (bkz. 3.3). |
| `vercel.json` | `ignoreCommand`: sadece `history/` veya `MUSTREAD.md` değişen commit'ler Vercel build'i tetiklemez. |
| `server/exchange-log.mjs` | UI'daki "Router trafiği" paneli için istek geçmişi. |
| `public/` | Arayüz: terminal, "Router trafiği" paneli, "v0 dinliyor" göstergesi, **Kredi** paneli, görsel/dosya ekleme (bkz. 3.4). |
| `app/`, `components/`, `lib/`, `next.config.mjs` | v0 şablonundan kalan Next.js iskeleti; uygulamanın parçası değil. `pnpm build` (Vercel yayını) sadece bunu derler. Terminal + router yalnızca workspace'te `pnpm run dev` ile çalışır (node-pty ve uzun ömürlü süreç gerekir). |
| `scripts/verify-setup.mjs` | Kurulum doğrulayıcı (bölüm 5). Referansı: `scripts/verify-baseline.json`. |
| `comparison/` | Stok Claude Code ile karşılaştırma araçları ve kayıtları (`recorder-proxy`, `drive`, `compare`, `peek`, `attribute`, `summarize`, `recordings/`). |
| `comparison/CALISMA_RAPORU.md` | Çalışma günlüğü. Yalnızca teknik yenileme veya sorun olduğunda okunur ve düzenlenir; bunun dışında asla. |

### 3.1 `server/index.mjs`

- Uç noktalar: `/v1/messages`, `/v1/messages/count_tokens`, `/v1/models` (router); `/api/hello`, `/api/credit`, `/api/v0-key`, `/api/upload`, `/api/exchanges/<id>/raw`; WebSocket `/ws/terminal`, `/ws/events`.
- `/api/upload?name=`: ham gövde, en fazla 30 MB. Dosyayı `~/.claude-router/uploads/`'a kaydedip yolunu döndürür.
- `ROUTER_TOKEN` her açılışta rastgele. `.env.development.local`'ı kendisi yükler; `BRIDGE_DIR` verilmemişse kredi korumasını başlatır.

### 3.2 `server/router.mjs`: v0 yazarken akış

- Posta kutusu isteğinde SSE başlıkları ve `message_start` hemen gider; v0 cevap verene kadar 10 sn'de bir `ping` atılır (`holdOpen`). Bu olmazsa Claude Code birkaç dakika sonra isteği yeni id ile yeniden gönderir.
- Thinking açık isteklerde ping yerine stok API gibi bir thinking bloğu açılır ve 2 sn'de bir boş `thinking_delta` (`estimated_tokens`) gider (`holdOpenThinking`). Claude Code'un "thinking / still thinking / thinking more … / thought for Ns" spinner etiketleri buna bağlı.

### 3.3 `server/history-sync.mjs`

- Claude Code transcript'lerini (`~/.claude-router/projects/**/*.jsonl`) gizli değerleri maskeleyerek `main`'deki `history/claude-code/`'a, terminale eklenen dosyaları (`~/.claude-router/uploads/`) `history/uploads/`'a iter. Metin dosyaları maskelenir, ikili dosyalar olduğu gibi gider; yalnızca `cutoff` sonrası değişenler.
- **Sadece kredi durdurmasında** çalışır (`credit-guard.mjs --finalize`; `GITHUB_HISTORY_TOKEN` varsa koruma durdurma anında kendisi de dener). Sürekli senkron ve hook yok; argümansız çağrı hiçbir şey yapmaz.
- Kendi seyrek klonunda çalışır (`~/.claude-router/history-sync/repo`), günlük: `.../sync.log`. Deneme: `HISTORY_DRY_RUN=1 node server/history-sync.mjs --now`.

### 3.4 `public/`: görsel ve dosya ekleme

- Terminalde Ctrl+V (panoda görsel/dosya varsa, metin yoksa) ve sürükle-bırak dosyayı `/api/upload`'a yükler, kaydedilen yolu terminale yapıştırır (her dosya ayrı paste).
- Claude Code `.png/.jpg/.gif/.webp` yolunu `[Image #N]` eki yapar (yerel terminaldeki sürükle-bırak gibi); diğer dosyalar düz yol olarak kalır. Başka görsel türleri (bmp, heic…) tarayıcıda PNG'ye çevrilir.
- Tarayıcı panosu PTY'ye ulaşmadığı için Claude Code'un kendi `xclip` Ctrl+V'si kullanılmaz: `attachCustomKeyEventHandler` Ctrl+V'yi xterm'den alıp tarayıcıya bırakır. Yoksa `^V` PTY'ye gider, Claude Code "No image found in clipboard" der ve tarayıcı paste olayı hiç oluşmaz.

## 4. Bilinçli ayarlar (bozma)

Hepsi `server/claude-session.mjs` içinde ve `scripts/verify-setup.mjs` tarafından denetleniyor.

- **Bypass her zaman açık.** `claudeArgs()` `--dangerously-skip-permissions` bayrağını `CLAUDE_ARGS` ne olursa olsun bir kez ekler. Ayrıca `settings.json`: `permissions.defaultMode = "bypassPermissions"`, `skipDangerousModePermissionPrompt = true` (uyarı diyaloğu çıkmaz), `disableBypassPermissionsMode` silinir. `.claude.json`: `bypassPermissionsModeAccepted = true` (eski anahtar; Claude Code bunu kendisi taşıyor). Root olarak çalışırsa `IS_SANDBOX=1` verilir, yoksa Claude Code bypass'ı reddeder.
- **Auto mod kapalı** (`permissions.disableAutoMode = "disable"`): auto modun güvenlik monitörü çağrıları posta kutusuna düşerdi.
- **Sadece güncelleyici kapalı:** `DISABLE_AUTOUPDATER=1` (ortam + `settings.env`), `.claude.json autoUpdates=false`. `DISABLE_TELEMETRY` ve `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` **verilmez**: başlık isteği, `/api/hello` ön kontrolü ve feature-flag araçları (DesignSync) kaybolurdu.
- **Uzun akış bekleme:** `CLAUDE_STREAM_IDLE_TIMEOUT_MS=3600000` (kullanıcı vermediyse). Claude Code ping'leri yalnızca ~5 dk sayar, sonra bu süre kadar bekler; düşürülürse uzun v0 yanıtları kesilip yeniden denenir.
- **Gizli anahtarlar** (`ANTHROPIC_API_KEY`, `AI_GATEWAY_API_KEY`, `VERCEL_OIDC_TOKEN`) Claude Code ortamından silinir. Kimlik doğrulama `ANTHROPIC_AUTH_TOKEN = ROUTER_TOKEN` ile yapılır.
- **Sohbet geçmişi GitHub'a sürekli gitmez.** `withoutHistoryHooks` eski kurulumların `Stop`/`SessionEnd` → `history-sync.mjs` hook'larını siler (kullanıcının diğer hook'ları korunur). Geçmiş yalnızca kredi durdurmasında `--finalize` ile itilir.
- Onboarding, tema ve klasör güveni önceden kabul edilir (`hasCompletedOnboarding`, `projects[workdir].hasTrustDialogAccepted`).
- **Varsayılan model ve effort v0 sohbetiyle aynı:** `claudeArgs()` `CLAUDE_ARGS`'ta yoksa `--model claude-fable-5-2 --effort high` ekler (`DEFAULT_MODEL`, `DEFAULT_EFFORT`; v0'da Claude Fable 5.2, Thinking High). Kullanıcı v0'da model ya da thinking seviyesini değiştirirse bu iki sabiti de güncelle.
- Ek bayraklar `CLAUDE_ARGS` ile verilir (ör. `--model claude-opus-5-5 --effort high`; verilen `--model` / `--effort` varsayılanın yerine geçer). `CLAUDE_ROUTER_URL` araya kayıt proxy'si koymak içindir. `CLAUDE_WORKDIR` çalışma klasörü (varsayılan `~/claude-workspace`), `BRIDGE_DIR` posta kutusu.
- Sunucu açılırken ve SIGINT/SIGTERM alınca `claude daemon stop --any` ile `/fork` daemon'u kapatılır (eski token'la 401 alan süreçler kalmasın).

## 5. Güncelleme sonrası doğrulama

```bash
node scripts/verify-setup.mjs              # tüm kontroller + canlı oturum testi (~30-60 sn)
node scripts/verify-setup.mjs --quick      # canlı testi atla
node scripts/verify-setup.mjs --out r.md   # raporu Markdown olarak da yaz
node scripts/verify-setup.mjs --update-baseline   # bilinçli değişiklikten sonra referansı yenile
```

Kontroller: (1) kurulum, sürüm, CLI bayrakları, `daemon stop --any`; (2) binary'de ayar anahtarları ve router'ın tanıdığı istem metinleri (`BINARY_MARKERS`); (3) `claudeArgs` / `prepareClaudeConfig` / `claudeEnv` geçici HOME'da; (4) gerçek `~/.claude-router` ve çalışan oturumun komut satırı; (5) `comparison/recordings` altındaki tüm kayıtlı isteklerin router sınıfı referansla aynı mı; (6) canlı test: ayrı port/HOME/posta kutusuyla bir sunucu açar, diyalogsuz açılışı ve "bypass permissions on" göstergesini, Bash aracının **izin sorulmadan** çalıştığını, yanıtın terminale geldiğini, `/exit` kodunu ve oturum sonrası ayarları kontrol eder. Ana servise dokunmaz.

Çıkış kodu 1 ise HATA vardır. Rapor her sorunun nerede olduğunu ve neyi etkilediğini yazar. Tipik düzeltmeler:

- **Binary işareti kayboldu:** Claude Code istem metnini değiştirmiş. Yeni metni binary'de bul (`grep -a -o -E '.{200}<parça>.{200}' node_modules/@anthropic-ai/claude-code/bin/claude.exe`), `server/router.mjs` içindeki ilgili regex'i ve `scripts/verify-setup.mjs` içindeki `BINARY_MARKERS` kaydını güncelle.
- **Açılışta diyalog çıktı / izin soruldu:** ayar anahtarı değişmiş. Binary'de yeni anahtarı ara, `prepareClaudeSettings` / `prepareClaudeConfig`'i güncelle.
- **Router sınıfı değişti:** router kodundaki değişiklik bir kaydı başka sınıfa taşıdı. Bilinçliyse `--update-baseline`, değilse geri al.
- Hepsi OK ve sürüm değiştiyse: `--update-baseline`, sonra gerekirse `comparison/` senaryolarını yeniden koş (CALISMA_RAPORU.md bölüm 10).

Claude Code'u güncellemek: `pnpm add @anthropic-ai/claude-code@<sürüm>` → `node scripts/verify-setup.mjs` → servisi yeniden başlat.

## 6. Dinleme modu: Claude Code'a model olarak cevap vermek

**Kural (kullanıcı): dinleme modunda iş Claude Code araçlarıyla yapılır.** Dosya okuma, arama, düzenleme, test, git, kurulum gibi her adımı `reply` ile `tool_use` olarak gönder (Bash, Read, Edit, Write, Agent…). Kullanıcı her komutu ve çıktısını terminalde görmeli; v0'ın kendi araçlarıyla yapılıp sonra sadece final metin gönderilen iş kabul edilmez. v0 araçları yalnızca şunlar için: `bridge-cli` (listen/wait/show/reply), `.bridge/media/` görsellerini Read ile görmek, router/sunucu bozulup Claude Code çalışamıyorsa `preview` servisini yeniden başlatmak ve `git push`/GitHub işlemleri (Claude Code kabuğunda GitHub kimlik bilgisi yok; commit Claude Code'da yapılır, push v0'dan). Bunlardan biri gerekirse önce Claude Code'da kullanıcıya ne yapılacağını ve nedenini yaz.

Kullanıcı "Claude Code'u dinlemeye başla" (ya da benzeri) derse:

```bash
node server/bridge-cli.mjs listen 20        # 20 dk dinleme; UI "v0 dinliyor" gösterir. `wait` her istek aldığında sayaç tekrar 20 dk'ya dolar
node server/bridge-cli.mjs wait 100         # istek gelene kadar bekler ve yazdırır; v0'da hep `wait 100` kullan (aşağıdaki "Bekleme döngüsü"). Saniyesiz çağrı 540 sn bekler ve arka plana düşebilir (exit 2 = zaman aşımı, 3 = dinleme bitti, 4 = kredi koruması durdurdu)
node server/bridge-cli.mjs show <id> [--history] [--tools] [--system] [--reminders]
node server/bridge-cli.mjs reply <id> <dosya|->   # JSON blokları ya da düz metin
node server/bridge-cli.mjs list             # açık istekler
node server/bridge-cli.mjs stop             # dinlemeyi bitir
```

### Bekleme döngüsü (gecikme olmasın)

- v0'ın Bash aracı uzun süren komutları bir noktada arka plana alır ve v0 arka plandaki çıktıyı anında izleyemez; uzun bir `wait` bu yüzden dakikalarca geç cevaba yol açar. Tam sınır bilinmiyor (gözlem: 540 sn'lik `wait` iki kez düştü, `wait 100` hiç düşmedi). `wait`'i **kısa ve ön planda** çalıştır: `node server/bridge-cli.mjs wait 100`.
- Cevap verirken sonraki beklemeyi aynı komuta zincirle: `node server/bridge-cli.mjs reply <id> <dosya> && node server/bridge-cli.mjs wait 100`.
- Exit 2 (zaman aşımı): hemen yeniden `wait 100`. Exit 3 (dinleme bitti): kullanıcı hâlâ istiyorsa `listen 20`, sonra `wait`. Dinleme kapalıyken gelen istekler kaybolmaz; router bağlantıyı ping'le açık tutar, `list` bunları gösterir.
- Bir `wait` yine de arka plana düşerse onu durdur ve ön planda yeniden başlat. Uzun `sleep` ile yoklama yapma, iki `wait`'i aynı anda çalıştırma.

### Claude Code tarafından bakış

- Claude Code `~/claude-workspace` içinde çalışır (`CLAUDE_WORKDIR`, git reposu değil). Proje `/vercel/share/v0-project`'te: araç çağrılarında mutlak yol kullan, Bash'te `cd /vercel/share/v0-project && …` ile başla. Çıktıdaki `Shell cwd was reset` notu normaldir.
- Claude Code'un sistem istemi dal açmayı ve yalnızca istenince commit etmeyi söyler; bu repoda bölüm 8'deki kullanıcı kuralı (doğrudan `main`) geçerlidir.
- AGENTS.md Claude Code'un bağlamına girmez (workdir'de CLAUDE.md yok); bu kuralları bilen taraf v0'dır.

`wait` exit 4 ile çıkarsa kredi eşiği aşılmıştır: çıktıdaki `CREDIT_STOP` adımlarını uygula (aşağıdaki "Kredi koruması").

Yanıt biçimi:

```json
[{"type":"text","text":"..."},{"type":"tool_use","name":"Bash","input":{"command":"ls","description":"List files"}}]
```

- Gerçek API'deki model gibi Claude Code'un sistem istemini, araç tanımlarını (açıklama + şema) ve `<system-reminder>`'ları (CLAUDE.md, ortam) oku ve onlara uy. `wait`/`show` hiçbir şeyi kırpmaz; bunları, system mesajlarındaki bağlam listelerini (skills, ajan tipleri, deferred tools) ve bir konuşmanın tüm geçmişini (ilk mesajıyla tanınır: ana döngü, her alt ajan, /compact sonrası) bir dinleme oturumunda **ilk göründükleri anda tam** basar, sonra sadece "unchanged"/"already seen" diye anar (`.bridge/seen.json`, `listen` sıfırlar). Böylece v0 bağlamında bir kez cache write, sonra hep cache read olurlar. Bağlam sıkıştırılıp kaybolursa bayraklarla tekrar bas.
- Görsel ve PDF blokları (yapıştırılan `[Image #N]`, görsel/PDF okuyan Read sonucu) `wait`/`show` çıktısında `[image image/png, N KB] saved to <yol>` olarak görünür: dosya `.bridge/media/`'ya bir kez yazılır. Görseli görmek için o yolu Read ile aç.
- `tool_use` için `id` verme; router üretir. Araç sonucu bir sonraki istekte `tool_result` olarak gelir.
- WebSearch yan sorgusu: `[{"type":"web_search","query":"...","results":[{"title":"...","url":"..."}]},{"type":"text","text":"özet"}]`.
- `wait`/`show` çıktısındaki **HINT** satırına uy (WebSearch, WebFetch, `/compact`, `/btw`, `/recap`, `/insights`, hook değerlendiricisi, zorunlu araç, json_schema).
- Deferred araçlar (WebSearch, WebFetch, Monitor, TaskStop, EnterWorktree…) önce `ToolSearch {"query":"select:A,B"}` ile yüklenmeli.
- `[SUBAGENT]` istekleri (Agent aracı, forked skill, Workflow) ana döngüyle aynı anda bekleyebilir; her birini kendi id'siyle cevapla.
- `/compact`: `<analysis>…</analysis><summary>…</summary>` metniyle cevap ver.
- Hook/`/goal` değerlendiricisi: sadece `{"ok":true|false,"reason":"..."}`. `ok:false` çalışmayı sürdürür.
- Claude Code uzun `sleep` zincirlerini kendisi engeller; bekleme için Monitor ya da `run_in_background` kullan.

### Kredi koruması (`server/credit-guard.mjs`)

`index.mjs` bunu kendiliğinden başlatır. v0 yoklama yapmaz; script her 15 sn'de (`V0_CREDIT_POLL_SECONDS`) v0 Platform API'den (`GET /v1/reports/usage`; anahtar önizlemedeki **Kredi** panelinden kaydedilen `.bridge/v0-api-key`, yoksa `V0_API_KEY`) son 24 saatte en son kredi harcayan v0 sohbetini (ya da `V0_CHAT_ID`) bulur ve o sohbetin toplamını hesaplar. Yeni her sohbet 0'dan başlar. Toplam `V0_CREDIT_STOP_AT` değerine (varsayılan `V0_CREDIT_LIMIT` 5 − 1,2 = $3,80) ulaşınca:
- Dinlemeyi bitirir ve Claude Code'un her isteğine "durduruldu, MUSTREAD.md" diye kendisi cevap verir. Claude Code çalışan aracını bitirir, bir sonraki model isteğinde bu cevabı alıp turu kapatır: güvenli nokta budur, yarım araç çağrısı kalmaz.
- `bridge-cli wait`/`listen` **exit 4 (`CREDIT_STOP`)** ile çıkar ve v0'ın adımlarını yazar. v0 durdurmayı **yalnızca dinleme sırasında** bu çıkıştan öğrenir; dinlemiyorken kredi ya da durdurma kontrolü yapmaz.

`CREDIT_STOP` görünce (v0):
1. Yeni işe başlama. Elindeki küçük adımı bitir, yarım dosya bırakma; değişikliklerini commit et.
2. `MUSTREAD.md`'yi baştan yaz: **sadece bu v0 sohbetinin** çalışma günlüğü. `## Yapılanlar` ve iş yarım kaldıysa `## Yapılacaklar` (sıradaki adım, açık sorunlar, ilgili dosyalar). Proje/istek bittiyse "Yapılacaklar" yazma. **Kredi tutarı asla yazılmaz.**
3. `node server/credit-guard.mjs --finalize` (Bash `networkProviders: ["github"]`): Claude Code sohbet geçmişini `history/claude-code/`'a, terminale eklenen dosyaları `history/uploads/`'a ve `MUSTREAD.md`'yi `main`'e iter. Geçmişi elle silmek için `history/` klasörünün tamamı silinir.
4. Kullanıcıya yeni sohbet açıp "MUSTREAD.md dosyasını oku, kaldığın yerden devam et" demesini söyle.

Harcanan kredi hiçbir commit'e, mesaja veya günlüğe yazılmaz; sadece önizleme panelinin yerel durum dosyasında (`.bridge/credit-status.json`, gitignore'da) durur. Yeni bir sohbet kredi harcadığında durdurma kendiliğinden kalkar. Durum için `node server/credit-guard.mjs --status`. Aynı sohbette devam etmek için `--reset`; o sohbet bir daha durdurulmaz. Hiç anahtar yoksa koruma kapalıdır (`--status` ve paneldeki "Anahtar yok" bunu gösterir).

Anahtar değiştirme: önizlemenin üst çubuğundaki **Kredi** düğmesi → anahtarı yapıştır → "Kaydet ve dene". Sunucu (`POST /api/v0-key`) anahtarı önce v0 API ile dener, geçerliyse `.bridge/v0-api-key`'e (gitignore'da, mod 600) yazar; koruma bunu bir saniye içinde görür ve hemen yeniden kontrol eder. Anahtar tarayıcıya asla geri gönderilmez (sadece son 4 karakter). `DELETE /api/v0-key` kayıtlı anahtarı siler ve `V0_API_KEY`'e döner. Durum: `GET /api/credit`.

## 7. Test ve karşılaştırma ortamı

Ana servisi (`:3000`) durdurma. İkinci bir örneği ayrı HOME ve posta kutusuyla aç:

```bash
HOME=/tmp/cmp/<ad>/home PORT=3001 CLAUDE_WORKDIR=/tmp/cmp/<ad>/work BRIDGE_DIR=/tmp/cmp/<ad>/bridge \
  CLAUDE_ROUTER_URL=http://127.0.0.1:4200 CLAUDE_ARGS="--model claude-opus-5-5 --effort high" node server/index.mjs
node comparison/recorder-proxy.mjs --port 4200 --upstream http://127.0.0.1:3001 --out comparison/recordings/<senaryo>/ours
node comparison/drive.mjs ws --url ws://127.0.0.1:3001/ws/terminal --workdir /tmp/cmp/<ad>/work --out ... [--prompt ... --then "a ;; b" --menus enter --scan 1]
BRIDGE_DIR=/tmp/cmp/<ad>/bridge node server/bridge-cli.mjs wait   # aynı BRIDGE_DIR ile cevapla
```

- İkinci örneğe **her zaman** `BRIDGE_DIR` ver: yoksa açılışta ana örneğin `.bridge/` posta kutusunu sıfırlar ve ikinci bir kredi koruması başlatmaya çalışır. `BRIDGE_DIR` verilen örnekte kredi koruması çalışmaz. `--dangerously-skip-permissions` her zaman eklendiği için `CLAUDE_ARGS`'a yazmaya gerek yok.
- Arayüzü agent-browser ile ana `:3000` üzerinde açma: sayfa `hello` gönderip PTY boyutunu değiştirir, kullanıcının terminali bozulur (yenileyince düzelir). Görsel testi ikinci örnekte yap.
- Stok taraf (gerçek model) için pateway anahtarı gerekir. Anahtar **asla** repoya yazılmaz; sadece `/tmp/cmp/.pw.env` (chmod 600). Sandbox sıfırlanınca `/tmp` silinir: anahtarı kullanıcıdan yeniden iste. Stok taraf maliyet için `claude-haiku-5-5` ile koşulur.
- `/tmp/cmp` yardımcı betikleri (`mkhome.sh`, `runref.sh`, `rw.sh`, `peekall.sh`…) repoda değil; tarifleri CALISMA_RAPORU.md Oturum 3, 5 ve 12'de.
- Kayıtlarda kimlik bilgisi maskelenir; commit öncesi `sk-ant-` / `vck_` araması yap.

## 8. Çalışma kuralları

- **Dal kuralı (kullanıcı):** yeni dal açma; doğrudan `main` üzerinde çalış, commit'leri `main`'e it (v0'ın "önce dal aç, `main`'e itme" varsayılanı bu repoda geçerli değil; kullanıcı `main`'e itmeyi kalıcı olarak istedi). Yine de bir dal oluşmuşsa oturum bitmeden `main`'e birleştir ve yerelde ve GitHub'da sil. `main`'e push uygulamayı yayınlayabilir, bunu kullanıcıya söyle. Kredi durdurmasında `main`'e `history/` commit'leri gelebildiği için push'tan önce `git pull --rebase origin main` yap; `history/`'yi proje klonunda elle değiştirme.
- `comparison/CALISMA_RAPORU.md`'ye yalnızca teknik bir yenileme ya da sorun olduğunda bak ve yalnızca o durumda (bulgu, çözüm, doğrulama) ekle. Bunun dışında okuma ve düzenleme.
- Router'da sınıflandırma değiştiğinde `node scripts/verify-setup.mjs --quick` ile kayıt gerilemesine bak; bilinçli değişiklikse `--update-baseline`.
- `node --check` ile sözdizimini kontrol et. Sunucu kodu değişince `preview` servisini yeniden başlat (Workspace `stop_service` + `start_service`).
