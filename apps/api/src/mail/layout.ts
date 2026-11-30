/* The HTML that every e-mail shares (invitation, activation, password reset): one look, three languages. A dark page, a charcoal card, a petrol band with the CODR
   mark and an orange accent, one orange button, and the same link again as text for clients that do not show buttons.

   Built for the clients that matter and for the oldest of them: nested tables with inline styles, a bgcolor attribute next to every background (Gmail and some dark
   modes drop CSS backgrounds), one media query for phones (stacked rows, full-width button), no image, no web font, no script, no external file. The only address in the
   message is the one-time link. Outlook for Windows draws with Word, which ignores max-width, border-radius and padding on links: a conditional ghost table (only
   Outlook sees it) fixes the card at 560 px and gives the long link a fixed column, rows and tiles carry exact line heights, and corners simply stay square.
   Colours: CODR's own palette (apps/web/src/styles/tokens.css: ink, petrol, orange) and the charcoal of the card; every text colour is at least 4.5:1 on its background.

   Escaping: the fields typed `Html` are HTML already, escaped by the caller (templates.ts, `fill`); everything else is escaped here. */

/** A string that is already HTML. */
type Html = string;

export type EmailParts = {
  language: string;
  rtl: boolean;
  /** Plain text: the subject. */
  title: string;
  /** Plain text: the line a mail client shows next to the subject. */
  preheader: string;
  heading: Html;
  greeting: Html;
  body: Html;
  /** How long the link lives and that it works once. */
  valid: Html;
  /** «If you did not expect this…» */
  safety: Html;
  /** Label and value of the small details box (company, role, who invited you, account). */
  rows: Array<[label: string, value: string]>;
  button: string;
  link: string;
  fallback: string;
  tagline: string;
};

export const escapeHtml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const FONT = "'Segoe UI',Tahoma,'Noto Sans Arabic',Arial,Helvetica,sans-serif";
const COLOR = { page: '#12171B', card: '#1D2529', box: '#151C20', line: '#2A3236', text: '#F2F4F3', soft: '#C9D2CE', muted: '#98A6A1', petrol: '#0E3B3F', petrolLine: '#17505A', orange: '#FF6A13', link: '#FF9A5C', ink: '#12171B', tile: '#F8F9F7' };
const PHONE = '@media (max-width:480px){.px{padding-left:22px!important;padding-right:22px!important}.band{padding-left:10px!important;padding-right:10px!important}.wrap{padding:14px 8px!important}.btn-wrap{width:100%!important}.btn-a{padding-left:12px!important;padding-right:12px!important}.stack{display:block!important;width:100%!important;box-sizing:border-box!important}.label{padding-bottom:0!important}}';

const MSO_CARD = 560; // Outlook ignores max-width: its ghost table gives the card this width
const MSO_TEXT = MSO_CARD - 2 - 2 * 36; // the room inside the card's border and side padding: Word breaks a word that is longer than a fixed column instead of widening it
const mso = (html: string) => `<!--[if mso]>${html}<![endif]-->`;

/* The CODR mark as the web app draws it (apps/web/src/app/ui/Logo.module.css, tone «dark» = on a petrol surface): four square tiles, C O D R, the second one orange.
   Cells, not an image: nothing to block, nothing to download, and square in every client. cellspacing is the 3 px gap (honoured everywhere, Outlook included). */
const tile = (letter: string, background: string, color: string) =>
  `<td width="40" height="40" align="center" valign="middle" bgcolor="${background}" style="width:40px;height:40px;background-color:${background};font-family:${FONT};font-size:24px;line-height:40px;mso-line-height-rule:exactly;font-weight:700;color:${color};">${letter}</td>`;
const LOGO = `<table role="img" aria-label="CODR" lang="en" dir="ltr" align="center" cellpadding="0" cellspacing="3" border="0"><tr>${tile('C', COLOR.tile, COLOR.petrol)}${tile('O', COLOR.orange, COLOR.ink)}${tile('D', COLOR.tile, COLOR.petrol)}${tile('R', COLOR.tile, COLOR.petrol)}</tr></table>`;

