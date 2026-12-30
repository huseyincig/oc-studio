# OC-Studio — Rol ve model profilleri

**Nihai revizyon: 30 Aralık 2026.** OpenCode V2: 2.7.0 (29 Aralık). Önceki raporun 15 abonelik profilini ve uygulama mantığını korur; atamaları güncel bağımsız benchmarklar, doğrudan models.dev sağlayıcı dosyaları, resmi Go kota tablosu ve gerçek OC-Studio rol tanımlarıyla yeniden değerlendirir. MiMo **hariçtir**. Yeni runtime, proxy, ücretli API, harici auth eklentisi veya repo değişikliği yoktur.

## Karar özeti

Mümkün olan en güçlü modeli her role vermek yerine, görev başarısı, kreatif kalite, görsel girdi, araç kullanımı, süre ve ortak abonelik kotasını birlikte değerlendir. **Dört abonelikli dengeli öneri:** Sonnet 5.6 direktör ve metin; Helium strateji; Neon sanat yönetimi; DeepSeek 1214 teknik motion; Astra bağımsız son QA. Ember düşük maliyetli alternatif ve Lab perspektifi; Sol güçlü teknik fallback; Opus bağımsız üst düzey denetim fallback. Bu sonuç genel zekâ tablosu değil, iş yüküne uygun bir başlangıç konfigürasyonudur. Üretim yoğunluğu ve gerçek çıktı değerlendirmesiyle değiştirilebilir.

Önemli değişiklikler:

- Terra artık varsayılan copywriter veya stratejist değildir. Sol/Astra ile aynı genel endekste ve kreatif ölçümde belirgin geride. Astra'nın max kreatif yazıda liderliği, medium/high'ın aynı dereceyi elde ettiğini **kanıtlamaz**; bu nedenle Sonnet medium ile desteklenir, Astra bütün metin çağrılarına max uygulanmaz.
- Hy4.1 Flash resmi Go tablosunda yeni sürüm olarak yer alıyor; models.dev route dosyası hâlâ `tencent/hy4-flash` olarak kayıtlı. Bu gerçek bir metadata farkıdır. Go aliası aynıdır ve iki eforla sınırlıdır. Eski Hy4 Flash'ın 22 AA puanı yeni sürüme atanamaz.
- DeepSeek 1214, Go'daki teknik chain ve multimodal görevler için Ember/Hy4.1'e göre daha doğrudan bağımsız kanıt taşır. Ember yazı/kreatif alternatifte daha iyi proxy ölçümleri ve düşük süre taşır.
- Opus 5.6 low = 59 AA puanı; Sonnet 5.6 max = 59. Bu, Opus'un düşük eforla da çok güçlü olduğunu gösterir; aynı skor aynı kreatif kalite anlamına gelmez.
- Gemini Carbon yazarlık tercihlerinde güçlü fakat Google AI Ultra native route dosyasında tek kısa prob yaklaşık 13 dakika sürmüştür. Bu tek ölçüm evrensel gecikme değildir; yüksek hacimde varsayılan role atamamak için somut risk işaretidir. Hydrogen'in yerine Helium kullanılır.
- Gemini profilleri, Google pilotunun kullanım koşulları/hesap uygunluğu geçerliyse uygulanır; ticari müşteri işi için izin kesinleşmeden Gemini içermeyen profil seçilir.

## 1. Resmî bağlantılar ve kota

| Abonelik | OpenCode native bağlantısı | Provider ID | Kota |
| --- | --- | --- | --- |
| OpenCode Go (10 USD/ay) | `/connect` → OpenCode → kendi hesabınla giriş | `opencode-go` | Ortak 5 saat, hafta ve ay |
| Claude Pro (20 USD/ay) | Claude Code → `claude auth login` → OpenCode `/connect` → Claude Agent | `claude-agent` | Claude/Claude Code ortak 5 saat ve hafta |
| ChatGPT Plus (20 USD/ay) | `/connect` → OpenAI → Sign in with ChatGPT | `openai` | Plus'ın 5 saatlik ve haftalık hakkı; ChatGPT/Codex paylaşımı dağıtımdaki plana bağlı |
| Google AI Ultra | `/connect` → Google AI Ultra plan → Sign in with Google (AI Ultra) | `google-ai-plan` | Üçüncü taraf uygulamalar için ayrı, tüm Gemini modellerine ortak aylık hak |

Ücretler standart bireysel ABD referans fiyatlarıdır (vergi, bölge, indirim hariç). Ultra için hesabındaki gerçek abonelik ücreti esas alınır.

**Bağlandıktan sonra `/models` ile erişilebilir modelleri kontrol et.** Dört bağlantı da OpenCode'un yerleşik yollarıdır; harici auth eklentisi kurma.

### Claude Agent

- OpenCode sunucusunun çalıştığı makinede Claude Code 2.1.248 veya daha yeni sürüm kurulu ve abonelik hesabıyla oturum açılmış olmalı. `claude` PATH üzerinden erişilebilir olmalı.
- `claude auth login` sonrasında OpenCode'da Claude Agent seç. Abonelik oturumunu kullan; Anthropic API key veya ücretli bulut kimlik bilgisi seçme.
- Native `claude-agent/sonnet`, `claude-agent/opus`, `claude-agent/haiku` aile alias'larıdır. Güncel Claude Code'da Sonnet ve Opus 5.6 varsayılanı çoğu abonelikte geçerli; gerçek sürüm hesabın kataloğundan doğrulanır.
- OpenCode ajan promptları, AGENTS.md, skill'ler, MCP, izinler, araçlar, compaction ve subagent akışı kullanılmaya devam eder. Claude Code'un kendi yerel skill/hook/config talimatları OC-Studio'ya taşınmaz; Claude Code sistem promptu ve OpenCode ajan talimatları birlikte kullanılır. HTTP plugin hook'ları Claude çağrılarında çalışmaz. Uzak workspace için native Claude Agent kısıtını gözet.
- İkinci yetkili Claude aboneliği varsa resmî yöntemle ayrı config dizininde giriş yapılabilir: Linux/macOS `CLAUDE_CONFIG_DIR="$HOME/.claude-2" claude auth login`; PowerShell `$env:CLAUDE_CONFIG_DIR = "$HOME\.claude-2"; claude auth login`. OpenCode'un `providers.claude-agent.settings.configDir` ayarına yetkili dizinlerin dizisi verilebilir (ör. `["~/.claude", "~/.claude-2"]`). Native kota geçişini OpenCode yönetir; yeni hesap yönetimi eklentisi yazma. Bu dosyanın uygulanması kullanıcının mevcut hesap ayarını değiştirmez.

