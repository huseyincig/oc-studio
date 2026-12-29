# OC-Studio — Rol ve model profilleri

Güncelleme: 2026-12-29. Bu dosya, direktörün kullanıcı tarafından seçilen abonelik kombinasyonuna göre mevcut OC-Studio model yapılandırmasını güncellemesi için bağlantı yönteminden bağımsız bir referanstır.

## 1. Profil seçimi ve uygulama

Aşağıdaki profiller birbirinin alternatifidir. Kullanıcının seçtiği profili uygula; bu dosyayı normal içerik üretiminde gereksiz yere yükleme.

| Profil | Abonelik kombinasyonu | Nominal aylık toplam |
| --- | --- | --- |
| `go` | OpenCode Go | 10 USD |
| `claude` | Claude Pro | 20 USD |
| `openai` | ChatGPT Plus | 20 USD |
| `go-claude` | Go + Claude Pro | 30 USD |
| `go-openai` | Go + ChatGPT Plus | 30 USD |
| `claude-openai` | Claude Pro + ChatGPT Plus | 40 USD |
| `go-claude-openai` | Go + Claude Pro + ChatGPT Plus | 50 USD |

Ücretler tek bir standart bireysel abonelik varsayımıdır; vergi, ilave hesap ve krediler hariçtir. Profil tablosundaki Go, Claude ve OpenAI ifadeleri abonelik gruplarıdır; sabit OpenCode provider kimlikleri değildir.

Örnek talimat: `"Bu referansa göre Go + Claude yapılandırmasını uygula."` Kullanıcının açık profil seçimi yeterlidir.

### Direktörün uygulama talimatı

- Seçilen abonelik kombinasyonunu ve kullanıcının mevcut bağlantı tercihini esas al. Claude erişimi Cortex Kit Claude Connect, native Claude Agent veya kullanıcının zaten yetkilendirdiği başka bir abonelik bağlantısı üzerinden olabilir. Hiçbir bağlantı yöntemini zorunlu tutma. Mevcut hesap yönetimini ve hesap rotasyonunu bozma.
- OpenCode'un canlı ve bağlı model kataloğunu incele. Her tabloda yazan model ailesi ve sürümünü, ilgili abonelikten erişilebilen gerçek `provider/model` kimliğine çözümle. Görünen model adını, sürümünü, sağlayıcı ve yetkilendirme bağlantısını birlikte kontrol et. Kimlik tahmin etme; farklı bağlantıların model isimlendirmelerinin aynı olduğunu varsayma. Aynı model birden fazla bağlantıda varsa kullanıcının seçtiğini veya mevcut aktif abonelik bağlantısını koru; gerçek belirsizlik varsa tek kısa soru sor.
- Modelin gerekli görsel girdi ve araç kabiliyetlerini, kullanılabilir varyantlarını doğrula. Eski veya farklı sürüme, ücretli API'ye veya profil dışında kalan aboneliğe sessizce geçme. Hedef model yoksa profilin tek fallback'ini doğrula; geçici fallback olduğunu bildir. Fallback de yoksa çalışan ayarı bozma ve eksikliği açıkça bildir.
- Mevcut OC-Studio sürümünün gerçek yapılandırma şemasını kullanarak konfigürasyonu oluştur veya güncelle. Bu referans uygulanmaya hazır bir JSON/preset değildir; amaç, çalışma anında gerçek model kimliklerini doğru konfigürasyona yazmaktır. Kullanıcı iş veya proje kapsamı istiyorsa global tercihleri değiştirme. Rol promptları, default skill'ler, izinler, donanım, MCP, QA, recovery ve diğer ayarları olduğu gibi koru.
- Her rol için bir ana model ve bir fallback tanımla. Hibrit profillerde fallback farklı abonelikten gelmelidir; yalnız farklı provider alias'ı taşıması yeterli değildir. Kreatif Lab havuzunu seçilen profil ile değiştir, eski profil model/varyantlarının birikmesini önle. Lab'ın dinamik koltuk ve tur yönetimini değiştirme.
- Adaptif efor matrisini her ana model, fallback ve Lab modeli için ayrı çözümle. Tablodaki varyant adlarını ancak canlı model kataloğunda destekleniyorsa kullan; aksi halde mevcut destekli eşdeğeri veya modelin varsayılanını kullan. Kullanıcının açık efor seçimini koru. Eski modele ait varyant haritasını yeni modele taşımayı önle.
- Değişikliği mevcut konfigürasyon mekanizmasıyla uygula ve etkili ayarları yeniden kontrol et. Direktörün kendi oturum modelini de doğrula. Konfigürasyon değişimi için aktif üretimi kesme; gerekli yeniden yükleme varsa bildir. Yeni eklenti, runtime katmanı, izin, iş yönetimi veya kota sistemi kurma.
- Uygulama sonunda seçilen profili, gerçek etkin rol/model ve fallback eşleştirmelerini, Lab havuzunu ve varsa eksik modeli kısa biçimde bildir. Yeni profil üretmek için araştırmayı baştan tekrarlama.

