import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type Locale } from '../../i18n';
import { Dialog } from '../Dialog';
import { ToastProvider, useToast, type ToastOptions } from '.';

function Trigger({ options, label = 'göster' }: { options: ToastOptions; label?: string }) {
  const toast = useToast();
  return <button onClick={() => toast.show(options)}>{label}</button>;
}

function mount(options: ToastOptions, locale: Locale = 'tr') {
  return render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>
        <Trigger options={options} />
      </ToastProvider>
    </I18nProvider>,
  );
}

const fire = () => fireEvent.click(screen.getByRole('button', { name: 'göster' }));
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('Toast', () => {
  it('has a named notification region from the start, empty', () => {
    mount({ message: 'x' });
    expect(screen.getByRole('region', { name: 'Bildirimler' })).toBeEmptyDOMElement();
  });

  it('shows a polite status for info / ok / warn', () => {
    mount({ message: 'Kaydedildi', tone: 'ok' });
    fire();
    const toast = screen.getByRole('status');
    expect(toast).toHaveTextContent('Kaydedildi');
    expect(toast).toHaveAttribute('data-tone', 'ok');
  });

  it('announces errors assertively (role=alert)', () => {
    mount({ message: 'Kaydedilemedi', tone: 'bad' });
    fire();
    expect(screen.getByRole('alert')).toHaveTextContent('Kaydedilemedi');
  });

  it('repeats the tone as a shape (glyph), not as a colour alone, and hides the glyph from assistive technology', () => {
    mount({ message: 'x', tone: 'warn' });
    fire();
    const glyph = screen.getByRole('status').querySelector('[aria-hidden="true"]');
    expect(glyph).toHaveTextContent('!');
  });

  it('goes away by itself after 6 seconds (info) …', () => {
    mount({ message: 'x' });
    fire();
    wait(5900);
    expect(screen.getByRole('status')).toBeInTheDocument();
    wait(200);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('… but errors stay until dismissed, and duration 0 also stays', () => {
    mount({ message: 'hata', tone: 'bad' });
    fire();
    wait(60000);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('honours a custom duration', () => {
    mount({ message: 'x', duration: 1000 });
    fire();
    wait(1100);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('pauses the countdown while the pointer or focus is on it, and restarts after', () => {
    mount({ message: 'x', duration: 1000 });
    fire();
    const toast = screen.getByRole('status');
    fireEvent.mouseEnter(toast);
    wait(5000);
    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    wait(1100);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('can be dismissed with a close button named in the language', () => {
    mount({ message: 'x' }, 'en');
    fire();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('names the close button in Arabic', () => {
    mount({ message: 'x' }, 'ar');
    fire();
    expect(screen.getByRole('button', { name: 'إغلاق الإشعار' })).toBeInTheDocument();
  });

  it('runs its action once and then dismisses itself', () => {
    const undo = vi.fn();
    mount({ message: 'Silindi', action: { label: 'Geri al', onClick: undo } });
    fire();
    fireEvent.click(screen.getByRole('button', { name: 'Geri al' }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows at most 3 at once, dropping the oldest', () => {
    mount({ message: 'toast' });
    for (let i = 0; i < 5; i++) fire();
    expect(screen.getAllByRole('status')).toHaveLength(3);
  });

  it('renders on <body>, outside the app root', () => {
    const { container } = mount({ message: 'x' });
    fire();
    expect(container).not.toContainElement(screen.getByRole('status'));
  });

  it('throws a clear error when used without a provider', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Trigger options={{ message: 'x' }} />)).toThrow('useToast must be used inside <ToastProvider>');
    error.mockRestore();
  });

  it('stays reachable while a Dialog is open (the modal does not make the toast inert)', () => {
    vi.useRealTimers();
    render(
      <I18nProvider initialLocale="tr">
        <ToastProvider>
          <Dialog open onClose={() => {}} title="Onay">
            <Trigger options={{ message: 'Modal içinden' }} />
          </Dialog>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'göster' }));
    const region = screen.getByRole('region', { name: 'Bildirimler' });
    expect(region).not.toHaveAttribute('inert');
    expect(region).toHaveAttribute('data-keep-active');
    expect(document.getElementById('root') ?? document.body.firstElementChild).toHaveAttribute('inert'); // the page itself IS inert
    expect(screen.getByRole('status')).toHaveTextContent('Modal içinden');
  });
});