### Google AI Ultra: önemli geçici durum

- 9 Aralık 2026'da başlayan resmî pilotun ilan edilmiş son günü **9 Ocak 2027**. Uzatılması veya kalıcı hâle gelmesi olasıdır, fakat 30 Aralık itibarıyla kesinleşmiş değildir. Sonrasında güncel duyuruyu kontrol et; bağlantı yoksa diğer aboneliklerle devam et.
- Kişisel uygun Ultra hesabıyla Google oturum açma ekranında OpenCode'u yetkilendir. API key gerekmez; Antigravity kimlik bilgisini üçüncü taraf eklenti üzerinden yeniden kullanma.
- Bu aylık hak Antigravity, Gemini uygulaması ve AI Studio haklarından ayrıdır; ancak OpenCode ve diğer katılımcı araçlar aynı üçüncü taraf havuzunu kullanır. Sabit istek sayısı varsayma. Kota aşılırsa ücretli API'ye veya Ultra API kredilerine kendiliğinden geçme.
- Güncel pilotta **Neon** ve **Helium** tercih edilir. Helium 18 Aralık'ta çıktı; OpenCode sürüm notlarında 2.6.5'ten itibaren Google plan oturumlarında high eforlu varsayılan olarak yer alır. Hydrogen ve Carbon erişimi de başlangıçta duyurulmuştur; Helium mevcutken Hydrogen'i ayrı rutin modele dönüştürme. Carbon'u sürekli pahalı düşünme görevlerinde kullanmak yerine Neon'u tercih et; Carbon'u yalnız kullanıcı özellikle seçerse ve katalogda bulunuyorsa değerlendir.
- **Kişisel/ticari kullanım çekincesi:** Google pilotu kişisel kullanım içindir; Google, iş/ticari kod için ücretli API yolunu belirtiyor. Ücretsiz hizmet veri koşulları kapsamında girdiler, araç çağrıları ve çıktılar model iyileştirmede ve insan incelemesinde kullanılabilir. İş/ticari kullanımın uygunluğu kesinleşmeden Gemini profillerini ticari müşteri işinde kullanma; gizli müşteri materyallerini bu bağlantıya gönderme. Ücretli API'siz çalışma için Gemini içermeyen eşdeğer profili seç. Bu sınırı diğer sağlayıcıların ilgili veri koşullarıyla karıştırma.

## 2. Profil seçimi ve uygulama

Aşağıdaki 15 profil dört sağlayıcının tüm boş olmayan kombinasyonlarıdır. `gemini` Google AI Ultra anlamına gelir, Google API key sağlayıcısı değildir.

| Profil | Abonelik kombinasyonu | Aylık ücret referansı |
| --- | --- | ---: |
| `go` | OpenCode Go | 10 USD |
| `claude` | Claude Pro | 20 USD |
| `openai` | ChatGPT Plus | 20 USD |
| `gemini` | Google AI Ultra | Ultra |
| `go-claude` | OpenCode Go + Claude Pro | 30 USD |
| `go-openai` | OpenCode Go + ChatGPT Plus | 30 USD |
| `go-gemini` | OpenCode Go + Google AI Ultra | 10 USD + Ultra |
| `claude-openai` | Claude Pro + ChatGPT Plus | 40 USD |
| `claude-gemini` | Claude Pro + Google AI Ultra | 20 USD + Ultra |
| `openai-gemini` | ChatGPT Plus + Google AI Ultra | 20 USD + Ultra |
| `go-claude-openai` | OpenCode Go + Claude Pro + ChatGPT Plus | 50 USD |
| `go-claude-gemini` | OpenCode Go + Claude Pro + Google AI Ultra | 30 USD + Ultra |
| `go-openai-gemini` | OpenCode Go + ChatGPT Plus + Google AI Ultra | 30 USD + Ultra |
| `claude-openai-gemini` | Claude Pro + ChatGPT Plus + Google AI Ultra | 40 USD + Ultra |
| `go-claude-openai-gemini` | OpenCode Go + Claude Pro + ChatGPT Plus + Google AI Ultra | 50 USD + Ultra |

Kullanıcı talimatı örnekleri: "Go + Claude + Gemini profilini uygula", "Sadece OpenAI kullan", "Dört abonelikli hibrit profili uygula".

### Direktörün uygulama talimatı

```text
oc_doctor_apply({ confirm: true, targets: ["oc-studio-models"], modelProfile: "<id>", overwriteModels: true })
```