export function renderEmail(parts: EmailParts): string {
  const dir = parts.rtl ? 'rtl' : 'ltr';
  const start = parts.rtl ? 'right' : 'left';
  const link = escapeHtml(parts.link);
  const rows = parts.rows
    .map(
      ([label, value]) =>
        `<tr><td class="stack label" width="36%" valign="top" style="width:36%;padding:7px 16px;font-family:${FONT};font-size:13px;line-height:1.6;color:${COLOR.muted};text-align:${start};">${escapeHtml(label)}</td>` +
        `<td class="stack" width="64%" valign="top" style="width:64%;padding:7px 16px;font-family:${FONT};font-size:15px;line-height:1.5;color:${COLOR.text};text-align:${start};word-break:break-word;"><bdi>${escapeHtml(value)}</bdi></td></tr>`,
    )
    .join('');
  return [
    '<!doctype html>',
    `<html lang="${parts.language}" dir="${dir}" xmlns:o="urn:schemas-microsoft-com:office:office"><head>`,
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="X-UA-Compatible" content="IE=edge">',
    '<meta name="x-apple-disable-message-reformatting"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no"><meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light">',
    `<title>${escapeHtml(parts.title)}</title>`,
    '<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->',
    `<style>${PHONE}</style>`,
    `</head><body style="margin:0;padding:0;background-color:${COLOR.page};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;" bgcolor="${COLOR.page}">`,
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${COLOR.page};opacity:0;">${escapeHtml(parts.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.page}" style="background-color:${COLOR.page};"><tr><td class="wrap" align="center" style="padding:32px 16px;">`,
    mso(`<table role="presentation" width="${MSO_CARD}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td>`),
    `<table role="presentation" width="${MSO_CARD}" cellpadding="0" cellspacing="0" border="0" dir="${dir}" bgcolor="${COLOR.card}" style="width:100%;max-width:${MSO_CARD}px;background-color:${COLOR.card};border:1px solid ${COLOR.line};border-radius:14px;">`,
    // brand band: orange edge, then the CODR mark on petrol (the last two words of the tagline never part, so no line ends on a single word)
    `<tr><td height="4" style="height:4px;line-height:4px;font-size:4px;mso-line-height-rule:exactly;background-color:${COLOR.orange};border-radius:14px 14px 0 0;" bgcolor="${COLOR.orange}">&nbsp;</td></tr>`,
    `<tr><td class="band" align="center" bgcolor="${COLOR.petrol}" style="background-color:${COLOR.petrol};padding:24px 20px 22px 20px;border-bottom:1px solid ${COLOR.petrolLine};">`,
    LOGO,
    `<p dir="ltr" lang="en" style="margin:14px 0 0 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${COLOR.soft};">${escapeHtml(parts.tagline).replace(/ (\S+)$/, '&nbsp;$1')}</p>`,
    '</td></tr>',
    // heading, greeting, what this is about (the only places a typed name or company lands: a very long word breaks instead of widening the card, on a phone too)
    `<tr><td class="px" style="padding:32px 36px 4px 36px;font-family:${FONT};text-align:${start};word-break:break-word;overflow-wrap:anywhere;">`,
    `<h1 style="margin:0 0 16px 0;font-size:24px;line-height:1.3;font-weight:700;color:${COLOR.text};">${parts.heading}</h1>`,
    `<p style="margin:0 0 12px 0;font-size:16px;line-height:1.7;color:${COLOR.soft};">${parts.greeting}</p>`,
    `<p style="margin:0;font-size:16px;line-height:1.7;color:${COLOR.soft};">${parts.body}</p>`,
    '</td></tr>',
    // details box
    `<tr><td class="px" style="padding:20px 36px 4px 36px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" bgcolor="${COLOR.box}" style="background-color:${COLOR.box};border:1px solid ${COLOR.line};border-radius:10px;"><tr><td style="padding:6px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}">${rows}</table></td></tr></table></td></tr>`,
    // the button (padding on the cell for Outlook, on the link for everyone else)
    `<tr><td class="px" align="center" style="padding:26px 36px 6px 36px;"><table role="presentation" class="btn-wrap" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td align="center" bgcolor="${COLOR.orange}" style="background-color:${COLOR.orange};border-radius:10px;mso-padding-alt:15px 36px;">` +
      `<a class="btn-a" href="${link}" style="display:block;padding:15px 36px;font-family:${FONT};font-size:17px;line-height:20px;font-weight:700;color:${COLOR.ink};text-decoration:none;text-align:center;">${escapeHtml(parts.button)}</a></td></tr></table></td></tr>`,
    // how long it lives
    `<tr><td class="px" style="padding:14px 36px 0 36px;font-family:${FONT};text-align:${start};"><p style="margin:0;font-size:14px;line-height:1.7;color:${COLOR.soft};">${parts.valid}</p></td></tr>`,
    // the same link as text
    `<tr><td class="px" style="padding:18px 36px 0 36px;font-family:${FONT};text-align:${start};"><p style="margin:0 0 6px 0;font-size:13px;line-height:1.6;color:${COLOR.muted};">${escapeHtml(parts.fallback)}</p>` +
      mso(`<table role="presentation" width="${MSO_TEXT}" cellpadding="0" cellspacing="0" border="0"><tr><td>`) +
      `<p dir="ltr" style="margin:0;font-size:13px;line-height:1.5;text-align:${start};word-break:break-all;"><a href="${link}" style="color:${COLOR.link};text-decoration:underline;">${link}</a></p>` +
      mso('</td></tr></table>') +
      '</td></tr>',
    // «if you did not expect this» (rule and padding sit on a cell: Outlook ignores them on a div)
    `<tr><td class="px" style="padding:22px 36px 30px 36px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}"><tr><td style="border-top:1px solid ${COLOR.line};padding:16px 0 0 0;font-family:${FONT};text-align:${start};"><p style="margin:0;font-size:13px;line-height:1.7;color:${COLOR.muted};">${parts.safety}</p></td></tr></table></td></tr>`,
    '</table>',
    mso('</td></tr></table>'),
    '</td></tr></table></body></html>',
  ].join('\n');
}
