# MEB Modu

MEB'in biyometrik fotoğraf yükleme ekranı, dosyayı yüklerken altı kuralı denetler ve
hatalı olanları tek tek döndürür. Bu mod, hazır gelen bir fotoğrafı **o kurallardan
geçecek hale getirmek** için tasarlandı: üretmek değil, onarmak.

## Ölçü

| | |
|---|---|
| Genişlik | 25 mm = **394 px** |
| Yükseklik | 32,5 mm = **512 px** |
| Çözünürlük | **400 DPI** |
| Arka plan | **Saf beyaz** |
| Format | JPEG (4:4:4, kalite 95) |

## Doğrulanan kurallar

MEB'in döndürdüğü altı başlık (geçişi bunlar belirler):

1. Açık ton arka plan olmalıdır
2. Resimde tanımlanabilir yüz bulunmalıdır
3. Resimde birden fazla yüz olmamalıdır
4. Geçerli ten rengi olmalıdır
5. Kırmızı göz olmamalı
6. Yüz ortalanmış olmalıdır

MEB/ICAO şablonundaki ek ölçüler (bilgilendirme amaçlı, geçişi engellemez):

7. Yüz yüksekliği 17,3–19,5 mm
8. Göz hizası alt kenardan 17,3–19,5 mm
9. Gözler aynı seviyede olmalıdır

## Otomatik onarımlar

| Sorun | Yapılan |
|---|---|
| Gri/gölgeli arka plan | Ön plan maskesi dışındaki her piksel tam beyaza çekilir; yarı saydam kenar halkası temizlenir |
| Baş eğikliği | Göz çizgisinin açısı ölçülür, görüntü ters yönde döndürülür (kaynak + çıktı ölçeğinde iki aşamalı) |
| Yüz kadrajı | Yüz yüksekliği %56,6'ya (17,3–19,5 mm bandının ortası), göz hattı %43,4'e oturtulur |
| Yatay ortalama | Burun orta çizgiye alınır. Kaydırıcı bundan sonra uygulanır; 50% ek kaydırma yapmaz |
| Renk kayması | Yüz bölgesinin Cr/Cb ortalaması ölçülür; ten rengi bandının dışındaysa tüm görüntü sınırlı şekilde kaydırılır |
| Kırmızı göz | Göz çevresinde R kanalı baskın, koyu ve doygun pikseller nötrleştirilir; cilt ve göz akı korunur |

## Nasıl kullanılır

1. `Biometrik Studio`'yu aç.
2. Fotoğrafları sürükle-bırak (veya **Fotoğraf Ekle** / **Klasörden Ekle**).
3. Sağ üstteki **MEB Kontrolü** panelinde 6/6 TAMAM olana kadar ayarla.
   - **Yatay ortalama** 50% kalsın; burun ortaya alınır.
   - Kaydırıcıyı ancak MEB hâlâ ortalanmamış derse oynat.
4. **Fotoğrafı Kaydet** (tek dosya) veya **Hepsini Kaydet** (kuyruğun tamamı + ZIP).

Kaydedilen dosya tam olarak 394×512 piksel, 400 DPI olur.

## Sınırlar

- Yüz yüksekliği ve göz hizası, yüz işaretçilerinden **tahmin edilir**; MEB'in kendi
  ölçümü birkaç piksel farklı olabilir. Şüphede kalırsan kaydırıcıyla bandın ortasına çek.
- Birden fazla yüz varsa kadraj daraltılarak çözülür; ikinci kişi kareye giriyorsa
  yakınlaştırma ile dışarıda bırakılmalıdır.
- Kırmızı göz onarımı yalnızca gerçek kırmızı göz piksellerine dokunur; göz rengini
  değiştirmez.