## 2. Rol ve model eşleştirmeleri

Her tabloda model ailesi/sürümü ve ait olduğu abonelik grubu gösterilir. Kullanıcının bağlantısı üzerinden gerçek `provider/model` eşleştirmesi uygulama sırasında belirlenir.

### 2.1. OpenCode Go — `go`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | Go · DeepSeek V4.1 Flash 1214 |
| `brand-strategist` | Go · MiMo V2.6 Flash | Go · Muse Ember 1.1 |
| `copywriter` | Go · Muse Ember 1.1 | Go · Hy4.1 Flash |
| `art-director` | Go · DeepSeek V4.1 Flash 1214 | Go · Muse Ember 1.1 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | Go · MiMo V2.6 Flash |
| `brand-guardian` | Go · MiMo V2.6 Flash | Go · Muse Ember 1.1 |

Kreatif Lab: Go · Muse Ember 1.1, Go · DeepSeek V4.1 Flash 1214, Go · MiMo V2.6 Flash, Go · Hy4.1 Flash.

### 2.2. Claude Pro — `claude`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `brand-strategist` | Claude · Sonnet 5.6 | Claude · Haiku 5.5 |
| `copywriter` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `art-director` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `motion-designer` | Claude · Sonnet 5.6 | Claude · Opus 5.6 |
| `brand-guardian` | Claude · Opus 5.6 | Claude · Sonnet 5.6 |

Kreatif Lab: Claude · Sonnet 5.6, Claude · Haiku 5.5, Claude · Opus 5.6.

### 2.3. ChatGPT Plus — `openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | OpenAI · GPT-6.2 Sol | OpenAI · GPT-6.1 Terra |
| `brand-strategist` | OpenAI · GPT-6.1 Terra | OpenAI · GPT-6.2 Sol |
| `copywriter` | OpenAI · GPT-6.1 Terra | OpenAI · GPT-6.2 Sol |
| `art-director` | OpenAI · GPT-6.2 Sol | OpenAI · GPT-6.3 Astra |
| `motion-designer` | OpenAI · GPT-6.2 Sol | OpenAI · GPT-6.3 Astra |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | OpenAI · GPT-6.2 Sol |

Kreatif Lab: OpenAI · GPT-6.2 Sol, OpenAI · GPT-6.1 Terra, OpenAI · GPT-6 Luna.

### 2.4. Go + Claude Pro — `go-claude`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | Claude · Sonnet 5.6 |
| `brand-strategist` | Go · MiMo V2.6 Flash | Claude · Sonnet 5.6 |
| `copywriter` | Go · Muse Ember 1.1 | Claude · Sonnet 5.6 |
| `art-director` | Claude · Sonnet 5.6 | Go · DeepSeek V4.1 Flash 1214 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | Claude · Sonnet 5.6 |
| `brand-guardian` | Claude · Opus 5.6 | Go · MiMo V2.6 Flash |

Kreatif Lab: Go · Muse Ember 1.1, Go · MiMo V2.6 Flash, Go · Hy4.1 Flash, Claude · Sonnet 5.6.

### 2.5. Go + ChatGPT Plus — `go-openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | OpenAI · GPT-6.2 Sol |
| `brand-strategist` | Go · MiMo V2.6 Flash | OpenAI · GPT-6.1 Terra |
| `copywriter` | OpenAI · GPT-6.1 Terra | Go · Muse Ember 1.1 |
| `art-director` | OpenAI · GPT-6.2 Sol | Go · DeepSeek V4.1 Flash 1214 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | OpenAI · GPT-6.2 Sol |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | Go · MiMo V2.6 Flash |

Kreatif Lab: Go · Muse Ember 1.1, Go · MiMo V2.6 Flash, Go · Hy4.1 Flash, OpenAI · GPT-6.1 Terra.

### 2.6. Claude Pro + ChatGPT Plus — `claude-openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | Claude · Sonnet 5.6 | OpenAI · GPT-6.2 Sol |
| `brand-strategist` | OpenAI · GPT-6.1 Terra | Claude · Haiku 5.5 |
| `copywriter` | Claude · Sonnet 5.6 | OpenAI · GPT-6.1 Terra |
| `art-director` | Claude · Sonnet 5.6 | OpenAI · GPT-6.2 Sol |
| `motion-designer` | OpenAI · GPT-6.2 Sol | Claude · Sonnet 5.6 |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | Claude · Opus 5.6 |

