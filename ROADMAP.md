# 🚀 Voxa - Geliştirme Durumu, Yapılanlar ve Gelecek Yol Haritası (Roadmap)

Bu belge; Voxa projesinde bugüne kadar tamamlanan tüm mimari yenilikleri, teknik çözümleri ve projeye devam edildiğinde sırasıyla hayata geçirilecek yeni özellikleri, teknik uygulama adımlarını ve kontrol listesini (checklist) içerir.

---

## ✅ Tamamlanan Özellikler ve Hata Çözümleri (Son Güncelleme)

### 1. 🔊 Ekran ve Pencere Yayınlarında Ses İletimi Düzeltildi
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - **Tarayıcı Tarafı:** `getDisplayMedia` parametrelerine `systemAudio: "include"` ve `suppressLocalAudioPlayback: false` eklendi.
  - **Ayrı HTMLAudioElement:** `RoomAudioRenderer`'a bağımlı kalmadan, `ScreenShareAudio` track'ini doğrudan gizli bir `<audio ref={screenShareAudioElRef} playsInline autoPlay />` elementine `track.attach()` ile bağlayan özel bir dinleme mekanizması kuruldu.
  - **Abonelik Garantisi:** Uzak ekran ses track'i odaya düştüğü anda `setSubscribed(true)` tetiklenerek sesin beklemeden çalması sağlandı.
  - **Yankı Koruması:** Yayın açan kişinin kendi ekran sesini kendi hoparlöründen tekrar duymaması için `isLocal` filtrelemesi uygulandı.

### 2. 💻 Masaüstü (Electron) Belirli Pencere/Uygulama Paylaşımında Ses Aktarımı
- [x] **Durum:** Tamamlandı
- **Sorun:** Masaüstü uygulamasında kullanıcı tam ekran yerine belirli bir pencereyi (Spotify, oyun, VLC, YouTube penceresi vb.) paylaştığında ses karşıya gitmiyordu (`audio: undefined` oluyordu) ve seçilen pencere yerine varsayılan ilk monitör paylaşılıyordu.
- **Yapılanlar:**
  - `electron/preload.js` içine `selectDesktopSource(sourceId)` IPC köprüsü eklendi.
  - `electron/main.js` içine `pendingDesktopSourceId` hafızası eklendi. Kullanıcı arayüzde hangi pencereye tıklarsa Electron `desktopCapturer` tam olarak o pencereyi yakalar.
  - `setDisplayMediaRequestHandler` içerisinde ekran veya pencere fark etmeksizin `audio: "loopback"` her zaman aktif kılındı. Windows'un WASAPI loopback ses sistemi sayesinde paylaşılan uygulamanın/pencerenin sesi karşıya eksiksiz iletiliyor.

### 3. 📺 Çoklu Yayın Desteği & "Yayını İzle / Yayından Ayrıl" Seçenekleri
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - Odada birden fazla kişi aynı anda ekran paylaşabilir hale getirildi (`screenShareTracks`).
  - Sahnede yayıncıların isimleriyle şık bir sekme çubuğu eklendi; kullanıcılar tek tıkla yayınlar arasında geçiş yapabilir.
  - **Yayından Ayrıl Butonu:** Sahnede ve katılımcı kartında yer alan butonla kullanıcı sesli odadan kopmadan video akışını durdurarak sadece ses moduna geçebilir (bilgisayar donanımını yormaz, kota tasarrufu sağlar).
  - **Yayını İzle Butonu:** Yayını izlemeyen kullanıcılara sahnede yüzen *"1 Aktif Yayın Var — Yayını İzle"* hap bildirimi ve katılımcı listesinde *"İzle"* butonu eklendi.

### 4. ⚡ AV1 Video Codec Entegrasyonu (Kota Tasarrufu)
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - Hem `<LiveKitRoom>`'un `publishDefaults` ayarlarına hem de `toggleScreenShare` ekran paylaşım seçeneklerine `videoCodec: "av1"` ve `backupCodec: true` (VP8 geri dönüş desteği) tanımlandı.
  - AV1, VP8 ve H.264'e göre %30-%50 daha az bant genişliği tüketir. LiveKit Cloud aylık kota tüketimini ciddi oranda geciktirir.

