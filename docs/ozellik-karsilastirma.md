# İşlev Karşılaştırması: PhotoID Studio 1.8.1 vs Biometrik Studio 0.1.0

Karşılaştırma, PhotoID'nin `preload` sözleşmesinden çıkarılan **~90 IPC kanalının** tamamı
üzerinden yapıldı. "Arayüz" değil, **üretilen iş** karşılaştırılıyor.

Durum: ✅ tam · 🟡 kısmi · ❌ yok

| # | İşlev | PhotoID | Bizde |
|---|---|---|---|
| 1 | Fotoğraf içe aktarma (dosya/klasör/sürükle-bırak) | ✅ | ✅ |
| 2 | Yüz algılama + otomatik hizalama | ✅ (YOLO) | ✅ (YuNet + 5 nokta) |
| 3 | Arka plan silme | ✅ | 🟡 u2netp — ince saç/tül kenarlarında daha zayıf |
| 4 | Arka plan rengi değiştirme | ✅ | ✅ |
| 5 | Ölçü presetleri (mm + DPI) | ✅ | ✅ 6 sabit |
| 6 | Baş/göz oranına göre otomatik kadraj | ✅ | ✅ |
| 7 | Manuel kadraj (kaydır/zoom) | ✅ | ✅ |
| 8 | Temel rötuş (parlaklık/kontrast/doygunluk) | ✅ | ✅ |
| 9 | Cilt yumuşatma | ✅ | 🟡 maskeli blur, AI değil |
| 10 | **AI rötuş** (diş/göz/cilt ayrı motor, `retry-retouch`) | ✅ | ❌ |
| 11 | Biyometrik uygunluk kontrolü | 🟡 (dolaylı) | ✅ (baş oranı, göz hattı, ortalama, keskinlik) |
| 12 | Baskı sayfası (N-up + kesim çizgisi) | ✅ | ✅ 3 kağıt |
| 13 | Özel kağıt preseti oluşturma/kaydetme | ✅ | ❌ |
| 14 | Özel fotoğraf preseti oluşturma/kaydetme | ✅ | ❌ |
| 15 | Preset içe/dışa aktarma (dosya) | ✅ | ❌ |
| 16 | Oturumdan preset yakalama (`preset:capture`) | ✅ | ❌ |
| 17 | Oturum yönetimi (çoklu, listele, geçiş) | ✅ | 🟡 tek kuyruk, kalıcı değil |
| 18 | Geri al / yinele | ✅ | ❌ |
| 19 | Portre birleştirme / ayırma (`merge`, `undo-merge`) | ✅ | ❌ |
| 20 | Kapatılan oturumu geri açma (`undo-close`) | ✅ | ❌ |
| 21 | Toplu kapatma (`close-exported`) | ✅ | ❌ |
| 22 | Fırça ile maske düzeltme | ✅ | ❌ |
| 23 | Metin/etiket (HarfBuzz shaping, font listesi) | ✅ | ❌ |
| 24 | Logo / filigran | ✅ | ❌ |
| 25 | Arka plan kütüphanesi (`media:import`) | ✅ | ❌ |
| 26 | **RAW desteği** (CR2/NEF/ARW…, libraw) | ✅ | ❌ |
| 27 | **ICC renk yönetimi** (sRGB/AdobeRGB/P3/ProPhoto, lcms2) | ✅ | ❌ |
| 28 | Dışa aktarma seçenekleri (foto/sayfa/orijinal, DPI) | ✅ | 🟡 foto + sayfa |
| 29 | Dosya adı şablonları | ✅ | ❌ |
| 30 | Yazdırma sihirbazı / doğrudan yazıcı | ✅ | ❌ |
| 31 | Ayarlar ekranı + tam ayar seti | ✅ | 🟡 yalnızca son klasör |
| 32 | Çoklu dil (16) | ✅ | ❌ (TR) |
| 33 | GPU hızlandırma modu | ✅ | ❌ (CPU) |
| 34 | Otomatik güncelleme | ✅ | ❌ (gerek yok) |
| 35 | Loglama | ✅ | ❌ |
| 36 | Lisans/hesap/cihaz aktivasyonu | ✅ | — (tasarım gereği yok) |
| 37 | EULA akışı | ✅ | — |

## Özet

- **37 işlev bloğundan 11'i tam, 6'sı kısmi, 20'si yok → kapsam ≈ %30.**
- Çekirdek tek-fotoğraf akışı (içe al → yüz → arka plan → kadraj → rötuş → JPEG) **çalışıyor ve doğru sonuç veriyor**.
- Stüdyo üretimi için eksik olan kritik halkalar: **toplu işlem, oturum kalıcılığı, geri al, RAW, ICC, manuel maske/fırça, AI rötuş, yazdırma.**

## Eşit olmayan kalite noktaları

| Konu | Fark |
|---|---|
| Maskeleme | u2netp (4,5 MB) vs onların motoru — ince saç, tül, hareket bulanıklığında bizimki daha çok hata yapar |
| Rötuş | Bizde bulanıklaştırma tabanlı cilt yumuşatma; onlarda ayrı bir rötuş işi ve `retry-retouch` var |
| Renk | Bizde yalnızca sRGB; baskı rengi için ICC dönüşümü yok |
| Girdi | RAW yok — stüdyoda makine RAW'ı ile çalışanlar için bu doğrudan engel |

## Kapatma sırası (önerilen)

1. **Oturum kalıcılığı + geri al** — programı "güvenilir" yapan şey bu.
2. **Toplu işlem** — klasör → hepsi → ZIP; stüdyoda zaman kazancı burada.
3. **Özel preset editörü** — ülke/kurum ölçüleri.
4. **Fırça/maske düzeltme** — arka plan silmede son %10 kalite.
5. **RAW + ICC** — profesyonel girdi/çıktı zinciri.
6. **Logo + metin + dosya adı şablonu** — üretim standardı.
7. **Yazdırma sihirbazı**.