1. Kullanıcının açık seçimiyle yalnız ilgili profili uygula; üretim sırasında bu referansı tekrar tekrar yükleme. Yerleşik bağlantıları ve canlı `/models` listesini doğrula. Bağlantı eksikse kullanıcıya kısa bilgi ver; ücretli anahtar ekleme, yeni abonelik satın alma veya kurulu bağlantıyı izinsiz değiştirme.
2. Model ID'leri aşağıdaki native biçimlerdir. Claude alias'larının gerçek model sürümünü, Go alias'larının güncel sürümünü ve tüm bağlantıların erişilebilir varyantlarını kontrol et. Modelin adı eşleşse bile yanlış credential veya ücretli route kullanma. Kullanıcının hesabına özel görünürlük doğrulanmadan modelin kullanılabilir olduğunu iddia etme.
3. Mevcut OC-Studio konfigürasyon mekanizmasıyla (yukarıdaki çağrı; proje kapsamı istenirse `scope: "project"`) `roles.<rol>.model`, `fallback.model`, `defaultEffort`, `variantsByEffort`, `fallback.variantsByEffort`, `global.creativeLab.models` ve `variantsByModel` alanlarını güncelle. Global efor ve kullanıcı tercihleri korunur. Profil dışında model bırakma; model değiştiğinde eski modele özgü varyant kalıntılarını temizle. Rol promptları, skill'ler, MCP, QA, donanım, recovery, izinler ve diğer ayarları değiştirme.
4. **Her rol için bir ana model ve bir fallback.** Hibritte farklı abonelik havuzu kullan; aynı sağlayıcıya ait alias'lar ayrı kota değildir. Tek sağlayıcılı profillerde aynı abonelikteki fallback model hatasına yardımcı olabilir ancak kota tamamen bittiyse çözüm değildir. Hedef yoksa tabloda belirtilen fallback'i doğrula. O da yoksa çalışan ayarı bozma; mevcut erişilebilir uygun profili kullanıcıya sun. Kendiliğinden ücretli API, ek kredi, ücretsiz contributor veya başka sağlayıcıya geçme.
5. Ana model, fallback ve Lab için adaptif eforu ayrı çözümle. Doğrudan görsel inceleme gerektiren görevlerde gerçek image input'u; video/ses için native entegrasyonun bunları gerçekten ilettiğini doğrula. Gerekirse mevcut sahne/kare ve transkript iş akışını kullan. Bir çıktıyı görmeden görsel QA geçmiş gibi sunma.
6. Etkin konfigürasyonu ve direktörün oturum modelini kontrol et. Aktif çalışmayı profil değişikliğiyle kesme; sonraki iş veya mevcut güvenli değişiklik noktasında uygula. Lab'ın dinamik koltukları ve turları değişmez; havuzdaki her model her turda çağrılmaz. Sonuçta profil, ana/fallback, Lab ve eksik erişimleri kısa özetle.

## 3. 15 profilin tamamı

### 3.1 `go`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `opencode-go/muse-ember-1.1` | `opencode-go/deepseek-v4.1-flash` |
| `brand-strategist` | `opencode-go/deepseek-v4.1-flash` | `opencode-go/muse-ember-1.1` |
| `copywriter` | `opencode-go/muse-ember-1.1` | `opencode-go/hy4-flash` |
| `art-director` | `opencode-go/deepseek-v4.1-flash` | `opencode-go/hy4-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `opencode-go/muse-ember-1.1` |
| `brand-guardian` | `opencode-go/muse-ember-1.1` | `opencode-go/deepseek-v4.1-flash` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `opencode-go/deepseek-v4.1-flash`, `opencode-go/hy4-flash`.

### 3.2 `claude`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `claude-agent/opus` |
| `brand-strategist` | `claude-agent/sonnet` | `claude-agent/opus` |
| `copywriter` | `claude-agent/sonnet` | `claude-agent/opus` |
| `art-director` | `claude-agent/sonnet` | `claude-agent/opus` |
| `motion-designer` | `claude-agent/sonnet` | `claude-agent/opus` |
| `brand-guardian` | `claude-agent/opus` | `claude-agent/sonnet` |

**Kreatif Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `claude-agent/haiku`.

### 3.3 `openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `openai/gpt-6.3-astra` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `openai/gpt-6.3-astra` |
| `copywriter` | `openai/gpt-6.3-astra` | `openai/gpt-6.2-sol` |
| `art-director` | `openai/gpt-6.3-astra` | `openai/gpt-6.2-sol` |
| `motion-designer` | `openai/gpt-6.2-sol` | `openai/gpt-6.3-astra` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `openai/gpt-6.2-sol` |

**Kreatif Lab:** `openai/gpt-6.3-astra`, `openai/gpt-6.2-sol`, `openai/gpt-6.1-terra`.

### 3.4 `gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `google-ai-plan/gemini-helium` | `google-ai-plan/gemini-4-neon` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `google-ai-plan/gemini-4-neon` |
| `copywriter` | `google-ai-plan/gemini-4-neon` | `google-ai-plan/gemini-helium` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `google-ai-plan/gemini-helium` |
| `motion-designer` | `google-ai-plan/gemini-helium` | `google-ai-plan/gemini-4-neon` |
| `brand-guardian` | `google-ai-plan/gemini-4-neon` | `google-ai-plan/gemini-helium` |

**Kreatif Lab:** `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.5 `go-claude`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `claude-agent/sonnet` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `claude-agent/sonnet` | `opencode-go/deepseek-v4.1-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `claude-agent/sonnet` |
| `brand-guardian` | `claude-agent/opus` | `opencode-go/deepseek-v4.1-flash` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `claude-agent/opus`, `opencode-go/deepseek-v4.1-flash`.

### 3.6 `go-openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `openai/gpt-6.3-astra` | `opencode-go/muse-ember-1.1` |
| `art-director` | `openai/gpt-6.3-astra` | `opencode-go/deepseek-v4.1-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `opencode-go/deepseek-v4.1-flash` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `openai/gpt-6.2-sol`, `openai/gpt-6.3-astra`, `opencode-go/deepseek-v4.1-flash`.

### 3.7 `go-gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `google-ai-plan/gemini-helium` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `google-ai-plan/gemini-4-neon` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `opencode-go/deepseek-v4.1-flash` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `google-ai-plan/gemini-helium` |
| `brand-guardian` | `google-ai-plan/gemini-4-neon` | `opencode-go/deepseek-v4.1-flash` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `google-ai-plan/gemini-helium`, `opencode-go/deepseek-v4.1-flash`, `google-ai-plan/gemini-4-neon`.

### 3.8 `claude-openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `openai/gpt-6.2-sol` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `claude-agent/sonnet` |
| `copywriter` | `claude-agent/sonnet` | `openai/gpt-6.3-astra` |
| `art-director` | `openai/gpt-6.3-astra` | `claude-agent/sonnet` |
| `motion-designer` | `openai/gpt-6.2-sol` | `claude-agent/sonnet` |
| `brand-guardian` | `claude-agent/opus` | `openai/gpt-6.3-astra` |

**Kreatif Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `openai/gpt-6.2-sol`, `openai/gpt-6.3-astra`.