### 5. 👤 Kullanıcı Avatar Sistemi (Kalıcı LocalStorage + Gerçek Zamanlı Senkronizasyon)
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - `src/lib/avatars.ts` yardımcı modülü oluşturuldu: 6 modern SVG hazır avatar + HTML5 Canvas ile seçilen fotoğrafları 128x128 WebP/JPEG formatında sıkıştıran fonksiyon (`compressAndCropAvatar`).
  - Avatar kullanıcının cihazında `localStorage` (`voxa_user_avatar`) içinde saklanır; sayfa yenilense de uygulama kapatılsa da kullanıcı hatırlanır.
  - **Yetki Çözümü:** `livekit-pool.ts` içinde `AccessToken` grants alanına `canUpdateOwnMetadata: true` yetkisi eklendi (bu yetki olmadan LiveKit Cloud istemci metadata güncellemelerini reddediyordu).
  - **0 Gecikmeli Senkronizasyon:** Avatar seçildiği an ("Kaydet" butonuna basmaya gerek kalmadan) hem LiveKit metadata'sına yazılır hem de DataChannel (`VOXA_AVATAR`) ile anında tüm katılımcılara fırlatılır. Yeni katılanlar için `VOXA_AVATAR_REQ` otomatik talep döngüsü kuruldu.
  - Katılımcı kartlarında, sol alttaki kullanıcı profil çubuğunda ve sohbet mesaj balonlarında dinamik avatar gösterimi sağlandı.

### 6. 🔍 Sohbette Görsellere Tıklayınca Büyütme (Lightbox Modal)
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - Sohbette paylaşılan veya panodan yapıştırılan (Ctrl+V) resimlerin küçük önizlemesine tıklandığında tam ekran, kararık arka planlı (`backdrop-blur-md`) bir Lightbox modalı açılması sağlandı.
  - Modal üzerinde orijinal görseli indirme butonu, kapatma (`X`) butonu ve `Esc` tuşu ile kapatma desteği entegre edildi.

### 7. 🛑 P2P Dosya İndirmesini İptal Etme
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - `src/lib/p2p-file-transfer.ts` içine `cancelTransfer(fileId, peerIdentity)` metodu eklendi.
  - Karşı tarafa `P2P_CANCEL` sinyali gönderilerek gönderim durdurulur ve WebRTC PeerConnection ile tampon bellekler serbest bırakılır.
  - Sohbette devam eden indirme kartının yanına kırmızı renkli bir İptal (`X`) butonu eklendi.

### 8. 🩹 Yerel (Aynı Bilgisayarda) P2P Dosya İndirme Hata Çözümü
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - Aynı bilgisayarda iki sekme ile test edildiğinde WebRTC host ICE adaylarının 5-10 ms içinde gelmesi nedeniyle `pc.remoteDescription` hazır olmadan çağrılan `addIceCandidate` çağrılarının düşmesi engellendi (`pendingCandidates` tampon kuyruğu).
  - Aynı tarayıcı oturumunda yapılan testler için anında yerel bellekten (`localFilesStore`) doğrudan indirme (Blob fallback) eklendi.

### 9. 💾 Masaüstü (Electron) ve Web Windows Gezgini ile Dosya & Görsel Kaydetme (Farklı Kaydet)
- [x] **Durum:** Tamamlandı
- **Yapılanlar:**
  - **%100 Takılı Kalma (EOF) Hatası Düzeltildi:** `p2p-file-transfer.ts` içerisinde gönderici döngüsünün dosya sonuna ulaştığında `onbufferedamountlow` eşiğini atlaması nedeniyle `EOF` mesajının karşıya hiç iletilmemesi ve alıcı tarafın %100'de takılı kalarak dosya kaydetme diyaloğunu tetikleyememesi kökten çözüldü.
  - **Sıralı Async Gönderim & Backpressure:** Asenkron `FileReader` yerine `slice.arrayBuffer()` ile paketlerin sıralı gitmesi ve DataChannel tamponu (`bufferedAmount`) boşalana kadar beklenip sonrasında güvenle `EOF` fırlatılması sağlandı.
  - **Çift Koruma (Otomatik Finalize):** Alıcı tarafta `receivedBytes >= fileMeta.size` olduğunda EOF sinyali düşse bile 400ms içinde aktarım otomatik tamamlanıp Windows Farklı Kaydet diyaloğu açılır.
  - **Windows Gezgini Native Kaydetme (Electron):** `electron/main.js` içine `save-file` IPC işleyicisi entegre edilerek `dialog.showSaveDialog` ile yerel "Farklı Kaydet" penceresi açılır, dosya uzantı filtreleri eklenir ve dosya diske yazıldıktan sonra `shell.showItemInFolder` ile Windows Gezgini'nde otomatik gösterilir.
  - **Web Chromium File System Access API:** Standart tarayıcılarda (Chrome, Edge vb.) `window.showSaveFilePicker` ile kullanıcının dosyanın kaydedileceği klasörü ve ismi bizzat seçebilmesi sağlandı.
  - **Lightbox Orijinal Görsel İndirme:** Lightbox büyütme penceresindeki indirme butonu, 320px önizleme yerine tam boyutlu orijinal görseli indirecek şekilde güncellendi.

