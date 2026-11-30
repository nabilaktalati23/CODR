import { escapeHtml, renderEmail } from './layout.js';
import { oneLine, type Mail } from './mailer.js';

/* The e-mails: activation, member invitation, password reset, each in three languages (the company's language). Every message goes out as HTML (layout.ts: one look
   for all of them) with its plain-text twin beside it. Rules: NEVER a password, only a one-time link that names its lifetime; in the text the link is always on its
   own line so mail clients make it clickable; Arabic lines of the text that contain digits are wrapped in RLI…PDI so the digits do not jump around in a right-to-left
   sentence (same rule as the web app); in the HTML every value a person typed is escaped and isolated with <bdi> for the same reason.
   Each sentence is written ONCE, with {name}-style places for the values, and both versions are made from it, so they can never say different things. */

export type Language = 'tr' | 'en' | 'ar';
// Built from code points (not typed as invisible characters in the source): RLI = right-to-left isolate, PDI = pop directional isolate.
const RLI = String.fromCodePoint(0x2067);
const PDI = String.fromCodePoint(0x2069);
const TAGLINE = 'Project Management, Built for Software Teams.';

type Parts = { name: string; link: string };
const clean = (value: string) => oneLine(value).slice(0, 120);
// Arabic counts after «لمدة»: 1 → ساعة واحدة, 2 → ساعتين, 3 to 10 → ساعات, 11 and more → ساعة.
const arabic = (count: number, one: string, two: string, few: string, many: string) => (count === 1 ? one : count === 2 ? two : count >= 3 && count <= 10 ? `${count} ${few}` : `${count} ${many}`);
const hours = (language: Language, count: number) => ({ tr: `${count} saat`, en: `${count} hour${count === 1 ? '' : 's'}`, ar: arabic(count, 'ساعة واحدة', 'ساعتين', 'ساعات', 'ساعة') })[language];
const minutes = (language: Language, count: number) => ({ tr: `${count} dakika`, en: `${count} minute${count === 1 ? '' : 's'}`, ar: arabic(count, 'دقيقة واحدة', 'دقيقتين', 'دقائق', 'دقيقة') })[language];
const rtl = (language: Language, line: string) => (language === 'ar' ? `${RLI}${line}${PDI}` : line);

/** What every message of a language says in the same words. */
type Common = { hello: string; valid: string; fallback: string; company: string; role: string; by: string; account: string };
const COMMON: Record<Language, Common> = {
  tr: { hello: 'Merhaba {name},', valid: 'Bağlantı {lifetime} geçerlidir ve yalnızca bir kez kullanılabilir.', fallback: 'Düğme çalışmazsa bu bağlantıyı tarayıcınıza kopyalayın:', company: 'Şirket', role: 'Rol', by: 'Davet eden', account: 'Hesap' },
  en: { hello: 'Hello {name},', valid: 'The link is valid for {lifetime} and can be used once.', fallback: 'If the button does not work, copy this link into your browser:', company: 'Company', role: 'Role', by: 'Invited by', account: 'Account' },
  ar: { hello: 'مرحبًا {name}،', valid: 'الرابط صالح لمدة {lifetime} ويُستعمل مرة واحدة فقط.', fallback: 'إذا لم يعمل الزر، يمكنك نسخ هذا الرابط ولصقه في المتصفح:', company: 'الشركة', role: 'الدور', by: 'تمت الدعوة بواسطة', account: 'الحساب' },
};

/** What one kind of message says: the subject (plain), a heading, the sentence, the button label and the «you can ignore it» line. */
type Copy = { subject: string; heading: string; body: string; button: string; safety: string };
const NO_PASSWORD_TR = 'Bu e-postayı beklemiyorsanız yok sayabilirsiniz. Size hiçbir parola göndermedik.';
const NO_PASSWORD_EN = 'If you did not expect this e-mail you can ignore it. We have not sent you any password.';
const NO_PASSWORD_AR = 'إن لم تكن تتوقع هذه الرسالة فتجاهلها. لم نرسل لك أي كلمة مرور.';

const ACTIVATION: Record<Language, Copy> = {
  tr: { subject: '{company} için CODR hesabınızı etkinleştirin', heading: 'Hesabınızı etkinleştirin', body: '{company} için CODR hesabınız oluşturuldu. Parolanızı belirleyip hesabı etkinleştirmek için aşağıdaki bağlantıyı kullanın.', button: 'Hesabı etkinleştir', safety: NO_PASSWORD_TR },
  en: { subject: 'Activate your CODR account for {company}', heading: 'Activate your account', body: 'An account for {company} has been created for you on CODR. Use the link below to choose your password and activate it.', button: 'Activate account', safety: NO_PASSWORD_EN },
  ar: { subject: 'فعّل حسابك في CODR لشركة {company}', heading: 'تفعيل حسابك', body: 'تم إنشاء حساب لك في CODR لشركة {company}. يمكنك اختيار كلمة المرور وتفعيل الحساب من خلال الرابط أدناه.', button: 'تفعيل الحساب', safety: NO_PASSWORD_AR },
};

