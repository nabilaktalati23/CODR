import { useState } from 'react';
import { AreaTag, AREAS } from '../components/AreaTag';
import { Avatar } from '../components/Avatar';
import { Badge } from '../components/Badge';
import { Button, ButtonLink } from '../components/Button';
import { Card } from '../components/Card';
import { Checkbox } from '../components/Checkbox';
import { Dialog } from '../components/Dialog';
import { Donut } from '../components/Donut';
import { Progress } from '../components/Progress';
import { SegmentBar } from '../components/SegmentBar';
import { Timeline } from '../components/Timeline';
import { Menu } from '../components/Menu';
import { ToastProvider, useToast } from '../components/Toast';
import { Tooltip } from '../components/Tooltip';
import { Drawer } from '../components/Drawer';
import { Combobox, type ComboboxOption } from '../components/Combobox';
import { FormField } from '../components/FormField';
import { Input, Textarea } from '../components/Input';
import LanguageSwitcher from '../components/LanguageSwitcher';
import { Pagination } from '../components/Pagination';
import { Select } from '../components/Select';
import { StatusBadge, TASK_STATUSES } from '../components/StatusBadge';
import { Table } from '../components/Table';
import { Tabs } from '../components/Tabs';
import { Toggle } from '../components/Toggle';
import styles from './PrimitivesPreview.module.css';

/* DEV ONLY (open http://localhost:5173/#primitives). Not product UI: it is not built into production and its labels are not translated.
   Every example carries data-case so the browser checks can find it. */
const CITIES: ComboboxOption[] = [
  { value: 'ist', label: 'İstanbul' },
  { value: 'ank', label: 'Ankara' },
  { value: 'izm', label: 'İzmir' },
  { value: 'bur', label: 'Bursa', disabled: true },
  { value: 'mug', label: 'Muğla' },
  { value: 'sis', label: 'Şişli' },
  { value: 'can', label: 'Çanakkale' },
  { value: 'esk', label: 'Eskişehir' },
  { value: 'kon', label: 'Konya' },
  { value: 'tra', label: 'Trabzon' },
];

const Arrow = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square">
    <path d="M5 12h14" />
    <path d="M13 6l6 6-6 6" />
  </svg>
);

function ToastDemo() {
  const toast = useToast();
  return (
    <div className={styles.row}>
      <Button variant="outline" data-case="t-ok" onClick={() => toast.show({ message: 'Görev kaydedildi', tone: 'ok' })}>Başarılı bildirim</Button>
      <Button variant="outline" data-case="t-bad" onClick={() => toast.show({ message: 'Kaydedilemedi: bağlantı yok', tone: 'bad' })}>Hata bildirimi</Button>
      <Button variant="outline" data-case="t-undo" onClick={() => toast.show({ message: 'Görev silindi', tone: 'warn', action: { label: 'Geri al', onClick: () => toast.show({ message: 'Geri alındı' }) } })}>Geri al’lı bildirim</Button>
    </div>
  );
}

