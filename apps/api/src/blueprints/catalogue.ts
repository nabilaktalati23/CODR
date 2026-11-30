/* The Blueprint catalogue (docs/decisions.md D-21): fixed SYSTEM templates, the same for every company, defined here and shipped with the
   application. There is deliberately NO table for them: a company can neither edit nor delete a template, and applying one to a project
   (D-22) COPIES it — the source below is deep-frozen, so nothing the application does can change it.
   Each text exists in Turkish and English; a company whose language is Arabic gets English until the copy is reviewed (D-09). */

export type Lang = 'tr' | 'en';
export type Area = 'fe' | 'be' | 'db' | 'ts';
export type Priority = 'low' | 'medium' | 'high';
type Text = Readonly<Record<Lang, string>>;

export type TemplateTask = { readonly key: string; readonly title: Text; readonly area: Area; readonly priority: Priority; readonly criteria: Text };
export type TemplateModule = { readonly key: string; readonly name: Text; readonly description: Text; readonly tasks: readonly TemplateTask[] };
export type Template = { readonly key: string; readonly name: Text; readonly description: Text; readonly modules: readonly TemplateModule[] };

const text = (tr: string, en: string): Text => ({ tr, en });
const task = (key: string, area: Area, priority: Priority, title: Text, criteria: Text): TemplateTask => ({ key, area, priority, title, criteria });
const mod = (key: string, name: Text, description: Text, tasks: TemplateTask[]): TemplateModule => ({ key, name, description, tasks });

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') for (const inner of Object.values(value)) freeze(inner);
  return Object.freeze(value);
}

const WEBSITE: Template = {
  key: 'website',
  name: text('Kurumsal web sitesi', 'Company website'),
  description: text('Tanıtım amaçlı, birkaç sayfalık bir kurumsal site: tasarım, sayfalar, SEO ve yayına alma.', 'A small marketing site: design, pages, SEO and launch.'),
  modules: [
    mod('design', text('Tasarım ve içerik', 'Design and content'), text('Sitenin yapısı, görsel dili ve içeriği.', 'The structure, look and content of the site.'), [
      task('structure', 'fe', 'high', text('Sayfa yapısı ve tel kafes (wireframe)', 'Page structure and wireframes'), text('Tüm sayfaların tel kafesi müşteri tarafından onaylandı.', 'Wireframes of every page are approved by the client.')),
      task('design-system', 'fe', 'medium', text('Tasarım sistemi ve bileşenler', 'Design system and components'), text('Renk, yazı tipi ve temel bileşenler tek bir yerde tanımlı.', 'Colours, type and base components are defined in one place.')),
      task('content', 'fe', 'medium', text('İçerik ve görsellerin hazırlanması', 'Preparing content and images'), text('Her sayfanın metni ve görselleri teslim edildi ve onaylandı.', 'Text and images of every page are delivered and approved.')),
    ]),
    mod('pages', text('Sayfalar', 'Pages'), text('Sitenin sayfalarının geliştirilmesi.', 'Building the pages of the site.'), [
      task('home', 'fe', 'high', text('Ana sayfa', 'Home page'), text('Ana sayfa tasarıma uygun ve mobilde düzgün görünüyor.', 'The home page matches the design and looks right on mobile.')),
      task('about', 'fe', 'medium', text('Hakkımızda ve hizmetler sayfaları', 'About and services pages'), text('Sayfalar içerikle dolu ve menüden erişilebilir.', 'Pages are filled with content and reachable from the menu.')),
      task('contact', 'be', 'medium', text('İletişim formu', 'Contact form'), text('Form gönderimi yöneticiye e-posta ile ulaşıyor; hatalı giriş açıklanıyor.', 'A submission reaches the owner by e-mail; invalid input is explained.')),
    ]),
    mod('seo', text('SEO ve performans', 'SEO and performance'), text('Arama motorları ve hız için hazırlık.', 'Preparing for search engines and speed.'), [
      task('meta', 'fe', 'medium', text('Meta etiketleri ve site haritası', 'Meta tags and sitemap'), text('Her sayfanın başlığı ve açıklaması var; site haritası yayında.', 'Every page has a title and description; the sitemap is live.')),
      task('speed', 'fe', 'medium', text('Görsel optimizasyonu ve hız', 'Image optimisation and speed'), text('Ana sayfa mobilde makul sürede açılıyor; büyük görseller küçültüldü.', 'The home page opens quickly on mobile; large images are reduced.')),
      task('a11y', 'ts', 'medium', text('Erişilebilirlik kontrolü', 'Accessibility check'), text('Klavye ile gezinme ve ekran okuyucu kontrolleri yapıldı.', 'Keyboard navigation and screen-reader checks were done.')),
    ]),
    mod('launch', text('Yayına alma', 'Launch'), text('Siteyi canlıya almak ve doğrulamak.', 'Taking the site live and verifying it.'), [
      task('hosting', 'be', 'high', text('Alan adı ve barındırma', 'Domain and hosting'), text('Site kendi alan adında ve HTTPS ile yayında.', 'The site is live on its own domain over HTTPS.')),
      task('cross-browser', 'ts', 'high', text('Çapraz tarayıcı ve mobil testi', 'Cross-browser and mobile testing'), text('Güncel tarayıcılarda ve telefonda sorunsuz çalıştığı doğrulandı.', 'Confirmed to work in current browsers and on phones.')),
      task('post-launch', 'ts', 'low', text('Yayın sonrası kontrol', 'Post-launch check'), text('Canlı sitede formlar ve bağlantılar tek tek denendi.', 'Forms and links were tried one by one on the live site.')),
    ]),
  ],
};

