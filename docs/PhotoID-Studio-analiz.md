# PhotoID Studio 1.8.1 — Teknik İnceleme

> Yerel kurulum üzerinde yapılan statik inceleme. Amaç: uygulamanın mimarisini ve iş akışını
> anlamak, kendi bağımsız uygulamamızı tasarlamak. Lisans/hesap koruması atlatılmamıştır.

## 1. Künye

| Alan | Değer |
|---|---|
| Ürün | PhotoID Studio 1.8.1 |
| Yükleyici | `PhotoID-Studio-Setup-1.8.1.exe` · NSIS · 129,5 MB |
| Dijital imza | Geçerli · **Retouch Markt Yazılım Eğitim Dan. Fot. San. Tic. Ltd. Şti.** (Konya, TR) · SSL.com EV Code Signing |
| Kurulum | 125 dosya · 441,5 MB |
| Çalışma zamanı | **Electron** (Chromium + Node.js) |
| Ana süreç | bytenode ile derlenmiş V8 bytecode (`main.jsc`, 6,66 MB) |
| Güncelleme | `electron-updater`, generic feed: `https://update.photoidstudio.com/photo-id-studio-updates` |

## 2. Kurulum yapısı

```
PhotoIDStudio/
  PhotoID-Studio.exe            204 MB  (Electron kabuğu)
  resources/
    app.asar                     21,1 MB  (976 giriş)
    app.asar.unpacked/                    (yerel modüller)
    engine.dat                   12,57 MB (AI motor paketi)
    engine.sha256
    app-update.yml
    fonts/ (Noto Sans, hb.wasm)  icc/ (sRGB, AdobeRGB, Display-P3, ProPhoto)
  locales/ (55 dil paketi)
  *.dll (Chromium/ANGLE/VC++ runtime)
```

### `app.asar` içeriği

```
package.json
dist/electron/
  bootstrap.js        9.964 B   obfuscated  → kullanıcı verisi taşıma + main.js yükleme
  main.js                56 B   require('bytenode'); require('./main.jsc')
  main.jsc         6.665.288 B  obfuscated + V8 bytecode
  preload.js         30.577 B   obfuscated  → contextBridge sözleşmesi
  _0xf4756ecb.js/.jsc 55 KB     tembel yüklenen modül
renderer/
  index.html                    CSP: default-src 'none'; script-src 'self'
  assets/index-*.js     3,7 MB  Vite + React, obfuscated
  assets/*.js                  16 dil dosyası
node_modules/                   sharp, onnxruntime-node, electron-updater, bytenode, tar, adm-zip …
```

### Yerel modüller (`@retouchmarket/*`)

| Modül | Görev |
|---|---|
| `native-libraw` | RAW (CR2/NEF/ARW…) çözme |
| `native-pixel-ops` | Piksel işlemleri (CPU) |
| `native-lcms2` | ICC renk yönetimi |
| `onnxruntime-node` | Yapay zekâ çıkarımı |
| `@img/sharp-win32-x64` | libvips tabanlı görüntü işleme |

## 3. Korumalar

| Katman | Uygulama | Not |
|---|---|---|
| Kod gizleme | `javascript-obfuscator` (string array + base64 + RC4, kontrol akışı düzleştirme) | bootstrap, preload, renderer ve main hepsi |
| Ana süreç | **bytenode** (V8 bytecode, `0x7A05DEC0` imzası) | Kaynak yok; sadece string tablosu okunabilir |
| ASAR bütünlüğü | `app.asar` başlığında SHA-256 blokları | asar'ı değiştirirseniz çalışmayabilir |
| Lisans | Sunucu taraflı: lisans kodu + tarayıcı girişi, cihaz aktivasyonu, heartbeat, kota olayları | `auth:*`, `state:auth:*` kanalları |