### 3.9 `claude-gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `google-ai-plan/gemini-helium` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `claude-agent/sonnet` |
| `copywriter` | `claude-agent/sonnet` | `google-ai-plan/gemini-helium` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `claude-agent/sonnet` |
| `motion-designer` | `google-ai-plan/gemini-helium` | `claude-agent/opus` |
| `brand-guardian` | `claude-agent/opus` | `google-ai-plan/gemini-4-neon` |

**Kreatif Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.10 `openai-gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `google-ai-plan/gemini-helium` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `openai/gpt-6.2-sol` |
| `copywriter` | `openai/gpt-6.3-astra` | `google-ai-plan/gemini-helium` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `google-ai-plan/gemini-helium` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `google-ai-plan/gemini-4-neon` |

**Kreatif Lab:** `openai/gpt-6.3-astra`, `google-ai-plan/gemini-helium`, `openai/gpt-6.2-sol`, `google-ai-plan/gemini-4-neon`.

### 3.11 `go-claude-openai`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `openai/gpt-6.2-sol` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `openai/gpt-6.3-astra` | `claude-agent/sonnet` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `claude-agent/opus` | `openai/gpt-6.3-astra` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `openai/gpt-6.2-sol`, `openai/gpt-6.3-astra`.

### 3.12 `go-claude-gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `claude-agent/sonnet` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `google-ai-plan/gemini-helium` |
| `brand-guardian` | `claude-agent/opus` | `google-ai-plan/gemini-4-neon` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.13 `go-openai-gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `openai/gpt-6.2-sol` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `openai/gpt-6.3-astra` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `google-ai-plan/gemini-4-neon` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `openai/gpt-6.2-sol`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.14 `claude-openai-gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `google-ai-plan/gemini-helium` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `openai/gpt-6.2-sol` |
| `copywriter` | `claude-agent/sonnet` | `openai/gpt-6.3-astra` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `openai/gpt-6.2-sol` | `claude-agent/opus` |
| `brand-guardian` | `claude-agent/opus` | `openai/gpt-6.3-astra` |

**Kreatif Lab:** `claude-agent/sonnet`, `claude-agent/opus`, `google-ai-plan/gemini-helium`, `google-ai-plan/gemini-4-neon`.

### 3.15 `go-claude-openai-gemini`

| Rol | Ana model | Tek fallback |
| --- | --- | --- |
| `creative-director` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `brand-strategist` | `google-ai-plan/gemini-helium` | `opencode-go/deepseek-v4.1-flash` |
| `copywriter` | `claude-agent/sonnet` | `opencode-go/muse-ember-1.1` |
| `art-director` | `google-ai-plan/gemini-4-neon` | `openai/gpt-6.3-astra` |
| `motion-designer` | `opencode-go/deepseek-v4.1-flash` | `openai/gpt-6.2-sol` |
| `brand-guardian` | `openai/gpt-6.3-astra` | `claude-agent/opus` |

**Kreatif Lab:** `opencode-go/muse-ember-1.1`, `claude-agent/sonnet`, `openai/gpt-6.2-sol`, `google-ai-plan/gemini-4-neon`.

## 4. Models.dev V2 native rota ve varyant denetimi

30 Aralık'ta models.dev GitHub `dev` branch'indeki **sağlayıcıya özgü TOML dosyaları** doğrudan okundu. Üretici model kartı ile provider route kabiliyetleri ayrıdır. Varyant isimleri aşağıdaki tablodaki gibi katalogdan gelir; hesapta ve OpenCode'un seçtiği adapter'da doğrulanmadan kullanma. Low/Balanced/Deep OC-Studio'nun sınıflarıdır, native varyantlarla aynı şey değildir.

| Rota | Katalogda görülen eforlar | Low | Balanced | Deep |
| --- | --- | --- | --- | --- |
| `opencode-go/muse-ember-1.1` | minimal, low, medium, high, xhigh, max | `low` | `high` | `xhigh` |
| `opencode-go/deepseek-v4.1-flash` | low, high, max | `low` | `high` | `max` |
| `opencode-go/hy4-flash` | none, high | `none` | `high` | `high` |
| `claude-agent/sonnet` | Claude Code canlı liste; benchmarkta low, medium, high, xhigh, max | `low` | `medium` | `high` |
| `claude-agent/opus` | Claude Code canlı liste; benchmarkta low, medium, high, xhigh, max | `low` | `low` | `high` |
| `claude-agent/haiku` | Claude Code canlı liste; benchmarkta low, medium, high, xhigh, max | `low` | `medium` | `high` |
| `openai/gpt-6.3-astra` | low, medium, high, xhigh, max; Responses ayrıca disabled, Chat Completions max yok | `low` | `medium` | `high` |
| `openai/gpt-6.2-sol` | low, medium, high, xhigh, max; Chat Completions max yok | `low` | `medium` | `high` |
| `openai/gpt-6.1-terra` | none, low, medium, high, xhigh, max; Chat Completions max yok | `low` | `medium` | `high` |
| `openai/gpt-6-luna` | none, low, medium, high, xhigh, max; Chat Completions max yok | `none` | `low` | `medium` |
| `google-ai-plan/gemini-helium` | minimal, low, medium, high, xhigh; native default high | `low` | `high` | `xhigh` |
| `google-ai-plan/gemini-4-neon` | low, medium, high, xhigh; native default high | `low` | `medium` | `high` |
| `google-ai-plan/gemini-4-carbon` | low, medium, high | `low` | `medium` | `high` |

**Rol istisnaları:** Ember `copywriter` için `low` / `medium` / `high` kullan. Astra `copywriter` için `low` / `medium` / `high`; karmaşık kreatif final metni Deep'te `xhigh`'a yükseltilmesi ancak kullanıcı efor seçimine ve gerçek listeye bağlıdır. Opus için düşük eforu Balanced seçmek ölçülen AA 59/59 ve süre farkına dayanır, ancak kreatif yazı için `medium` (Arena 1505) kullanılabilir. Hy4.1'in Balanced ile Deep'i aynı olması normal (sadece iki seçenek). DeepSeek Go TOML'de low/high/max belirtiliyor fakat dosyanın kendi notunda Go anahtarıyla doğrudan test edilmediği belirtilmiş. Bu yüzden `none` veya `medium` uydurma. Go Ember provider dosyası video/mp4 girdisi bildirir; gerçek OpenCode medya aktarımı doğrulanmadan native video analizi iddia etme. OpenAI ChatGPT/Codex login, katalog API'sine göre daha dar giriş kotası kullanabilir; resmi provider dokümanında Astra/pre-GPT-6.1 272k ve diğer GPT-6.1+ 500k input cap açıklanıyor.