Kreatif Lab: Claude · Sonnet 5.6, Claude · Haiku 5.5, OpenAI · GPT-6.2 Sol, OpenAI · GPT-6.1 Terra.

### 2.7. Go + Claude Pro + ChatGPT Plus — `go-claude-openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | Go · Muse Ember 1.1 | OpenAI · GPT-6.2 Sol |
| `brand-strategist` | Go · MiMo V2.6 Flash | OpenAI · GPT-6.1 Terra |
| `copywriter` | Claude · Sonnet 5.6 | Go · Muse Ember 1.1 |
| `art-director` | Claude · Sonnet 5.6 | Go · DeepSeek V4.1 Flash 1214 |
| `motion-designer` | Go · DeepSeek V4.1 Flash 1214 | OpenAI · GPT-6.2 Sol |
| `brand-guardian` | OpenAI · GPT-6.3 Astra | Go · MiMo V2.6 Flash |

Kreatif Lab: Go · Muse Ember 1.1, Go · MiMo V2.6 Flash, Claude · Sonnet 5.6, OpenAI · GPT-6.1 Terra.

## 3. Adaptif efor

| Model | Low | Balanced | Deep |
| --- | --- | --- | --- |
| Muse Ember 1.1 | `low` | `high` | `xhigh` |
| DeepSeek V4.1 Flash 1214 | `low` | `high` | `max` |
| MiMo V2.6 Flash | Varsayılan | Varsayılan | Varsayılan |
| Hy4.1 Flash | `none` | `high` | `high` |
| Claude Opus 5.6 | `low` | `medium` | `high` |
| Claude Sonnet 5.6 | `low` | `medium` | `high` |
| Claude Haiku 5.5 | `low` | `medium` | `high` |
| GPT-6.3 Astra | `low` | `medium` | `high` |
| GPT-6.2 Sol | `low` | `medium` | `high` |
| GPT-6.1 Terra | `low` | `medium` | `high` |
| GPT-6 Luna | `low` | `medium` | `high` |

Ember, Copywriter rolünde `low` / `medium` / `high` eşleştirmesini kullanır; diğer roller ve Lab için genel eşleştirme geçerlidir. Efor isimleri hedef seviyeleri tanımlar, bağlantıya özgü garanti edilmiş teknik değerler değildir. Sağlayıcının gerçek varyantlarını keşfet ve mevcut adaptif mekanizmaya uygun şekilde eşleştir. MiMo için doğrulanmamış varyant ekleme.

## 4. Abonelik ve kota ilkeleri

- Temel abonelik hakları içinde kal: OpenCode Go, Claude Pro, ChatGPT Plus. Ücretli API, ek kredi ve üst planlara otomatik geçme.
- Go'nun dört modeli ortak 5 saatlik, haftalık ve aylık kullanım havuzuna tabidir. Claude Pro 5 saatlik ve haftalık ortak kotaya, ChatGPT Plus 5 saatlik ve haftalık kullanım sınırlarına tabidir. Gerçek kalan hakları hesapta erişilebilen güncel bilgiden doğrula. Model değiştirmek ortak kotayı sıfırlamaz.
- Fable ek kredi gerektirdiğinden Claude Pro profillerine dahil değildir. Fast/Ultrafast gibi ek kota tüketen seçenekleri otomatik etkinleştirme.
- Hibrit profillerde mevcut çapraz sağlayıcı recovery kullanılır. Kullanıcının seçtiği hesap yönetimi eklentisi veya native hesap bağlantısı korunur.
- Kreatif Lab, mevcut dinamik koltuk ve tur mantığıyla çalışır; tablo her turda bütün modellerin çağrılması anlamına gelmez. Yeni sabit paralellik veya revizyon sınırı getirme.

## 5. Teknik referanslar

- https://github.com/huseyincig/oc-studio
- https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/examples/oc-studio.opencode-go.json
- https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/config.ts
- https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/creative-lab-config.ts
- https://opencode.ai/docs/providers/
- https://opencode.ai/docs/models/
- https://opencode.ai/docs/claude-agent
- https://models.dev/
- https://opencode.ai/console/go
- https://learn.chatgpt.com/docs/pricing
- https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan

Bu referans sürüm, model kimliği ve varyantların canlı katalogdan doğrulanmasını gerektirir. Belirli bir bağlantı eklentisini zorunlu kılmaz.