const ECOMMERCE: Template = {
  key: 'ecommerce',
  name: text('E-ticaret sitesi', 'E-commerce store'),
  description: text('Ürün kataloğu, sepet ve ödeme, sipariş yönetimi ve müşteri hesapları olan bir online mağaza.', 'An online store with a catalogue, cart and checkout, order management and customer accounts.'),
  modules: [
    mod('catalog', text('Ürün kataloğu', 'Product catalogue'), text('Ürünlerin tanımı, kategorileri ve vitrini.', 'Products, their categories and the storefront.'), [
      task('product-model', 'db', 'high', text('Ürün veri modeli', 'Product data model'), text('Ürün, varyant, fiyat ve stok alanları tanımlı ve geçiş betiği çalışıyor.', 'Product, variant, price and stock fields are defined and the migration runs.')),
      task('categories', 'be', 'medium', text('Kategori ve filtreleme', 'Categories and filtering'), text('Ürünler kategoriye ve fiyata göre süzülebiliyor.', 'Products can be filtered by category and price.')),
      task('product-pages', 'fe', 'high', text('Ürün liste ve detay sayfaları', 'Product list and detail pages'), text('Liste ve detay sayfaları tasarıma uygun ve mobilde kullanılabilir.', 'List and detail pages match the design and work on mobile.')),
    ]),
    mod('checkout', text('Sepet ve ödeme', 'Cart and checkout'), text('Alışveriş sepetinden ödemeye giden akış.', 'The flow from cart to payment.'), [
      task('cart', 'fe', 'high', text('Sepet', 'Shopping cart'), text('Ürün eklenip çıkarılabiliyor, toplam tutar doğru hesaplanıyor.', 'Items can be added and removed; the total is correct.')),
      task('payment', 'be', 'high', text('Ödeme sağlayıcısı entegrasyonu', 'Payment provider integration'), text('Test ortamında başarılı ve başarısız ödeme senaryoları çalışıyor.', 'Successful and failed payments both work in the test environment.')),
      task('order-mail', 'be', 'medium', text('Sipariş onay e-postası', 'Order confirmation e-mail'), text('Sipariş sonrası müşteriye özet içeren e-posta gidiyor.', 'The customer receives an e-mail summary after ordering.')),
    ]),
    mod('orders', text('Sipariş yönetimi', 'Order management'), text('Siparişlerin kaydı ve mağaza sahibinin ekranı.', 'Recording orders and the shop owner’s screen.'), [
      task('order-model', 'db', 'high', text('Sipariş modeli ve durumları', 'Order model and statuses'), text('Sipariş, kalem ve durum geçişleri tanımlı.', 'Orders, items and status transitions are defined.')),
      task('admin-orders', 'fe', 'medium', text('Yönetici sipariş ekranı', 'Admin order screen'), text('Siparişler listeleniyor, durumu değiştirilebiliyor.', 'Orders are listed and their status can be changed.')),
      task('stock', 'be', 'high', text('Stok güncelleme', 'Stock updates'), text('Her siparişte stok düşüyor; stok yetersizse sipariş reddediliyor.', 'Stock decreases with each order; an order is refused when stock is insufficient.')),
    ]),
    mod('accounts', text('Müşteri hesapları', 'Customer accounts'), text('Müşterilerin kayıt, giriş ve geçmişi.', 'Customer sign-up, sign-in and history.'), [
      task('auth', 'be', 'high', text('Kayıt ve giriş', 'Sign-up and sign-in'), text('Güvenli parola saklama ve oturum yönetimi çalışıyor.', 'Passwords are stored safely and sessions work.')),
      task('addresses', 'fe', 'medium', text('Adres defteri ve sipariş geçmişi', 'Address book and order history'), text('Müşteri adreslerini yönetebiliyor ve geçmiş siparişlerini görebiliyor.', 'Customers manage their addresses and see past orders.')),
      task('reset', 'be', 'medium', text('Parola sıfırlama', 'Password reset'), text('Tek kullanımlık bağlantıyla parola yenilenebiliyor.', 'A password can be renewed with a one-time link.')),
    ]),
    mod('launch', text('Test ve yayın', 'Testing and launch'), text('Mağazayı canlıya almadan önceki son kontroller.', 'Final checks before the store goes live.'), [
      task('e2e-checkout', 'ts', 'high', text('Ödeme akışı uçtan uca testi', 'End-to-end checkout test'), text('Sepetten sipariş onayına kadar tüm akış otomatik testle doğrulandı.', 'The whole flow from cart to confirmation is verified by an automated test.')),
      task('security', 'ts', 'high', text('Yük ve güvenlik kontrolü', 'Load and security check'), text('Temel güvenlik kontrolleri ve yük denemesi yapıldı, bulgular kapatıldı.', 'Basic security checks and a load trial were done; findings are closed.')),
      task('go-live', 'be', 'medium', text('Yayına alma ve izleme', 'Go-live and monitoring'), text('Mağaza canlıda; hata ve sipariş izleme açık.', 'The store is live with error and order monitoring on.')),
    ]),
  ],
};