**Uygulama:** `roles.<id>.variantsByEffort`, `fallback.variantsByEffort` ve `global.creativeLab.variantsByModel` için aynı modelin ilgili efor eşleştirmesini yaz. Etkin model/provider ve seçilen `#variant` değerini canlı katalogdan kontrol et. Katalogda olmayan eforu eklemek hata verir. Kullanıcının mevcut auto/manuel efor seçimini koru. Modeller ve eforları eşleştir; başka mevcut işleyişi değiştirme. Efor değiştirme sorunluysa native varsayılan; yeni mekanizma yazma.

## 5. Bağımsız benchmark kanıt matrisi

### 5.1. Genel zekâ ve efor eğrisi — Artificial Analysis v5.1.1

Skorlar 30 Aralık'ta erişilen model sayfalarındandır. Farklı sürüm veya farklı harness verilerini bir skorda birleştirmedim. En iyi efor skorları tek başına günlük model seçimi değildir. `—` veri bulunmadı veya karşılaştırılabilir test yok demektir; sıfır değildir.

| Model | none / minimal | low | medium | high | xhigh | max | Kaynak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Claude Opus 5.6 | — | 59 | 59 | 61 | 62 | 65 | [AA-Opus] |
| Claude Sonnet 5.6 | — | 46 | 49 | 54 | 57 | 59 | [AA-Sonnet] |
| GPT-6.3 Astra | — | 39 | 54 | 58 | 59 | 61 | [AA-Astra] |
| GPT-6.2 Sol | — | 36 | 48 | 51 | 52 | 54 | [AA-Sol] |
| GPT-6.1 Terra | 28 (none) | 25 | 34 | 38 | 41 | 47 | [AA-Terra] |
| GPT-6 Luna | 9 (none) | 9 | 16 | 19 | 21 | 24 | [AA-Luna] |
| Gemini 4 Neon | — | 39 | 51 | 57 | 59 | — | [AA-Neon] |
| Gemini Helium | 21 (minimal) | 25 | 40 | 50 | 55 | — | [AA-Helium] |
| Claude Haiku 5.5 | — | 17 | 22 | 26 | 31 | 34 | [AA-Haiku] |
| DeepSeek V4.1 Flash 1214 | 25 | 35 | — | 37 | — | 40 | [AA-DeepSeek] |
| Muse Ember 1.1 | — | — | — | 34 | 36 | 37 | [AA-Ember] |
| Hy4.1 Flash | — | — | — | — | — | — | [AA-Tencent], [Go] |
| Hy4 Flash (eski 4.0; referans) | — | — | — | 22 (default) | — | — | [AA-Tencent] |

### 5.2. Üretimle ilişkili görev testleri

Gerçek terminal görevleri (Terminal-Bench 4.1), çok adımlı otomasyon (AutomationBench-AA v1.5), araştırma/bilgi işi (AA-Briefcase Elo), özgünlük ve görsel kod (AA-3D). Model sayfalarının en yüksek test edilen eforu; rutin eforun sonucu olarak **yorumlanmamalı**.

| Model / test eforu | Terminal-Bench % | Automation % | Briefcase Elo | AA-3D v2 | Kaynak |
| --- | ---: | ---: | ---: | ---: | --- |
| Opus 5.6 max | 73.7 | 91.8 | 1756 | — | [AA-Opus] |
| Sonnet 5.6 max | 62.6 | 83.4 | 1731 | 1259 | [AA-Sonnet] |
| Astra max | 66.2 | 82.4 | 1748 | 1360 | [AA-Astra] |
| Sol max | 60.1 | 68.9 | 1607 | 1281 | [AA-Sol] |
| Terra max | 56.6 | 64.0 | 1396 | — | [AA-Terra] |
| Neon xhigh | 65.2 | 89.3 | 1691 | 1219 | [AA-Neon] |
| Helium xhigh | 62.1 | 85.2 | — | — | [AA-Helium] |
| Haiku max | 34.3 | 45.9 | 1567 | 891 | [AA-Haiku] |
| DeepSeek 1214 max | 55.6 | 75.8 | 1631 | — | [AA-DeepSeek] |
| Ember max | 54.0 | 61.4 | 1567 | 1101 | [AA-Ember] |
| Hy4.1 flash | — | — | — | — | [Go], [Arena-Code] |

Kreatif işin her türünü tek endekse sıkıştırma. AA-3D kodla 3D sahne üretimi için ilgili bir proxy'dir, Instagram görsel tasarım puanı değildir. Agent Arena Coding Index, 28 Aralık (gerçek kullanıcı görevleri/harness farkları): Opus 5.6 high **1445**, Sonnet 5.6 max **1384**, Astra medium **1358**, Terra medium **1192**, DeepSeek 1214 max **1189**, Hy4.1 high **1117**, Ember max **1104**. Aynı sayfadaki medyan maliyetler sırasıyla yaklaşık 5.21, 4.73, 1.68, 0.27, 0.26, 0.12, 0.08 USD'dir; bunlar Go/Plus aboneliğindeki gerçek maliyet veya süre değildir. [Arena-Code]

Agent Arena **Task Outcome Coding** aynı 28 Aralık görüntüsünde DeepSeek 1214 max 1196, Hy4.1 high 1142, Ember max 1100; Astra medium 1410, Sonnet max 1417, Opus high 1539. Bu ayrı ölçüm, Teknik Motion rolünde DS'nin Go içinde en güçlü rutin üç adaydan biri olduğunu; Ember'ın teknik uzmanlıktan önce kreatif/koordinasyon işinde değerlendirilmesini destekler. [Arena-Outcome]