> `engine.dat` başındaki `_0x9f3b21.bin` adı da obfuscator kaynaklı bir isimlendirmedir;
> dosya çalışma anında `%APPDATA%\PhotoID Studio\pis-e\` altına açılır ve hash ile doğrulanır.

## 4. IPC sözleşmesi (`window.photoid`)

preload, `contextBridge` ile tek bir `photoid` nesnesi açıyor. Kanal envanteri:

**Sorgular (invoke)**

```
query:session:list                 query:session:export
query:preset:list                  query:preset:get-last
query:preset:solo-start            query:preset-catalog:ready
query:preset:import-file           query:preset:export-file
query:preset:capture               query:preset:claim-media
query:photo-preset:list            query:paper-preset:list
query:media:import                 query:logo:get
query:app-settings:get             query:capabilities:get
query:asset:get                    query:text:shape
query:font:list                    query:brush:stroke
query:brush:reset                  query:eula:get
query:eula:accept                  query:eula:decline
query:system:app-version           query:system:version-history
query:system:web-url               query:system:last-heartbeat
query:system:clipboard-license-code query:system:restart
query:gpu:get                      query:gpu:set
query:gpu:fallback                 query:dialog:choose-folder
query:dialog:choose-import-files   query:auth:start-login
query:auth:login-with-code         query:auth:cancel-login
query:auth:logout                  query:auth:get-status
query:auth:reactivate-device       query:account:me
query:update:download              query:update:install
query:update:get-pending           query:update:check-now
query:update:get-forced-state
```

**Komutlar (send)**

```
action:session:import / switch / close / close-exported / retry / retry-bg-remove /
             retry-retouch / edit / undo / redo / merge / undo-merge / undo-close /
             move-portrait / focus-portrait
action:session:export
action:preset:delete / set-last / rename / import-file / export-file / capture /
             claim-media / set-solo-draft
action:photo-preset:delete / save / open-source
action:paper-preset:delete / save
action:logo:pick / save-file / remove
action:app-settings:update / retest-feature
action:log:write
action:system:set-context-menu-labels / open-date-time-settings
```

**Olaylar (on)**

```
state:session:changed / list-changed / progress / brush-step
state:toast                     state:capabilities:changed
state:preset:list-changed       state:photo-preset:list-changed
state:preset-catalog:ready-changed
state:logo:changed              state:paper-preset:list-changed
state:app-settings:changed      state:auth:status-changed
state:auth:heartbeat-tick / quota-reached / quota-updated
state:update:available / download-progress / download-complete / forced-changed
```

## 5. Veri modeli (yerel)

`%APPDATA%\PhotoID Studio\config.json` (electron-store):

```jsonc
{
  "__internal__": { "migrations": { "version": "1.8.1" } },
  "userPresetsV2": { "schemaVersion": 2, "custom": [], "deletedV1Ids": [],
                     "lastSelectedId": null, "lastSoloId": null, "lastGroupId": null,
                     "defaultPhotoPresetId": null, "soloDraft": null, "unreadable": [] },
  "userLogo": { "mediaId": null, "migrated": true },
  "activitySignals": [ { "type": "DESKTOP_APP_OPEN", "occurredAt": "…" } ],
  "installId": "<uuid>",
  "appSettings": {
    "autoCloseSheetExport": true, "lastExportDpi": 300, "lastPhotoExportDpi": 300,
    "exportSaveSheet": true, "exportSavePhoto": true, "exportSaveOriginal": false,
    "exportPrint": false, "exportPrintMode": "wizard",
    "fileNameTemplates": { "sheet": null, "photo": null, "original": null },
    "importChoice": "ask", "savedBackdrops": [], "language": "",
    "faceStatus": "enabled", "faceBackend": "yolo-cpu"
  },
  "eulaAcceptedVersion": 1
}
```

Toplanan alanlar iş akışını net gösteriyor: **oturum → portre → fotoğraf preseti (kırpma/ölçü) →
kağıt preseti (baskı düzeni) → dışa aktarma**; artı logo, filigran, arka plan kütüphanesi, dil,
yüz algılama arka ucu ve GPU modu.

## 6. AI motoru

- `engine.dat` (12,57 MB) → `%APPDATA%\PhotoID Studio\pis-e\_0x9f3b21.bin` (12.569.444 B) + `.bundle-hash`.
- içerik: PyTorch 2.8.0 ile dışa aktarılmış ONNX grafiği (Conv/Sigmoid/Mul/Shape/Gather/Slice/Add/Div…).
- `appSettings.faceBackend = "yolo-cpu"` → yüz tespiti için YOLO tabanlı model, CPU'da çalışıyor.
- Maskeleme (arka plan silme) için ayrı bir segmentasyon modeli aynı pakette.

## 7. Referans aldığımız iş akışı

1. Fotoğraf(lar)ı içeri al (klasör, dosya, oturum).
2. Yüzü bul, hizala, arka planı sil.
3. Fotoğraf preset'ine göre kırp (mm ölçü + DPI + baş/göz oranları).
4. Rötuş + renk yönetimi uygula.
5. Kağıt preset'ine göre baskı sayfası oluştur.
6. JPEG/PNG olarak dışa aktar, yazdır.

Bu akış `biometrik-studio/` altındaki bağımsız uygulamada sıfırdan, açık kaynak modellerle
(YuNet + u2netp) yeniden uygulanmıştır.
