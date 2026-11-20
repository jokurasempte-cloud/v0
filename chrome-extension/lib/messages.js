// Credit-limit message the extension sends to every halted chat. The option chosen under the API
// key decides how the agent there saves the project: a downloadable .zip or a push to GitHub.

export const BACKUP_MODES = {
  zip: '.ZIP',
  github: 'GITHUB',
}

const HEADER = `v0 KREDİ SINIRI ({{LIMIT}}) DOLDU. Bu sohbet kredi koruması tarafından otomatik durduruldu.

Son 24 saatteki toplam v0 harcaması sınıra ulaştı. Yeni hiçbir işe BAŞLAMA ve kısa tut; her adım kredi harcar. Sadece şunları yap:

1. Yarım kalan işi en güvenli noktada bırak. Kırık kod, yarım dosya ya da bozuk ayar bırakma; güvenle bitiremiyorsan çalışan son hâline geri al.`

const ZIP_MESSAGE = `${HEADER}

2. Proje köküne MUSTREAD.md yaz (Write aracıyla): bu sohbette yapılan her şey ve nedenleri, alınan kararlar, kullanılan ortam değişkenlerinin ADLARI ve DEĞERLERİ, karşılaşılan hatalar ve açık sorunlar, yarım kalan işler, tam olarak nerede kalındığı ve sıradaki adım. Yarım iş yoksa en başa "PROJE BİTTİ" yaz.

3. Projeyi .zip olarak paketle. Bash ile TAM OLARAK şunu çalıştır:
   mkdir -p /vercel/share/artifacts && zip -r -q /vercel/share/artifacts/proje-yedegi.zip . -x 'node_modules/*' '*/node_modules/*' '.git/*' '.next/*' '*/.next/*' '.vercel/*'
   Sonra ShowArtifact ile o .zip dosyasını göster (title: "Proje yedeği (.zip)").

4. GitHub'a KAYDETME: git commit, git push, SyncGit, publish_project veya pull request YAPMA.

5. Kullanıcıya sadece şunu söyle: "Kredi sınırına gelindi. Her şey MUSTREAD.md'ye yazıldı ve proje .zip olarak hazır, yukarıdan indirebilirsin. GitHub'a hiçbir şey kaydedilmedi. Yeni bir v0 sohbeti açıp zip'i ekle ve 'MUSTREAD.md dosyasını oku, kaldığın yerden devam et' yaz."`

const GITHUB_MESSAGE = `${HEADER}

2. Proje köküne MUSTREAD.md yaz (Write aracıyla): bu sohbette yapılan her şey ve nedenleri, alınan kararlar, kullanılan ortam değişkenlerinin ADLARI ve DEĞERLERİ, karşılaşılan hatalar ve açık sorunlar, yarım kalan işler, tam olarak nerede kalındığı ve sıradaki adım. Yarım iş yoksa en başa "PROJE BİTTİ" yaz.

3. Projeyi GitHub'da DOĞRUDAN main dalına kaydet. Bunu açıkça istiyorum: yeni dal açma, pull request açma, her şey main'e gitsin. MUSTREAD.md dahil bütün değişiklikleri commit et ve main'e push et:
   git add -A && git commit -m "Kredi sınırı: MUSTREAD.md ve son durum"
   Şu an main dalında değilsen çalıştığın dalı main'e birleştir: git checkout main && git pull origin main && git merge --no-edit <çalıştığın dal>
   Sonra: git push origin main
   Push başarılı olunca SyncGit'i pull request açmadan çağır. .zip oluşturma.

4. Kullanıcıya sadece şunu söyle: "Kredi sınırına gelindi. Her şey MUSTREAD.md'ye yazıldı ve GitHub'da main dalına kaydedildi. Yeni bir v0 sohbeti açıp bu repoyu bağla, sonra 'MUSTREAD.md dosyasını oku, kaldığın yerden devam et' yaz."`

export function normalizeMode(mode) {
  return mode === 'github' ? 'github' : 'zip'
}

export function renderMessage(mode, limit) {
  const template = normalizeMode(mode) === 'github' ? GITHUB_MESSAGE : ZIP_MESSAGE
  return template.replaceAll('{{LIMIT}}', `$${Number(limit).toFixed(2)}`)
}
