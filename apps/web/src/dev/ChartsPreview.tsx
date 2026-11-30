import { useState } from 'react';
import { Donut } from '../components/Donut';
import LanguageSwitcher from '../components/LanguageSwitcher';
import { Progress } from '../components/Progress';
import { SegmentBar, type Segment } from '../components/SegmentBar';
import { Table } from '../components/Table';
import { Timeline } from '../components/Timeline';
import { useT } from '../i18n';
import styles from './ChartsPreview.module.css';

/* DEV ONLY (open http://localhost:5173/#charts). A review page for F3f: realistic CODR data (a client-portal project split into
   Frontend / Backend / Database / Test), every state, a calculation check and a live contrast table. Labels of statuses and areas
   come from the app's own translations, so switching the language shows how the real product would read. */

const AREAS = [
  { id: 'fe', key: 'area.fe', done: 18, total: 25, tone: 'info' },
  { id: 'be', key: 'area.be', done: 9, total: 20, tone: 'warn' },
  { id: 'db', key: 'area.db', done: 12, total: 13, tone: 'ok' },
  { id: 'ts', key: 'area.ts', done: 2, total: 10, tone: 'bad' },
] as const;

/* ---- live contrast table: reads the real CSS variables, so it can never drift from tokens.css ---- */
function hex(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
function luminance(color: string): number {
  const n = (i: number) => {
    const v = parseInt(color.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * n(1) + 0.7152 * n(3) + 0.0722 * n(5);
}
function ratio(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const FILLS: Array<[label: string, token: string, used: boolean]> = [
  ['petrol', '--petrol', true],
  ['ok', '--ok', true],
  ['warn-text (used)', '--warn-text', true],
  ['warn (old fill)', '--warn', false],
  ['bad', '--bad', true],
  ['info', '--info', true],
  ['muted', '--muted', true],
  ['orange', '--orange', true],
];

function ContrastTable() {
  // Read once on first render: this page only exists in the browser (dev), and the token CSS is already loaded.
  const [rows] = useState(() => {
    const paper = hex('--paper');
    const concrete = hex('--concrete');
    return FILLS.map(([label, token, used]) => ({ label, used, paper: ratio(hex(token), paper), concrete: ratio(hex(token), concrete) }));
  });
  const verdict = (r: number) => (r >= 3 ? `${r.toFixed(2)} ✓` : `${r.toFixed(2)} ✗`);
  return (
    <Table caption="Kontrast: dolgu rengi ↔ zemin (WCAG 1.4.11: en az 3:1)">
      <thead>
        <tr>
          <th scope="col">Renk</th>
          <th scope="col">Beyaz kart</th>
          <th scope="col">Concrete iz</th>
          <th scope="col">Kullanılıyor</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} data-contrast={row.label}>
            <th scope="row">{row.label}</th>
            <td>{verdict(row.paper)}</td>
            <td>{verdict(row.concrete)}</td>
            <td>{row.used ? 'evet' : 'hayır — 3:1 altında olduğu için bırakıldı'}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export default function ChartsPreview() {
  const { t } = useT();
  const done = AREAS.reduce((sum, a) => sum + a.done, 0);
  const total = AREAS.reduce((sum, a) => sum + a.total, 0);

  const status: Segment[] = [
    { id: 'todo', label: t('status.todo'), value: 14, tone: 'muted' },
    { id: 'doing', label: t('status.inProgress'), value: 9, tone: 'info' },
    { id: 'review', label: t('status.inReview'), value: 4, tone: 'orange' },
    { id: 'done', label: t('status.done'), value: 41, tone: 'ok' },
  ];
  const openByArea: Segment[] = AREAS.map((a) => ({ id: a.id, label: t(a.key), value: a.total - a.done, tone: a.tone }));

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>F3f — Progress / SegmentBar / Donut / Timeline</h1>
          <p className={styles.note}>Müşteri Portalı projesi · örnek veri (dev önizleme)</p>
        </div>
        <LanguageSwitcher />
      </header>

      <section aria-labelledby="c-progress" data-section="progress">
        <h2 id="c-progress">Progress — alan bazlı ilerleme</h2>
        <div className={styles.areas} data-case="areas">
          {AREAS.map((a) => (
            <div key={a.id} className={styles.areaRow} data-area={a.id}>
              <span className={styles.areaName}>{t(a.key)}</span>
              <Progress aria-label={t(a.key)} value={a.done} max={a.total} tone={a.tone} />
              <span className={styles.count} data-case={`count-${a.id}`}>
                {a.done} / {a.total}
              </span>
            </div>
          ))}
          <div className={styles.areaRow} data-area="all">
            <strong className={styles.areaName}>Toplam</strong>
            <Progress aria-label="Toplam ilerleme" value={done} max={total} />
            <span className={styles.count}>
              {done} / {total}
            </span>
          </div>
        </div>

        <h3>Hesap kontrolü (beklenen = tamamlanan ÷ toplam, yuvarlanmış)</h3>
        <Table caption="Beklenen yüzde ↔ çubuğun gösterdiği">
          <thead>
            <tr>
              <th scope="col">Alan</th>
              <th scope="col">Tamamlanan / Toplam</th>
              <th scope="col">Beklenen</th>
            </tr>
          </thead>
          <tbody>
            {[...AREAS, { id: 'all', key: 'area.fe' as const, done, total, tone: 'info' as const }].map((a) => (
              <tr key={a.id} data-check={a.id}>
                <th scope="row">{a.id === 'all' ? 'Toplam' : t(a.key)}</th>
                <td>
                  {a.done} / {a.total}
                </td>
                <td data-expected>{Math.round((a.done / a.total) * 100)}</td>
              </tr>
            ))}
          </tbody>
        </Table>

        <h3>Durumlar ve uç değerler</h3>
        <div className={styles.stack} data-case="progress-states">
          <Progress aria-label="Sıfır" value={0} />
          <Progress aria-label="Yüzde yüz" value={100} tone="ok" />
          <Progress aria-label="Tek görev" value={1} max={200} tone="info" />
          <Progress aria-label="Veri hatası: 140 / 100" value={140} tone="bad" />
          <Progress aria-label="Veri hatası: eksi" value={-8} tone="bad" />
          <Progress aria-label="Yükleniyor (belirsiz)" />
          <Progress aria-label="Yüzdesiz" value={55} tone="warn" showValue={false} />
        </div>
      </section>

      <section aria-labelledby="c-seg" data-section="segbar">
        <h2 id="c-seg">SegmentBar — dağılım</h2>
        <div data-case="seg-status">
          <SegmentBar title="Görev durumları (68 görev)" segments={status} />
        </div>
        <div data-case="seg-area">
          <SegmentBar title="Açık görevler — alana göre" segments={openByArea} />
        </div>
        <div data-case="seg-tiny">
          <SegmentBar
            title="Çok küçük bir pay (1 / 400)"
            segments={[
              { id: 'a', label: t('status.done'), value: 399, tone: 'ok' },
              { id: 'b', label: t('status.inReview'), value: 1, tone: 'orange' },
            ]}
          />
        </div>
        <div data-case="seg-empty">
          <SegmentBar title="Boş (hiç görev yok)" segments={status.map((s) => ({ ...s, value: 0 }))} />
        </div>
        <div data-case="seg-long">
          <SegmentBar
            title="Uzun etiketler"
            segments={[
              { id: 'a', label: 'Müşteri onayı bekleyen değişiklik talepleri', value: 3, tone: 'warn' },
              { id: 'b', label: 'Yönetici incelemesinde olan teslim hazırlık maddeleri', value: 12, tone: 'info' },
            ]}
          />
        </div>
      </section>

      <section aria-labelledby="c-donut" data-section="donut">
        <h2 id="c-donut">Donut</h2>
        <div className={styles.row}>
          <div data-case="donut-area">
            <Donut title="Açık görevler — alana göre" segments={openByArea} />
          </div>
          <div data-case="donut-status">
            <Donut title="Görev durumları" segments={status} center={`${Math.round((41 / 68) * 100)}%`} />
          </div>
          <div data-case="donut-single">
            <Donut title="Tek parça" segments={[{ id: 'a', label: t('status.done'), value: 12, tone: 'ok' }]} />
          </div>
          <div data-case="donut-empty">
            <Donut title="Boş" segments={[]} />
          </div>
        </div>
      </section>

      <section aria-labelledby="c-tl" data-section="timeline">
        <h2 id="c-tl">Timeline</h2>
        <div className={styles.row}>
          <div data-case="tl-task" className={styles.col}>
            <h3>Görev yaşam döngüsü</h3>
            <Timeline
              aria-label="Görev geçmişi"
              events={[
                { id: '1', title: t('status.todo'), time: '03.11.2026 09:10', dateTime: '2026-11-03T09:10', description: 'Ayşe Tan tarafından oluşturuldu' },
                { id: '2', title: t('status.inProgress'), time: '05.11.2026 11:45', dateTime: '2026-11-05T11:45' },
                { id: '3', title: t('status.inReview'), time: '09.11.2026 16:20', dateTime: '2026-11-09T16:20', state: 'current', description: 'Yönetici onayı bekleniyor' },
                { id: '4', title: t('status.done'), state: 'upcoming' },
              ]}
            />
          </div>
          <div data-case="tl-release" className={styles.col}>
            <h3>Sürüm ve müşteri kararı (uzun metin)</h3>
            <Timeline
              aria-label="Sürüm akışı"
              events={[
                { id: '1', title: 'Teslim hazırlığı tamamlandı', time: '10.11.2026', description: 'Tüm zorunlu maddeler işaretlendi; test kanıtı eklendi.' },
                { id: '2', title: 'Sürüm 1.2.0 yayınlandı', time: '11.11.2026', description: 'Müşteri incelemesi için süreli bağlantı oluşturuldu; bağlantı 7 gün geçerli ve yalnızca bu sürümü gösterir.' },
                { id: '3', title: 'Müşteri kararı', state: 'current', description: 'Onay ya da değişiklik talebi bekleniyor.' },
                { id: '4', title: 'Proje Kasası’na kayıt', state: 'upcoming' },
              ]}
            />
          </div>
          <div data-case="tl-min" className={styles.col}>
            <h3>Tek adım</h3>
            <Timeline aria-label="Tek" events={[{ id: '1', title: 'Proje oluşturuldu', state: 'current' }]} />
          </div>
        </div>
      </section>

      <section aria-labelledby="c-contrast" data-section="contrast">
        <h2 id="c-contrast">Kontrast (canlı, tokens.css’ten okunur)</h2>
        <ContrastTable />
        <p className={styles.note}>
          Sarı dolgu (<code>--warn</code>) Concrete izde 3:1’in altında kaldığı için grafiklerde koyu tonu (<code>--warn-text</code>) kullanılır. Turuncu beyazda 3:1’in altındadır; bu
          yüzden hiçbir grafik yalnızca turuncuya dayanmaz — her parçanın adı, sayısı ve oranı yazıyla verilir.
        </p>
      </section>
    </div>
  );
}