export default function PrimitivesPreview() {
  const [busy, setBusy] = useState(false);
  const [city, setCity] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string | null>(null);
  const [modal, setModal] = useState<null | 'dialog' | 'alert' | 'drawer' | 'long'>(null);
  const [email, setEmail] = useState('ali@');
  const emailError = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? undefined : 'Geçerli bir e-posta adresi girin.';

  const save = () => {
    setBusy(true);
    window.setTimeout(() => setBusy(false), 1200);
  };

  return (
    <ToastProvider>
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>F3a — Buttons / Inputs / FormField (dev preview)</h1>
        <LanguageSwitcher />
      </header>

      <section aria-labelledby="p-buttons" data-section="buttons">
        <h2 id="p-buttons">Button</h2>
        <div className={styles.row}>
          <Button data-case="primary">Birincil</Button>
          <Button variant="outline" data-case="outline">
            Çerçeveli
          </Button>
          <Button variant="ghost" data-case="ghost">
            Hayalet
          </Button>
        </div>
        <div className={styles.row}>
          <Button size="lg" iconEnd={<Arrow />} data-case="primary-lg">
            Büyük birincil
          </Button>
          <Button size="lg" variant="outline" data-case="outline-lg">
            Büyük çerçeveli
          </Button>
        </div>
        <div className={styles.row}>
          <Button disabled data-case="primary-disabled">
            Pasif birincil
          </Button>
          <Button variant="outline" disabled data-case="outline-disabled">
            Pasif çerçeveli
          </Button>
          <Button variant="ghost" disabled data-case="ghost-disabled">
            Pasif hayalet
          </Button>
        </div>
        <div className={styles.row}>
          <Button loading data-case="primary-loading">
            Gönderiliyor…
          </Button>
          <Button variant="outline" loading data-case="outline-loading">
            Gönderiliyor…
          </Button>
          <Button loading={busy} onClick={save} data-case="live-loading">
            {busy ? 'Kaydediliyor…' : 'Kaydet (canlı)'}
          </Button>
        </div>
        <div className={styles.row}>
          <ButtonLink href="#primitives" data-case="link">
            Bağlantı düğmesi
          </ButtonLink>
          <ButtonLink href="#primitives" variant="outline" disabled data-case="link-disabled">
            Pasif bağlantı
          </ButtonLink>
        </div>
        <div className={styles.narrow}>
          <Button fullWidth data-case="full-width">
            Tam genişlik
          </Button>
        </div>
      </section>

      <section aria-labelledby="p-fields" data-section="fields">
        <h2 id="p-fields">Input / Textarea / FormField</h2>
        <div className={styles.grid}>
          <FormField label="Ad soyad" hint="Resmi adınız" required id="f-name">
            <Input autoComplete="name" data-case="name" />
          </FormField>
          <FormField label="E-posta" error={emailError} id="f-email">
            <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} data-case="email" />
          </FormField>
          <FormField label="Şirket" optional id="f-company">
            <Input autoComplete="organization" placeholder="ör. Atlas Yazılım" data-case="company" />
          </FormField>
          <FormField label="Salt okunur" id="f-ro">
            <Input readOnly value="Değiştirilemez" data-case="readonly" />
          </FormField>
          <FormField label="Pasif" id="f-disabled">
            <Input disabled value="Kapalı alan" data-case="disabled" />
          </FormField>
          <FormField label="Mesajınız" hint="En az 10 karakter" error="Mesaj çok kısa." id="f-msg">
            <Textarea data-case="textarea-error" defaultValue="kısa" />
          </FormField>
        </div>
      </section>

      <section aria-labelledby="p-choice" data-section="choice">
        <h2 id="p-choice">F3b — Select / Checkbox / Toggle / Combobox</h2>
        <div className={styles.grid}>
          <FormField label="Rol" hint="Yetkileri belirler" id="f-role">
            <Select defaultValue="" data-case="select">
              <option value="">Seçin</option>
              <option value="owner">Şirket sahibi</option>
              <option value="pm">Proje yöneticisi</option>
              <option value="dev">Geliştirici</option>
            </Select>
          </FormField>
          <FormField label="Rol (hatalı)" error="Bir rol seçin." id="f-role-err">
            <Select defaultValue="" data-case="select-error">
              <option value="">Seçin</option>
              <option value="owner">Şirket sahibi</option>
            </Select>
          </FormField>
          <FormField label="Rol (pasif)" id="f-role-dis">
            <Select defaultValue="dev" disabled data-case="select-disabled">
              <option value="dev">Geliştirici</option>
            </Select>
          </FormField>
        </div>
        <div className={styles.grid}>
          <div className={styles.stack}>
            <Checkbox label="Şartları okudum" data-case="check" />
            <Checkbox label="İşaretli" defaultChecked data-case="check-on" />
            <Checkbox label="Karışık durum" indeterminate data-case="check-mixed" />
            <Checkbox label="Pasif" disabled data-case="check-disabled" />
            <Checkbox label="Pasif işaretli" disabled defaultChecked data-case="check-disabled-on" />
            <Checkbox label="Kabul ediyorum" hint="Devam etmek için gerekli" error="Devam etmek için işaretleyin." data-case="check-error" />
          </div>
          <div className={styles.stack}>
            <Toggle label="E-posta bildirimleri" data-case="toggle" />
            <Toggle label="Otomatik kayıt" defaultChecked hint="Değişiklikler hemen uygulanır" data-case="toggle-on" />
            <Toggle label="Pasif" disabled data-case="toggle-disabled" />
            <Toggle label="Pasif açık" disabled defaultChecked data-case="toggle-disabled-on" />
            <Toggle label="Hatalı" error="Şu an değiştirilemez." data-case="toggle-error" />
          </div>
        </div>
        <div className={styles.grid}>
          <FormField label="Şehir" hint="Yazarak arayın" id="f-city">
            <Combobox options={CITIES} value={city} onChange={setCity} placeholder="Şehir seçin" name="sehir" data-case="combobox" />
          </FormField>
          <FormField label="Şehir (hatalı)" error="Bir şehir seçin." id="f-city-err">
            <Combobox options={CITIES} data-case="combobox-error" />
          </FormField>
          <FormField label="Şehir (pasif)" id="f-city-dis">
            <Combobox options={CITIES} defaultValue="ank" disabled data-case="combobox-disabled" />
          </FormField>
        </div>
        <p data-case="city-out">Seçilen: {city ?? '—'}</p>
      </section>
      <section aria-labelledby="p-badges" data-section="badges">
        <h2 id="p-badges">F3c — Badge / StatusBadge / AreaTag / Avatar</h2>
        <div className={styles.row} data-case="tones">
          <Badge>Nötr</Badge>
          <Badge tone="orange">Turuncu</Badge>
          <Badge tone="ok">Tamam</Badge>
          <Badge tone="warn">Uyarı</Badge>
          <Badge tone="bad">Hata</Badge>
          <Badge tone="info">Bilgi</Badge>
        </div>
        <div className={styles.row} data-case="statuses">
          {TASK_STATUSES.map((status) => (
            <StatusBadge key={status} status={status} />
          ))}
        </div>
        <div className={styles.row} data-case="areas">
          {AREAS.map((area) => (
            <AreaTag key={area} area={area} />
          ))}
        </div>
        <div className={styles.row} data-case="avatars">
          <Avatar name="Ayşe Tan" size="sm" />
          <Avatar name="Cem Yıldız" />
          <Avatar name="ilker ışık" size="lg" />
          <Avatar name="أحمد علي" />
          <Avatar name="Nur" />
          <Avatar name="" />
          <Avatar name="Foto Yok" src="/yok.png" />
          <span data-case="avatar-label"><Avatar name="Mehmet Kaya" decorative /> Mehmet Kaya</span>
        </div>
      </section>
      <section aria-labelledby="p-layout" data-section="layout">
        <h2 id="p-layout">F3d — Card / Tabs / Table / Pagination</h2>
        <div className={styles.row}>
          <Card title="Bütçe özeti" data-case="card">Sabit fiyat · 3 modül</Card>
          <Card title="Düz kart" plain data-case="card-plain">Gölgesiz</Card>
        </div>
        <div data-case="tabs">
          <Tabs
            aria-label="Proje"
            tabs={[
              { id: 'a', label: 'Genel', panel: <p>Genel içerik</p> },
              { id: 'b', label: 'Görevler', panel: <p>Görev içerik</p> },
              { id: 'c', label: 'Kapalı', panel: <p>Kapalı</p>, disabled: true },
              { id: 'd', label: 'Kasa', panel: <p>Kasa içerik</p> },
              { id: 'e', label: 'Değişiklik talepleri', panel: <p>Talepler</p> },
              { id: 'f', label: 'Sürümler', panel: <p>Sürümler</p> },
            ]}
          />
        </div>
        <div data-case="table">
          <Table caption="Görevler">
            <thead>
              <tr>
                <th scope="col">Görev</th>
                <th scope="col">Alan</th>
                <th scope="col">Durum</th>
                <th scope="col">Sorumlu</th>
                <th scope="col">Teslim tarihi</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Giriş ekranı</th>
                <td><AreaTag area="fe" /></td>
                <td><StatusBadge status="inReview" /></td>
                <td><Avatar name="Ayşe Tan" size="sm" /></td>
                <td>12.11.2026</td>
              </tr>
              <tr>
                <th scope="row">Kimlik doğrulama API</th>
                <td><AreaTag area="be" /></td>
                <td><StatusBadge status="inProgress" /></td>
                <td><Avatar name="Cem Yıldız" size="sm" /></td>
                <td>15.11.2026</td>
              </tr>
            </tbody>
          </Table>
        </div>
        <div data-case="pager"><Pagination page={page} pageCount={20} onPageChange={setPage} /></div>
        <p data-case="page-out">Sayfa: {page}</p>
      </section>
      <section aria-labelledby="p-modal" data-section="modal">
        <h2 id="p-modal">F3e1 — Dialog / Drawer</h2>
        <div className={styles.row}>
          <Button variant="outline" data-case="open-dialog" onClick={() => setModal('dialog')}>Diyalog aç</Button>
          <Button variant="outline" data-case="open-alert" onClick={() => setModal('alert')}>Onay diyaloğu aç</Button>
          <Button variant="outline" data-case="open-drawer" onClick={() => setModal('drawer')}>Çekmece aç</Button>
          <Button variant="outline" data-case="open-long" onClick={() => setModal('long')}>Uzun içerik aç</Button>
        </div>
        <Input aria-label="Arka plan alanı" data-case="bg-input" />
        <Dialog open={modal === 'dialog'} onClose={() => setModal(null)} title="Görevi taşı" description="Görev başka bir modüle taşınacak." footer={<><Button variant="ghost" onClick={() => setModal(null)}>Vazgeç</Button><Button onClick={() => setModal(null)}>Taşı</Button></>}>
          <FormField label="Modül"><Select><option>Giriş</option><option>Kasa</option></Select></FormField>
        </Dialog>
        <Dialog alert open={modal === 'alert'} onClose={() => setModal(null)} title="Sürümü onayla" description="Teslim hazırlığı tamamlandı; bu işlem geri alınamaz." footer={<><Button variant="outline" data-autofocus onClick={() => setModal(null)}>Vazgeç</Button><Button onClick={() => setModal(null)}>Onayla</Button></>} />
        <Drawer open={modal === 'drawer'} onClose={() => setModal(null)} title="Görev ayrıntısı" footer={<Button onClick={() => setModal(null)}>Kaydet</Button>}>
          <FormField label="Başlık"><Input defaultValue="Giriş ekranı" /></FormField>
        </Drawer>
        <Dialog open={modal === 'long'} onClose={() => setModal(null)} title="Uzun içerik" footer={<Button onClick={() => setModal(null)}>Tamam</Button>}>
          {Array.from({ length: 40 }, (_, n) => <p key={n} data-case="long-line">Satır {n + 1}: sabit fiyatlı projede kapsam değişikliği yazılı onay gerektirir.</p>)}
        </Dialog>
      </section>
      <section aria-labelledby="p-pop" data-section="pop">
        <h2 id="p-pop">F3e2 — Menu / Tooltip / Toast</h2>
        <div className={styles.row}>
          <div data-case="menu">
            <Menu
              label="İşlemler"
              items={[
                { id: 'edit', label: 'Düzenle', onSelect: () => setPicked('Düzenle') },
                { id: 'move', label: 'Taşı', onSelect: () => setPicked('Taşı') },
                { id: 'arch', label: 'Arşivle', onSelect: () => setPicked('Arşivle'), disabled: true },
                { id: 'del', label: 'Sil', onSelect: () => setPicked('Sil'), danger: true },
              ]}
            />
          </div>
          <div data-case="menu-end">
            <Menu align="end" label="Sağa hizalı" items={[{ id: 'a', label: 'Uzun bir menü satırı örneği', onSelect: () => setPicked('uzun') }]} />
          </div>
          <Tooltip content="Görevi arşive taşır; geri alınabilir.">
            <Button variant="outline" data-case="tip">İpucu olan düğme</Button>
          </Tooltip>
        </div>
        <p data-case="picked">Seçilen: {picked ?? '—'}</p>
        <ToastDemo />
      </section>
      <section aria-labelledby="p-charts" data-section="charts">
        <h2 id="p-charts">F3f — Progress / SegmentBar / Donut / Timeline</h2>
        <div className={styles.stack} data-case="progress">
          <Progress aria-label="Teslim hazırlığı" value={40} />
          <Progress aria-label="Tamamlandı" value={100} tone="ok" />
          <Progress aria-label="Riskli" value={15} tone="bad" />
          <Progress aria-label="Uyarı" value={65} tone="warn" />
          <Progress aria-label="Yükleniyor" />
        </div>
        <div data-case="segbar">
          <SegmentBar
            title="Görev durumları"
            segments={[
              { id: 'todo', label: 'Yapılacak', value: 6, tone: 'muted' },
              { id: 'doing', label: 'Devam Ediyor', value: 3, tone: 'info' },
              { id: 'review', label: 'İncelemede', value: 1, tone: 'orange' },
              { id: 'done', label: 'Tamamlandı', value: 12, tone: 'ok' },
            ]}
          />
        </div>
        <div className={styles.row}>
          <div data-case="donut">
            <Donut
              title="Alanlara göre görevler"
              segments={[
                { id: 'fe', label: 'Frontend', value: 14, tone: 'info' },
                { id: 'be', label: 'Backend', value: 9, tone: 'warn' },
                { id: 'db', label: 'Veritabanı', value: 5, tone: 'ok' },
                { id: 'ts', label: 'Test', value: 3, tone: 'bad' },
              ]}
            />
          </div>
          <div data-case="donut-empty">
            <Donut title="Boş" segments={[]} />
          </div>
        </div>
        <div data-case="timeline">
          <Timeline
            aria-label="Görev geçmişi"
            events={[
              { id: '1', title: 'Görev oluşturuldu', time: '10.11.2026 09:00', dateTime: '2026-11-10T09:00', description: 'Ayşe Tan tarafından' },
              { id: '2', title: 'İncelemeye gönderildi', time: '12.11.2026 14:30', state: 'current' },
              { id: '3', title: 'Yönetici onayı', state: 'upcoming' },
              { id: '4', title: 'Teslim hazırlığı', state: 'upcoming' },
            ]}
          />
        </div>
      </section>
    </div>
    </ToastProvider>
  );
}
