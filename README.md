# Biometrik Studio

Vesikalık ve biyometrik fotoğraf üretimi için **lisanssız**, tamamen çevrimdışı çalışan Windows masaüstü uygulaması.

Fotoğrafı içeri alır; yüzü algılar, arka planı siler, biyometrik kurallara göre kadrajı otomatik ayarlar, 300 DPI olarak kaydeder ve baskı sayfası (N-up) üretir.

---

## Özellikler

| | |
|---|---|
| **Otomatik kadraj** | Yüz + 5 nokta işaretçisi (gözler, burun, ağız köşeleri) ile baş yüksekliği ve göz hattı hedefe göre kırpma |
| **Arka plan** | u2netp ile ön plan maskesi; beyaz, kırık beyaz, gri, mavi, lacivert, kırmızı zemin |
| **Ölçü presetleri** | Vesikalık 50×60, Biyometrik 40×60, Schengen 35×45, ABD 2×2 inç, 30×40, 25×35 |
| **Biyometrik kontrol** | Baş oranı, göz hattı, yatay ortalama, parlaklık, keskinlik, kontrast — uyarı ve hata listesi |
| **Rötuş** | Parlaklık, kontrast, doygunluk, yumuşatma, keskinleştirme |
| **Baskı sayfası** | 10×15 / A4 / A5, ayarlanabilir boşluk, kesim çizgileri, otomatik N-up yerleşim |
| **Giriş** | Dosya seçici, sürükle-bırak, komut satırı / "Birlikte aç" |
| **Çıkış** | 300 DPI JPEG, fiziksel ölçüyle eşleşen piksel boyutu |

Lisans, hesap, abonelik, çevrimiçi doğrulama **yoktur**. Program tamamen yerelde çalışır.

## Kurulum (geliştirme)

```bash
npm install
npm start
```

`node_modules/electron/dist/electron.exe` doğrudan çalıştırılabilir:

```bash
node_modules\electron\dist\electron.exe . path\to\foto.jpg
```

> Not: Kabuğunuzda `ELECTRON_RUN_AS_NODE=1` tanımlıysa Electron'u başlatmadan önce kaldırın.

## Paketleme

```bash
npm run dist
```

Çıktı: `release/Biometrik-Studio-0.1.0.exe` (taşınabilir, kurulum gerektirmez).

## Mimari

```
src/
  main/
    main.js              Electron ana süreç, IPC kayıtları, pencere
    preload.js           contextBridge API (window.studio)
    pipeline/
      presets.js         Fotoğraf/kağıt presetleri, varsayılan ayarlar
      face.js            YuNet yüz algılama (ONNX, 640×640, BGR)
      matting.js         u2netp ön plan maskesi (ONNX, 320×320, ImageNet normalizasyonu)
      render.js          Kadraj hesabı, arka plan birleştirme, rötuş, baskı sayfası
  renderer/
    index.html           Arayüz iskeleti
    styles.css           Koyu tema
    app.js               Durum yönetimi, kuyruk, önizleme, dışa aktarma
assets/
  models/
    face_detection_yunet_2023mar.onnx   OpenCV Zoo, Apache-2.0
    u2netp.onnx                          U-2-Net, Apache-2.0
```

### Görüntü hattı

1. **Normalizasyon** — `sharp().rotate()`, EXIF yönü düzeltilir.
2. **Yüz algılama** — YuNet, 640×640 harflendirme (letterbox), `sqrt(cls·obj)` skoru, 0.6 eşik, IoU 0.3 NMS.
3. **Antropometri** — göz merkezi, ağız merkezi → çene ve baş tepesi tahmini; baş yüksekliği = (çene − göz) / 0.52.
4. **Kadraj** — hedef baş oranı ve göz hattına göre kaynak pikselde kırpma dikdörtgeni; zoom, dikey/yatay kaydırma.
5. **Maskeleme** — kırpılmış görüntü 320×320'ye ölçeklenir, u2netp çıktısı normalize edilip yumuşatılır, alfa kanalı olarak uygulanır.
6. **Birleştirme** — seçilen zemin rengi üzerine `over` harmanı, ardından rötuş ve JPEG kodlama (`density: dpi`).

## Modeller

| Model | Kaynak | Lisans |
|---|---|---|
| `face_detection_yunet_2023mar.onnx` | [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) | Apache-2.0 |
| `u2netp.onnx` | [U-2-Net](https://github.com/xuebinqin/U-2-Net) / [rembg](https://github.com/danielgatis/rembg) dağıtımı | Apache-2.0 |

## Yol haritası

- [ ] Toplu işleme (klasör → hepsini işle → ZIP)
- [ ] Logo / filigran
- [ ] Yazıcıya doğrudan gönderme
- [ ] ICC renk profili (sRGB / AdobeRGB) dönüşümü
- [ ] Oturum kütüphanesi ve geri al
- [ ] Özel preset editörü

## Notlar

- Uygulama hiçbir ağ isteği yapmaz; telemetri yoktur.
- Tüm işlemler CPU üzerinde, yerel ONNX Runtime ile yapılır.
- Çıktı JPEG'leri 300 DPI meta verisiyle yazılır; baskıda fiziksel ölçü korunur.

## Sürüm ve yayın

Depo GitHub üzerinde tutulur; kurulum paketini GitHub Actions üretir.

```bash
npm run dist              # yerelde kurulum paketi (release/)
npm run dist:portable     # tek dosyalık taşınabilir sürüm
npm run release           # etiketli sürümü GitHub Releases'e yayınla
```

Yayın akışı:

1. `package.json` içindeki `version` yükseltilir.
2. `git tag v0.2.1 && git push origin v0.2.1`
3. GitHub Actions paketi derler, Release'e yükler (`latest.yml` dahil).
4. Kurulu uygulamalar açılışta güncellemeyi görür ve "Güncelle" düğmesi çıkar.

Kurulum paketi (NSIS) kullanılır; taşınabilir sürüm otomatik güncellenemez.

> `package.json` içindeki `build.publish.owner` alanı GitHub kullanıcı adınızla
> değiştirilmelidir.