const DASHBOARD: Template = {
  key: 'dashboard',
  name: text('Yönetim paneli', 'Admin dashboard'),
  description: text('Giriş ve yetkilendirme, veri katmanı ve grafik/tablo ekranları olan bir iç yönetim paneli.', 'An internal dashboard with sign-in and permissions, a data layer, and chart and table screens.'),
  modules: [
    mod('auth', text('Giriş ve yetkilendirme', 'Sign-in and permissions'), text('Kimin neyi görebileceği.', 'Who may see what.'), [
      task('login', 'be', 'high', text('Kullanıcı girişi', 'User sign-in'), text('Doğru bilgiyle giriş yapılıyor, yanlış bilgi açıklanıyor.', 'Sign-in works with correct details; wrong details are explained.')),
      task('roles', 'be', 'high', text('Rol ve yetki matrisi', 'Role and permission matrix'), text('Her rolün neyi görüp yapabileceği yazılı ve sunucuda uygulanıyor.', 'What each role can see and do is written down and enforced on the server.')),
      task('session', 'be', 'medium', text('Oturum güvenliği', 'Session security'), text('Oturumlar zaman aşımına uğruyor ve çıkışta sonlanıyor.', 'Sessions expire and end on sign-out.')),
    ]),
    mod('data', text('Veri katmanı', 'Data layer'), text('Verinin saklanması ve sunulması.', 'Storing and serving the data.'), [
      task('data-model', 'db', 'high', text('Veri modeli ve ilişkiler', 'Data model and relations'), text('Tablolar, ilişkiler ve dizinler tanımlı; geçiş betikleri çalışıyor.', 'Tables, relations and indexes are defined; migrations run.')),
      task('api', 'be', 'high', text('API uç noktaları', 'API endpoints'), text('Panelin ihtiyaç duyduğu tüm uç noktalar belgelenmiş ve test edilmiş.', 'Every endpoint the dashboard needs is documented and tested.')),
      task('seed', 'db', 'low', text('Örnek veri ve geçiş betikleri', 'Sample data and migration scripts'), text('Geliştirme için örnek veri tek komutla yükleniyor.', 'Sample data for development loads with one command.')),
    ]),
    mod('screens', text('Panel ekranları', 'Dashboard screens'), text('Kullanıcının gördüğü ekranlar.', 'The screens people use.'), [
      task('overview', 'fe', 'high', text('Genel bakış kartları ve grafikler', 'Overview cards and charts'), text('Ana göstergeler doğru veriyle ve boş/hata durumlarıyla gösteriliyor.', 'Key figures show correct data, with empty and error states.')),
      task('tables', 'fe', 'medium', text('Tablolar, filtreleme ve sayfalama', 'Tables, filtering and paging'), text('Tablolar sıralanabiliyor, süzülebiliyor ve sayfalanıyor.', 'Tables can be sorted, filtered and paged.')),
      task('export', 'be', 'low', text('Dışa aktarma', 'Export'), text('Süzülmüş liste CSV olarak indirilebiliyor.', 'A filtered list can be downloaded as CSV.')),
    ]),
    mod('quality', text('Kalite ve yayın', 'Quality and release'), text('Yayına çıkmadan önce doğrulama.', 'Verification before release.'), [
      task('a11y-responsive', 'ts', 'medium', text('Erişilebilirlik ve duyarlı tasarım testi', 'Accessibility and responsive test'), text('Klavye, ekran okuyucu ve küçük ekranlar kontrol edildi.', 'Keyboard, screen reader and small screens were checked.')),
      task('e2e', 'ts', 'high', text('Uçtan uca senaryo testleri', 'End-to-end scenario tests'), text('Ana kullanıcı senaryoları otomatik testle geçiyor.', 'The main user scenarios pass automated tests.')),
      task('deploy', 'be', 'medium', text('Dağıtım ve yedekleme', 'Deployment and backups'), text('Canlıya alma adımları yazılı; veritabanı yedekleri düzenli alınıyor.', 'Deployment steps are written down; database backups run regularly.')),
    ]),
  ],
};