### 10. 🎵 YouTube Jam (Birlikte Müzik Dinleme & Video İzleme) — Tam Entegrasyon & Dayanıklılık
- [x] **Durum:** Tamamlandı
- **Neden YouTube?:** Spotify'ın Premium hesap zorunluluğu, 30 saniye önizleme kısıtı ve masaüstü/web DRM uyumsuzlukları yerine YouTube Data API v3 ve YouTube IFrame Player entegre edildi.
- **Yapılanlar:**
  - **Sınırsız & Ücretsiz:** Kullanıcıların Spotify Premium hesabı açmasına veya oturum bağlamasına gerek kalmadan milyonlarca şarkı baştan sona tam süreyle dinlenebilir.
  - **Sadeleştirilmiş Minimalist Başlık:** Modal başlığındaki gereksiz etiket ve uzun açıklamalar temizlenerek şık ve sade bir "YouTube Jam" başlığına geçildi.
  - **Arama Menüsünden Bağımsız Yüzen Video (Picture-in-Picture):** Arama çekmecesi kapatılsa dahi sağ alt köşede (`bottom-24 right-6`) izlenebilen, fare üzerine geldiğinde video başlığı ve kapatma (`X`) butonu sunan yüzen video önizleme penceresi eklendi. Hem mini oynatıcıya hem de modala tek tıkla videoyu açıp kapatan butonlar yerleştirildi.
  - **Konuşurken Ses Kısma (Audio Ducking) Ayarı:** Ses kısılmasından rahatsız olan kullanıcılar için mikrofon simgesiyle tek tıkla açılıp kapanabilen ve tercihi `localStorage` (`voxa_audio_ducking`) üzerinde hatırlanan ducking kontrolü eklendi. Varsayılan olarak kapalı tutuldu.
  - **Kuyruk State Kapanımı (Stale Closure) Çözümü:** Şarkı bittiğinde YouTube IFrame API'nin eski state closure'ı nedeniyle kuyruğu boşaltması sorunu `useRef` ve fonksiyonel state yönetimi ile çözüldü; şarkı bitince sıradaki parçalar otomatik ve odadaki herkesle senkronize şekilde çalmaya devam eder.
  - **Ortak Kuyruk Temizleme (`VOXA_YT_QUEUE_CLEAR`):** Odadaki katılımcıların kuyruğu toplu temizleyebilmesi ve anında senkronize olması sağlandı.
  - **React DOM Çökmesi (Failed to execute 'insertBefore') Çözümü:** YouTube IFrame SDK'sının DOM düğümünü değiştirmesi sonucu React'ın video penceresi açılırken çökmesi engellendi; oynatıcı izole bir yuvaya alındı ve kontrol çubuğu DOM'da sabit tutuldu.
  - **Küçük Resim (Thumbnail) 404 Koruması:** `hqdefault.jpg` bulunamama durumlarına karşı `mqdefault.jpg` standardına geçildi ve tüm `<img>` etiketlerine `onError` emniyeti eklendi.
  - **Netlify Secrets Scanning Güvenlik Çözümü:** Kod içi sabit anahtarlar temizlenerek doğrudan `process.env.YOUTUBE_API_KEY` ortam değişkeni üzerinden güvenli okuma sağlandı.


---

## 🔮 Gelecek Geliştirme Yol Haritası ve Yapılacaklar (Sprint 2 & 3)

Projeye bir sonraki aşamada devam edildiğinde sırasıyla uygulanacak özellikler:

---