### 5.3. Metin, fikir ve marka dili

Arena Creative Writing 28 Aralık 2026: Astra max **1547** (tahmini sıralama 1–5; Carbon high ile aynı görüntülenen puan), Opus 5.6 medium **1505**, Helium xhigh **1504**, Sonnet 5.6 medium **1499**. Neon xhigh 5. sırada. Bu anonim ikili yanıt tercihlerine dayanır, reklam dönüşüm oranı veya Türkçe marka dili sınavı değildir. [Arena-Writing]

AA-PersonalityBench yüzdelik skorlarında ifade gücü (% sıralama) / hayal gücü: Sonnet max 90/96, Opus max 79/95, Astra max 36/93, Neon xhigh 90/78, Ember max 85/83, Sol max 37/54, DeepSeek max 42/23, Terra max 19/34. Bunlar tercihi anlamaya yarayan ayrı özelliklerdir, yazı kalitesinin mutlak ölçüsü değildir. Ember'ın ifade ve hayal gücü sinyali iyi, aynı testte genel/filler dil eğilimi de yüksek; kopya metin mutlaka gerçek brief/marka sesiyle değerlendirilmelidir. Astra'nın Arena yazı zaferine karşın ifade özelliği düşük olduğundan, Sonnet medium güçlü günlük metin seçimi olarak korunur. Açıkça bu sürüm/eforla ölçülmediği sürece kreatif yazı sırası başka varyanta taşınmaz.

### 5.4. Görsel, hareketli içerik ve onay

- Arena Multimodal Index: Astra max 1408, Astra medium 1338, DeepSeek 1214 max 1153 (28 Aralık). Bu görsel/doküman işlemlerini kapsar, piksel düzeyinde tasarım estetiği değildir. [Arena-Multimodal]
- Google Neon model kartı (üretici verisi): MKA 56.5%, LVBench 89.0%, Chartography 73.5%; karşılaştırma modeli Sol için 52.7%, 87.6%, 75.1%. Neon video referansının incelenmesinde güçlü aday; Sol bazı görsel bilgi görevlerinde üstündür. [Neon-Card]
- Helium'un Google testinde Hydrogen'e kıyasla default düşünmede >%40 daha az çıktı tokeni; xhigh Agent Arena Index 1284 vs 1265 ve medyan görev süresinde %43 düşüş raporlanmış. Bu üretici raporudur, Go benchmarklarıyla doğrudan aynı ölçüm değil. [Helium-Launch]
- Hy4.1 için Tencent tarafından raporlanan OSWorld 2.1 %74.9 ve WorkIndex yaklaşık 58.5 (bağımsız doğrulama aynı testte bulunamadı). Buna karşı bağımsız Arena Coding ve Task Outcome sayıları yukarıda mevcut. Görsel tasarım vaatlerini doğrulanmış reklam estetiği kabul etme. [Hy41]
- Factual QA için AA-Omniscience sonuçlarında doğruluk/non-hallucination çiftleri (en yüksek test eforu): Astra 65.37/36.00, Sonnet 71.60/65.38, Neon 60.47/85.58, DeepSeek 38.77/35.82, Ember 24.97/75.83. Daha az uydurma tek başına daha doğru yanıt değildir (bilmediğinde daha çok çekimser kalınabilir). Guardian gerçek kaynak ve final render üzerinden kontrol yapar; model puanı WCAG, platform kuralı veya reklam iddiasının bağımsız kanıtı sayılmaz. [AA-Astra], [AA-Sonnet], [AA-Neon], [AA-DeepSeek], [AA-Ember]

### 5.5. Hız, kota ve geniş aday elemesi

AA süreleri, tüm Intelligence Index görevlerinin ölçülmüş ağırlıklı ortalamasıdır; bir kreatif prompt'un saniyesi değildir. Sonnet: low 2.6, medium 3.4, high 5.9, xhigh 10.4, max 22.1 dakika. Opus: low 4.5, medium 4.9, max 27.2 dakika. Haiku: low 3.0, max 18.3 dakika. Sol max 9.2, Terra max 14.9, Astra max 16.0, Helium xhigh 12.8, Neon xhigh 23.1 dakika. Astra API ilk cevap tokeni low 1.97 s, medium 2.77 s, high 11.75 s, xhigh 39.67 s, max 145.95 s. [AA model sayfaları] Bu yüzden tüm rolleri Deep/max yapmak hem kotayı hem kullanıcı süresini kötüleştirir. Önceki gerçek Translarr hız testi (farklı iş yükü) Ember'ın avantajına işaret eder, ancak OC-Studio benchmarkı değildir.

**Go resmi Console 30 Aralık, model tek başına kullanılmış varsayım:**

| Aday | Go tahmini 5 saat | Go Plus tahmini 5 saat | Go/Plus aylık karşılık | Karar |
| --- | ---: | ---: | ---: | --- |
| Hy4.1 Flash | 60.700 | 121.000 | 100/200 USD | ekonomik görsel alternatif, yeni sürümün yerel çıktısı ayrıca değerlendirilmeli |
| DeepSeek V4.1 Flash 1214 | 43.300 | 86.700 | 100/200 USD | teknik araç ve motion ana aday |
| Ember 1.1 | 41.200 | 165.000 | 60/240 USD | kreatif metin, yönetim, düşük maliyetli Lab |
| SubQ Savant 1.4/1.5 | 14.000 | 56.100 | 60/240 USD | bölgesel ve daha düşük kullanım; kapsamlı OC-Studio kanıtı yok |
| GLM-5.3 | 2.640 | 5.280 | 200/400 USD | yüksek aylık karşılık, düşük tahmini sık çağrı; hepsine default değil |
| Kimi K3.2 Flash | 2.650 | 10.600 | 15/60 USD | Arena Coding max 1246 ile güçlü teknik aday; 5 saat tahmini DS'nin yaklaşık 1/16'sı |
| DeepSeek 1214 Fast | 4.300 | 17.200 | 20/80 USD | aynı temel sürüm, daha sıkı kota/yüksek fiyat; ayrı kota havuzu değil |
| DeepSeek V4 Pro | 1.040 | 4.180 | 15/60 USD | daha dar rutin kota |
| MiniMax M4 | 790 | 3.160 | 15/60 USD | güçlü, fakat yüksek hacim varsayılanı için daha dar kota |
| Gemini 4 Argon | 142 | 566 | 15/60 USD | Arena kreatif yazıda güçlü; Go rutin işlerde günlük hacim için dar kota |
| Claude Haiku 5.5 | 3.850 | 15.400 | 15/60 USD | Sonnet/Opus alternatifi değil, Go üçlüsünden daha düşük hak |
| GPT-6 Luna | 4.230 | 16.900 | 15/60 USD | AA max 24; ana rol için tercih edilmedi |