/** The templates, in the order they are offered. Deep-frozen: nothing can change them. */
export const BLUEPRINTS: readonly Template[] = freeze([WEBSITE, ECOMMERCE, DASHBOARD]);

export const languageOf = (company: 'tr' | 'en' | 'ar'): Lang => (company === 'tr' ? 'tr' : 'en');
export const findBlueprint = (key: string): Template | undefined => BLUEPRINTS.find((b) => b.key === key);
export const taskCount = (template: Template): number => template.modules.reduce((n, m) => n + m.tasks.length, 0);

// ------------------------------------------------------------------------------------------------------------------------------
// The catalogue of SINGLE modules (docs/decisions.md D-24): every module of the three templates, offered one by one, plus a few more.
// Same rules as the templates: fixed system content, deep-frozen, copied (never shared) when a person adds one to a plan.
// ------------------------------------------------------------------------------------------------------------------------------
export type CatalogueModule = { readonly key: string; readonly group: Text; readonly module: TemplateModule };

const EXTRA: readonly TemplateModule[] = [
  mod('auth', text('Kimlik doğrulama', 'Authentication'), text('Kayıt, giriş ve oturum yönetimi.', 'Sign-up, sign-in and session handling.'), [
    task('login', 'be', 'high', text('Giriş ve oturum yönetimi', 'Sign-in and sessions'), text('Doğru bilgiyle giriş yapılıyor; oturumlar zaman aşımına uğruyor.', 'Sign-in works with correct details; sessions expire.')),
    task('reset', 'be', 'medium', text('Parola sıfırlama', 'Password reset'), text('Tek kullanımlık bağlantıyla parola yenilenebiliyor.', 'A password can be renewed with a one-time link.')),
    task('login-ui', 'fe', 'medium', text('Giriş ve kayıt ekranları', 'Sign-in and sign-up screens'), text('Ekranlar hataları açıklıyor ve klavyeyle kullanılabiliyor.', 'Screens explain errors and work with the keyboard.')),
  ]),
  mod('notifications', text('Bildirimler', 'Notifications'), text('E-posta ve uygulama içi bildirimler.', 'E-mail and in-app notifications.'), [
    task('mail', 'be', 'medium', text('E-posta bildirimleri', 'E-mail notifications'), text('Önemli olaylarda kullanıcıya e-posta gidiyor; gönderim hataları kaydediliyor.', 'Users get an e-mail on key events; delivery failures are logged.')),
    task('inapp', 'fe', 'medium', text('Uygulama içi bildirim listesi', 'In-app notification list'), text('Bildirimler listeleniyor ve okundu olarak işaretlenebiliyor.', 'Notifications are listed and can be marked as read.')),
    task('prefs', 'be', 'low', text('Bildirim tercihleri', 'Notification preferences'), text('Kullanıcı hangi bildirimleri alacağını seçebiliyor.', 'People can choose which notifications they receive.')),
  ]),
  mod('reports', text('Raporlar', 'Reports'), text('Verinin özetlenmesi ve dışa aktarılması.', 'Summarising and exporting data.'), [
    task('queries', 'db', 'medium', text('Rapor sorguları', 'Report queries'), text('Raporlar doğru toplamları veriyor ve makul sürede açılıyor.', 'Reports give correct totals and open in reasonable time.')),
    task('screen', 'fe', 'medium', text('Rapor ekranı ve filtreler', 'Report screen and filters'), text('Tarih ve kategori filtreleri çalışıyor.', 'Date and category filters work.')),
    task('export', 'be', 'low', text('CSV ve PDF dışa aktarma', 'CSV and PDF export'), text('Rapor dosya olarak indirilebiliyor.', 'The report can be downloaded as a file.')),
  ]),
  mod('uploads', text('Dosya yükleme', 'File uploads'), text('Dosyaların güvenle yüklenmesi ve saklanması.', 'Uploading and storing files safely.'), [
    task('upload-api', 'be', 'high', text('Yükleme uç noktası ve boyut/tür sınırları', 'Upload endpoint with size and type limits'), text('İzin verilmeyen tür veya büyük dosya reddediliyor.', 'Disallowed types and oversized files are refused.')),
    task('storage', 'be', 'medium', text('Dosya depolama ve erişim kontrolü', 'File storage and access control'), text('Dosyalara yalnızca yetkili kişiler erişebiliyor.', 'Only authorised people can open the files.')),
    task('upload-ui', 'fe', 'medium', text('Yükleme ekranı ve ilerleme göstergesi', 'Upload screen and progress'), text('Yükleme ilerlemesi ve hatalar kullanıcıya gösteriliyor.', 'Progress and errors are shown to the user.')),
  ]),
  mod('integrations', text('Dış API entegrasyonu', 'External API integration'), text('Başka bir hizmetle veri alışverişi.', 'Exchanging data with another service.'), [
    task('client', 'be', 'high', text('API istemcisi ve kimlik bilgileri', 'API client and credentials'), text('Kimlik bilgileri koda yazılmadan ortamdan okunuyor.', 'Credentials come from the environment, not from the code.')),
    task('errors', 'be', 'medium', text('Hata, zaman aşımı ve yeniden deneme', 'Errors, timeouts and retries'), text('Karşı taraf yanıt vermediğinde sistem düzgün davranıyor.', 'The system behaves when the other side does not answer.')),
    task('contract-tests', 'ts', 'medium', text('Entegrasyon testleri', 'Integration tests'), text('Başarılı ve başarısız yanıtlar otomatik testlerle doğrulandı.', 'Success and failure answers are checked by automated tests.')),
  ]),
  mod('deploy', text('Dağıtım ve izleme', 'Deployment and monitoring'), text('Uygulamanın canlıya alınması ve izlenmesi.', 'Taking the application live and watching it.'), [
    task('pipeline', 'be', 'high', text('Dağıtım hattı', 'Deployment pipeline'), text('Tek komut/akışla canlıya alma ve geri alma mümkün.', 'Going live and rolling back are possible in one step.')),
    task('monitoring', 'be', 'medium', text('Hata ve performans izleme', 'Error and performance monitoring'), text('Hatalar kaydediliyor ve uyarı üretiyor.', 'Errors are recorded and raise alerts.')),
    task('backups', 'db', 'high', text('Yedekleme ve geri yükleme denemesi', 'Backups and a restore drill'), text('Yedekten geri yükleme en az bir kez denendi.', 'Restoring from a backup was tried at least once.')),
  ]),
];

/** Every single module a person may add to a plan, in the order offered. Deep-frozen like the templates. */
export const MODULE_CATALOGUE: readonly CatalogueModule[] = freeze([
  ...BLUEPRINTS.flatMap((b) => b.modules.map((m) => ({ key: `${b.key}/${m.key}`, group: b.name, module: m }))),
  ...EXTRA.map((m) => ({ key: `extra/${m.key}`, group: text('Ek modüller', 'More modules'), module: m })),
]);
export const findCatalogueModule = (key: string): CatalogueModule | undefined => MODULE_CATALOGUE.find((m) => m.key === key);
