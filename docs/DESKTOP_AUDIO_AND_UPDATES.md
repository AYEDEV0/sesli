# Masaüstü Uygulaması: Ekran Sesi ve Otomatik Güncelleme

Bu doküman, masaüstü (Electron) uygulamasında ekran/pencere sesi yakalama ve otomatik güncelleme sisteminin nasıl çalıştığını ve yapılan değişiklikleri anlatır.

## 1. Ekran / Pencere Sesi Yakalama

### Akış
1. Kullanıcı ekran paylaşımına basar → `handleOpenScreenSharePicker` (`src/app/[roomName]/page.tsx`) Electron'dan kaynak listesini alır (`get-desktop-sources`).
2. Kullanıcı bir ekran/pencere seçer → kaynak ID'si (`window:<HWND>:0` veya `screen:...`) `selectDesktopSource` ile main process'e ve `selectedDesktopSourceIdRef`'e kaydedilir.
3. `toggleScreenShare` çalışır. Electron'da ses açıksa **önce** yerel köprü başlatılır (`createDesktopAudioTrackFromBridge`), video ise `getDisplayMedia` ile `audio: false` alınır.
4. Köprü: `electron/main.js` → `win-loopback.exe` (C#, WASAPI) çalıştırır → stdout'tan 48 kHz stereo float PCM akar → IPC (`desktop-audio-pcm`) → renderer'da AudioWorklet (yoksa ScriptProcessor) → `MediaStreamDestination` → LiveKit `ScreenShareAudio` track'i.
5. Tarayıcıda (web) bu köprü yoktur; `getDisplayMedia` ses seçenekleri kullanılır (`windowAudio: "system"`, `systemAudio: "include"`, echo/noise/AGC kapalı). Desteklemeyen tarayıcılarda sırayla daha basit ayarlara düşer.

### `win-loopback.exe` (`electron/win-loopback.cs`)
Argümanlar:
- `--hwnd <HWND>`: Seçilen pencerenin sürecini bulur (UWP/Store uygulamalarında `ApplicationFrameHost` yerine gerçek alt süreç PID'si çözülür).
- `--pid <PID>`: Doğrudan süreç.
- `--exclude-pid <PID>`: Voxa'nın kendi sesini hariç tut (tam ekran paylaşımında).
- `--test`: Başlatıp çıkar; teşhis için.

Modlar:
- **Pencere seçildi:** `ProcessLoopback` INCLUDE → yalnızca o uygulamanın (ve alt süreçlerinin) sesi. Arkadaki diğer uygulamaların sesi yayına girmez.
- **Tam ekran:** `ProcessLoopback` EXCLUDE (Voxa hariç tüm sistem sesi).
- **ProcessLoopback başarısız olursa:** Varsayılan ses çıkışından sistem loopback'i (ses hiç kesilmez ama izole değildir).
- 5.1 / 7.1 / THX Spatial çıkışlar stereo'ya indirgenir, 44.1 kHz → 48 kHz'e çevrilir. Sessizlikte 20 ms'lik sessiz paketler gönderilir (akış kopmasın diye).

### Önemli hata düzeltmesi (v1.0.6)
`ProcessLoopback` aktivasyonunda geri çağrı nesnesi `IAgileObject` arayüzünü uygulamak **zorundadır**. Eksikti; bu yüzden pencereye özel yakalama hiç başlamıyor, sessizce sistem loopback'ine düşüyordu. Eklendi; ayrıca hata durumları stderr'e `[VoxaLoopback] ...` olarak yazılıyor. Bu API Windows 10 build 19045'te de çalışıyor.

### Derleme
```
npm run build:loopback
```
`csc.exe` ile `electron/bin/win-loopback.exe` üretir (`.cs` değişirse mutlaka tekrar derle ve `.exe`'yi commit'le). Paketlemede `extraResources` ile `resources/bin/` altına kopyalanır; `main.js` hem paketli hem geliştirme yolunu dener.

### Sorun giderme
- **THX Spatial / sanal 7.1 cihazlarda cihaz loopback'i tamamen sessizdir** (ölçüldü: ton çalarken peak=0). Bu cihazlarda ses ancak `ProcessLoopback` ile gelir; o yüzden `IAgileObject` düzeltmesi olmayan sürümler (≤1.0.5) sessiz yayın yapar.
- Ses yoksa: `.\electron\bin\win-loopback.exe --pid <PID> --test` çalıştır. Çıktıda `processLoopback=True` görünmeli. `False` ise stderr'deki hata koduna bak.
- Notice mesajı "ses yakalanamadı" çıkıyorsa köprü başlamamıştır (`win-loopback.exe bulunamadı` olabilir).
- Anti-cheat/DLL enjeksiyonu kullanılmaz; yalnızca Windows'un resmi API'si kullanılır.

## 2. Otomatik Güncelleme

### Bileşenler
- `electron/main.js` → `setupAutoUpdater()` (`electron-updater`): açılışta kontrol, ardından 30 dakikada bir; `autoDownload` ve `autoInstallOnAppQuit` açık. İndirme bitince "Yeniden Başlat / Sonra" penceresi çıkar.
- `package.json` → `build.publish`: GitHub (`AYEDEV0/sesli`).
- `.github/workflows/build-electron.yml`: `main`'e her push'ta Windows'ta `npm run electron:build` çalıştırır, `dist/*.exe` ve `dist/latest.yml` dosyalarını `v<version>` etiketli GitHub Release'e yükler.

### Yeni sürüm yayınlama adımları
1. Değişiklikleri yap.
2. `package.json` içindeki `version` değerini **artır** (ör. 1.0.6 → 1.0.7). Artmazsa kullanıcılara güncelleme gitmez.
3. (İsteğe bağlı) `src/app/[roomName]/page.tsx` içindeki "vX.Y.Z (Son Sürüm)" yazısını güncelle.
4. `git push` → Actions derler ve Release oluşturur.
5. GitHub → Actions sekmesinde işin yeşil bittiğini kontrol et.
6. Kullanıcıların uygulaması yeni sürümü kendisi indirir ve kurar.

### Notlar
- **Dosya adında boşluk olmamalı.** `package.json` → `build.nsis.artifactName` = `Voxa-Desktop-Setup-${version}.${ext}`. Boşluklu adla (`Voxa Desktop Setup x.exe`) yüklenen dosyayı GitHub `Voxa.Desktop.Setup.x.exe` olarak yeniden adlandırıyor, `latest.yml` ise `Voxa-Desktop-Setup-x.exe` diyor → indirme 404 veriyor ve hiçbir kullanıcı güncellenmiyor (1.0.5 ve 1.0.6 bu yüzden dağıtılamadı).
- Release'den sonra kontrol: `latest.yml` içindeki `url:` ile Release'deki `.exe` adı birebir aynı olmalı.
- Repo public olmalı (private ise uygulama sürümleri indiremez).
- `autoUpdater` yalnızca `b71c459` commit'inden sonraki sürümlerde var; daha eskiyi kuranlar bir kez elle güncellemelidir.
- Güncelleme yalnızca paketlenmiş uygulamada çalışır (`app.isPackaged`).
- Web arayüzü canlı adresten (`ses.app.noticq.com`) yüklendiği için sadece web tarafındaki değişiklikler yeni `.exe` gerektirmez; `electron/` klasöründeki (main, preload, win-loopback) değişiklikler gerektirir.

## Sürüm Geçmişi
- **1.0.5:** WASAPI loopback köprüsü eklendi (7.1/THX Spatial desteği).
- **1.0.8:** `electron/main.js` içinde `stopDesktopAudioLoopback` fonksiyonu modül üst seviyesine taşındı (kapanış/güncelleme sırasındaki `ReferenceError` düzeltildi).
- **1.0.7:** Otomatik güncelleme düzeltildi (artifactName boşluksuz, blockmap yükleniyor).
- **1.0.6:** Electron'da önce yerel köprü; `IAgileObject` düzeltmesiyle pencereye özel ses izolasyonu; UWP PID çözümü; tarayıcı ses fallback zinciri; 30 dk'da bir güncelleme kontrolü.