### 1. 🖼️ Yüzen Yayın Penceresi (Picture-in-Picture / Floating Window)
- [ ] **Durum:** Bekliyor
- **Hedef:** Kullanıcı başka bir uygulamada veya oyundayken arkadaşının ekran yayınını ekranın sağ alt köşesinde her zaman üstte (Always on Top) küçük bir pencerede izleyebilmesi.
- **Uygulama Adımları:**
  - **Web:** Modern tarayıcılar için `documentPictureInPicture.requestWindow({ width: 420, height: 240 })` API'si.
  - **Electron:** `electron/main.js` içinde `createPiPWindow(videoTrack)` fonksiyonu; `BrowserWindow({ width: 420, height: 240, alwaysOnTop: true, frame: false })`.
  - **UI Butonu:** Sahne araç çubuğuna bir "Resim İçinde Resim (PiP)" butonu eklenecek.

---

### 2. 🎙️ Bas-Konuş (Push-to-Talk) Modu ve Kısayol Tuşu
- [ ] **Durum:** Bekliyor
- **Hedef:** Kullanıcıların açık mikrofon yerine belirledikleri bir tuşa (Örn: `Space`, `V` veya fare yan tuşu) basılı tuttukları sürece mikrofonlarının açık kalması.
- **Uygulama Adımları:**
  - **Web:** `window.addEventListener('keydown', ...)` ve `keyup` ile bas-konuş tuşu takibi.
  - **Electron (Masaüstü):** Oyun oynarken pencere odakta olmasa bile bas-konuşun çalışabilmesi için `electron/main.js` içine `globalShortcut.register(...)` veya `uIOhook` kütüphanesi entegrasyonu.
  - **Ayarlar Menüsü:** Ayarlar penceresine "Giriş Modu: Açık Mikrofon / Bas-Konuş" seçeneği ve tuş atama alanı.

---

### 3. 📊 Anlık Ağ ve Yayın İstatistikleri (Diagnostics HUD)
- [ ] **Durum:** Bekliyor
- **Hedef:** Kullanıcıların görüşme kalitesini görebilmesi için ping (ms), FPS, paket kaybı (% packet loss) ve anlık bitrate değerlerini gösteren yarı saydam bir HUD rozeti.
- **Uygulama Adımları:**
  - LiveKit `room.engine.client.on('connectionQualityChanged', ...)` ve WebRTC `peerConnection.getStats()` verilerini 2 saniyede bir okuma.
  - Sahnenin sağ üst köşesine tıklanabilir küçük bir ağ çubuğu ikonu ekleme; tıklandığında açılan mini istatistik paneli.

---

### 4. 👑 Oda Yöneticisi & Moderasyon Yetkileri (Host / Admin Controls)
- [ ] **Durum:** Bekliyor
- **Hedef:** Odayı ilk açan veya yönetici olan kullanıcının odadaki diğer kişileri toplu susturabilmesi (Server Mute) veya odadan çıkarabilmesi (Kick).
- **Uygulama Adımları:**
  - `src/app/api/room/admin/route.ts` oluşturulacak.
  - `livekit-server-sdk` içindeki `RoomServiceClient.mutePublishedTrack()` ve `RoomServiceClient.removeParticipant()` metotları kullanılacak.
  - Katılımcı kartına yöneticiye özel üç nokta menüsü ("Sustur", "Odadan At") eklenecek.

---

### 5. 🎨 Özel Tema Seçenekleri (Theme Switcher)
- [ ] **Durum:** Bekliyor
- **Hedef:** Kullanıcıların arayüzü Discord Dark (`#1e1f22`), Midnight AMOLED (`#000000`), Cyberpunk Purple (`#0f051d`) veya Emerald Dark temaları arasında kişiselleştirebilmesi.
- **Uygulama Adımları:**
  - CSS değişkenleri tabanlı tema sistemi (`--bg-primary`, `--bg-secondary`, `--accent`).
  - Ayarlar menüsüne tema önizleme kartları ekleme ve `localStorage.setItem('voxa_theme', ...)` ile kaydetme.

---

### 6. 🔒 Uçtan Uca Şifreleme (E2EE)
- [ ] **Durum:** Bekliyor
- **Hedef:** Hassas görüşmeler için LiveKit Cloud sunucusu dahil hiç kimsenin ses ve video paketlerini araya girip dinleyemeyeceği istemciden istemciye şifreleme.
- **Uygulama Adımları:**
  - `@livekit/client` yerleşik `E2EEManager` ve Web Worker motoru kullanılacak.
  - Odaya girişte opsiyonel bir "Şifreleme Parolası (Passphrase)" alanı eklenecek.