Go Console 34 model/ortak limit bildiriyor. Bu eleme tüm 34 modelin sentetik puanlarının yeniden üretilmesi değildir: yüksek hacimli ücretli Go profili için önceden seçilmiş güçlü kota üçlüsünü, daha güçlü olabilecek fakat kullanım hakkı daha dar mevcut adaylarla kontrol ettim. Kimi K3.2 Flash'ın teknik skoru DeepSeek'in önündedir; bu nedenle kalite-first ve az görevli özel kullanımda ciddi adaydır, ancak sabit profilin yüksek hacim varsayımıyla tercih edilmedi. 5 saatte 20%, hafta 50%, aylık ortak limit. Go/Go Plus kullanım tahminleri garanti değildir; güçlük, efor, bağlam ve cache etkiler. Use balance kapalı; free contributor veya ücretli API otomatik eklenmez. MiMo kesinlikle rol/fallback/Lab önerisi değildir. [Go-Console], [Go]

## 6. Rol bazlı gerekçeler ve seçim ilkeleri

| Rol | Öncelik | Tercih gerekçesi |
| --- | --- | --- |
| `creative-director` | 1. iş planlama ve araç/delegasyon, 2. kreatif sentez, 3. hız | Sonnet medium 49, güçlü anlatım/otomasyon; Sol medium 48, dengeli araç/teknik; Helium high 50; yalnız Go'da Ember high (34) hızlı koordinasyon ve fikir, DeepSeek high (37) zor görev fallback. |
| `brand-strategist` | Kaynaklı araştırma, rakip/kitle sentezi, iddia doğruluğu | Helium high veya Sol medium. Sonnet güçlü profesyonel görev; DS Go ana aday (Briefcase 1631, Ember 1567); araştırma iddiaları mutlaka kaynaklı. |
| `copywriter` | Özgünlük, marka sesi, kreatif metin, dil | Sonnet medium Arena 1499 ve güçlü ifade/hayal gücü. Astra max Arena lider; rutin medium/Deep high tercihi ayrı ölçüm gerektirir. Go-only Ember, Hy4.1 fallback; Gemini-only Neon/Helium. |
| `art-director` | Görsel referans, ürün yerleşimi, tasarım dili, tutarlılık | Neon görsel/uzun video ve yüksek otomasyon; Astra multimodal puanı, AA-3D lider aday; Claude-only Sonnet/Opus; Go-only DS 1214 multimodal istatistiği, Hy4.1 ekonomik alternatif. |
| `motion-designer` | Storyboard, sahne ritmi, FFmpeg/MCP ve teknik üretim | Sol ve DS teknik üretimde etkin; gerektiğinde Helium/Opus. Neon özellikle görsel/video referans incelemesi için; tüm videoları uzun bağlamla inceleme mecburiyeti yok, mevcut shot/keyframe akışı korunur. |
| `brand-guardian` | Ayrı eleştiri, iddia/erişilebilirlik/ölçü, render QA | Opus, Astra, Neon güçlü ama farklı hata profilleri. Go-only Ember çekimserlik ve ayrı bakış; DS teknik fallback. Görsel/ölçü/ses doğrulamasını otomatik çıktıyla kontrol et. |

**Kota dağılımı bilinçli:** Go yalnızken iki zıt özelliği bir araya getir; Claude + OpenAI varsa metin Sonnet/Astra, teknik Sol, QA Opus/Astra; Gemini dahilse Neon görsel, Helium araştırma, Go DS teknik. Sol/Astra/Opus premium modelleri bütün küçük araç çağrılarında max kullanma. Öneri sabit tek ana/fallback kuralına bağlıdır; runtime'da üçüncü fallback yok. Lab aynı model listelerini yeniden çağırmak yerine izole perspektiflerden seçer; yüksek efor yalnız gerekçeli derin görev. Haiku yalnız Claude-only Lab'da hafif farklı perspektif; Luna düşük genel ve kreatif ölçümleri nedeniyle nihai Lab'dan çıkarıldı, Terra yalnız OpenAI-only Lab'da üçüncü perspektif. Carbon'un mevcut Ultra plan TOML'i low/medium/high bildiriyor; tek kısa route probunda ~13 dakika (1 Aralık); varsayılan role alınmadı. Fable plan dışı ek kullanım kredisi gerektiriyorsa kullanma.

## 7. Doğrudan proje ve kaynak kanıtı

OC-Studio main dalından doğrudan okunan dosyalar (blob SHA):

- [default-roles.ts](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/default-roles.ts) — `d2ddd942ecb6dae06c9f4847d0a8c651a42b6da0`: altı rol, gerçek görev tanımları, skill ilişkileri.
- [oc-studio.opencode-go.json](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/examples/oc-studio.opencode-go.json) — `16e458f12d76ef26bfa3150d69f1ad54c79ea690`: `variantsByEffort`, tek fallback, Lab `variantsByModel`.
- [creative-lab-config.ts](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/creative-lab-config.ts) — `5043afe4518fb1e94f4c7f6d3ea993492cb67cea`.
- [config.ts](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/src/config.ts) — `be35e0bc765f3b3a25497748e0296f21e48453a1`.