const RESET: Record<Language, Copy> = {
  tr: { subject: 'CODR parola sıfırlama bağlantınız', heading: 'Parolanızı sıfırlayın', body: 'Hesabınız için parola sıfırlama istendi. Yeni bir parola belirlemek için aşağıdaki bağlantıyı kullanın.', button: 'Yeni parola belirle', safety: 'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; parolanız değişmedi.' },
  en: { subject: 'Your CODR password reset link', heading: 'Reset your password', body: 'A password reset was requested for your account. Use the link below to choose a new password.', button: 'Choose a new password', safety: 'If you did not ask for this, ignore this e-mail; your password has not changed.' },
  ar: { subject: 'رابط إعادة تعيين كلمة المرور في CODR', heading: 'إعادة تعيين كلمة المرور', body: 'طُلبت إعادة تعيين كلمة المرور لحسابك. يمكنك اختيار كلمة مرور جديدة من خلال الرابط أدناه.', button: 'اختيار كلمة مرور جديدة', safety: 'إن لم تطلب ذلك فتجاهل هذه الرسالة؛ لم تتغير كلمة مرورك.' },
};

const INVITATION: Record<Language, Copy> = {
  tr: { subject: '{company} ekibine davet edildiniz (CODR)', heading: '{company} ekibine katılın', body: '{inviter}, sizi CODR\'da {company} ekibine "{role}" olarak davet etti. Parolanızı belirleyip hesabı etkinleştirmek için aşağıdaki bağlantıyı kullanın.', button: 'Daveti kabul et', safety: NO_PASSWORD_TR },
  en: { subject: 'You have been invited to the {company} team on CODR', heading: 'Join {company} on CODR', body: '{inviter} has invited you to the {company} team on CODR as "{role}". Use the link below to choose your password and activate your account.', button: 'Accept invitation', safety: NO_PASSWORD_EN },
  ar: { subject: 'دُعيتَ إلى فريق {company} في CODR', heading: 'دعوة للانضمام إلى فريق {company}', body: 'دعاك {inviter} إلى فريق {company} في CODR بصفة "{role}". يمكنك اختيار كلمة المرور وتفعيل حسابك من خلال الرابط أدناه.', button: 'قبول الدعوة', safety: NO_PASSWORD_AR },
};

/** Puts the values into a sentence: «{name}» becomes the value. For HTML everything is escaped and each value is isolated with <bdi>, so a name typed in Latin letters cannot reorder an Arabic sentence. */
function fill(template: string, values: Record<string, string>, html: boolean): string {
  return template
    .split(/(\{\w+\})/)
    .map((part) => {
      const key = /^\{(\w+)\}$/.exec(part)?.[1];
      if (key === undefined) return html ? escapeHtml(part) : part;
      const value = values[key] ?? '';
      return html ? `<bdi>${escapeHtml(value)}</bdi>` : value;
    })
    .join('');
}

type Row = ['company' | 'role' | 'by' | 'account', string];

function compose(language: Language, to: string, copy: Copy, link: string, lifetime: string, values: Record<string, string>, rows: Row[]): Mail {
  const ui = COMMON[language];
  const all = { ...values, lifetime };
  const plain = (template: string) => fill(template, all, false);
  const html = (template: string) => fill(template, all, true);
  const subject = plain(copy.subject);
  const text = [rtl(language, plain(ui.hello)), '', rtl(language, plain(copy.body)), '', link, '', rtl(language, `${plain(ui.valid)} ${plain(copy.safety)}`)].join('\n');
  return {
    to,
    subject,
    text,
    html: renderEmail({
      language,
      rtl: language === 'ar',
      title: subject,
      preheader: plain(copy.body),
      heading: html(copy.heading),
      greeting: html(ui.hello),
      body: html(copy.body),
      valid: html(ui.valid),
      safety: html(copy.safety),
      rows: rows.map(([label, value]): [string, string] => [ui[label], value]),
      button: copy.button,
      link,
      fallback: ui.fallback,
      tagline: TAGLINE,
    }),
  };
}

export function activationMail(language: Language, to: string, input: Parts & { company: string; ttlHours: number }): Mail {
  const name = clean(input.name);
  const company = clean(input.company);
  return compose(language, to, ACTIVATION[language], input.link, hours(language, input.ttlHours), { name, company }, [['company', company], ['account', to]]);
}

export function resetMail(language: Language, to: string, input: Parts & { ttlMinutes: number }): Mail {
  return compose(language, to, RESET[language], input.link, minutes(language, input.ttlMinutes), { name: clean(input.name) }, [['account', to]]);
}

const ROLE = { pm: { tr: 'PM / Takım lideri', en: 'PM / team leader', ar: 'مدير مشروع / قائد فريق' }, developer: { tr: 'Geliştirici', en: 'Developer', ar: 'مطوّر' } } as const;

/** An Owner/Admin invites a PM or a developer. Same rules as every mail here: no password, one one-time link, its lifetime named. */
export function memberInviteMail(language: Language, to: string, input: Parts & { company: string; inviter: string; role: 'pm' | 'developer'; ttlHours: number }): Mail {
  const name = clean(input.name);
  const company = clean(input.company);
  const inviter = clean(input.inviter);
  const role = ROLE[input.role][language];
  return compose(language, to, INVITATION[language], input.link, hours(language, input.ttlHours), { name, company, inviter, role }, [['company', company], ['role', role], ['by', inviter]]);
}