**models.dev (route'a özgü kaynaklar, erişim 30.12):**

- [opencode-go/models/muse-ember-1.1.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/opencode-go/models/muse-ember-1.1.toml) — blob `c3f309ff7e93a4453601c40be904adfb590cf20d`.
- [opencode-go/models/deepseek-v4.1-flash.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/opencode-go/models/deepseek-v4.1-flash.toml) — blob `31fd46525215d7bcb46180b00cad729b3407b128`.
- [opencode-go/models/hy4-flash.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/opencode-go/models/hy4-flash.toml) — blob `79799ced6b7be3edffdf4b72bcceab887cd93d1d`.
- [openai/models/gpt-6.3-astra.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6.3-astra.toml) — blob `b88f6250e8fd5c6c68bd1e75cf9f169b4d18bc30`.
- [openai/models/gpt-6.2-sol.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6.2-sol.toml) — blob `1ddc02d5c7e6fbd1f58bfd2157a2fcf54da845f4`.
- [openai/models/gpt-6.1-terra.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6.1-terra.toml) — blob `2a5f33f7ab811cef7518fe6d8592417522b4b172`.
- [openai/models/gpt-6-luna.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/openai/models/gpt-6-luna.toml) — blob `04a97bd062501f5e163544cb5432e261e230293c`.
- [google-ai-plan/models/gemini-helium.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/google-ai-plan/models/gemini-helium.toml) — blob `e6e656660ba93f4ed32397781113ec95eabc82f6`.
- [google-ai-plan/models/gemini-4-neon.toml](https://github.com/anomalyco/models.dev/blob/dev/providers/google-ai-plan/models/gemini-4-neon.toml) — blob `2bc0106c3e8acdd167bf327a47b408212c2cbc8b`.
- [google-ai-plan Carbon](https://github.com/anomalyco/models.dev/blob/dev/providers/google-ai-plan/models/gemini-4-carbon.toml) — blob `5319896a6f6eec95020ad7bb9bcb86e564147c1c`.
- [OpenCode Go provider kataloğu](https://models.dev/providers/opencode-go/)
- [OpenCode model/variant dokümanı](https://opencode.ai/docs/models)
- [Claude Agent canlı alias ve efor](https://opencode.ai/docs/claude-agent)
- [OpenCode providers ve bağlam sınırları](https://opencode.ai/docs/providers/)
- [OpenCode v2.7.0](https://github.com/anomalyco/opencode/releases/tag/v2.7.0)

**Benchmarklar (erişim 30.12, Arena snapshot 28.12):**

- [AA-Opus]: https://artificialanalysis.ai/models/claude-opus-5-6
- [AA-Sonnet]: https://artificialanalysis.ai/models/claude-sonnet-5-6
- [AA-Haiku]: https://artificialanalysis.ai/models/claude-haiku-5-5
- [AA-Astra]: https://artificialanalysis.ai/models/gpt-6-3-astra/
- [AA-Sol]: https://artificialanalysis.ai/models/gpt-6-2-sol
- [AA-Terra]: https://artificialanalysis.ai/models/gpt-6-1-terra/
- [AA-Luna]: https://artificialanalysis.ai/models/gpt-6-luna/
- [AA-Neon]: https://artificialanalysis.ai/models/gemini-4-neon
- [AA-Helium]: https://artificialanalysis.ai/models/gemini-helium
- [AA-Ember]: https://artificialanalysis.ai/models/muse-ember-1-1
- [AA-DeepSeek]: https://artificialanalysis.ai/models/deepseek-v4-1-flash
- [AA-Tencent]: https://artificialanalysis.ai/models/creators/tencent
- AA efor karşılaştırması: https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6
- [Arena-Code]: https://arena.ai/leaderboard/agent/code?license=open-source
- [Arena-Outcome]: https://arena.ai/leaderboard/agent/task-feedback?category=code
- [Arena-Writing]: https://arena.ai/leaderboard/chat/text/creative-writing?rankBy=labs
- [Arena-Multimodal]: https://arena.ai/leaderboard/agent/multimodal
- [Neon-Card]: https://deepmind.google/models/model-cards/gemini-4-neon/
- [Helium-Launch]: https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-helium/
- [Hy41]: https://aifirstlook.com/hy4-1-flash/ (üretici skorlarının bağımsız karşılaştırmasının bulunmadığını açıkça belirtir)
- [Go-Console]: https://opencode.ai/console/go
- [Go]: https://opencode.ai/docs/console/go
- [Go public model list]: https://opencode.ai/inference/go/v1/models

**Abonelik ve native erişim kaynakları:**

- https://code.claude.com/docs/en/changelog
- https://support.claude.com/en/articles/8325606-what-is-the-pro-plan
- https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan
- https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits
- https://help.openai.com/en/articles/20001516-managing-usage-with-gpt-6-astra-in-chatgpt-and-codex
- https://help.openai.com/en/articles/20001275-agentic-tools-in-chatgpt
- https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/
- https://ai.dev/ultra

## 8. Son doğrulama ve sınır

15 profil / 90 rol ataması kontrol edildi; her satırda iki farklı model, hibritlerde iki farklı provider; bütün model ID'leri seçilen abonelikle uyumlu; MiMo aktif konfigürasyona dahil değildir. 9 gerçek provider TOML dosyası + Carbon ve 4 OC-Studio kaynak dosyası okundu. Model isimleri, efor seçenekleri, quota ve benchmarklar farklı kanıt türü olarak ayrı tutuldu. Önceki dokümandan abonelik/uygulama bölümleri ve koşullar korundu; canlı hesap erişimi, gerçek plan kota tüketimi veya OC-Studio ile aynı brief'in uçtan uca üretim testi gerçekleştirilmedi. Bu eksiklik benchmarkların uydurulması veya ek iş talebi anlamına gelmez; sonuç mevcut doğrulanabilir verilerle güçlü bir **uygulanabilir başlangıç önerisi** olarak kesinleştirilmiştir. Her hesap bağlandıktan sonra etkin model ve variant bilgisinin doğrulanması gerekir. Özellikle Hy4.1 model güncellemesi ve Gemini pilot durumu değişebilir. Kullanıcının tek ana/tek fallback ve yerel üretim prensipleri değişmez.
