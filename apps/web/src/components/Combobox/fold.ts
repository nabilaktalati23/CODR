/* Search folding: what the user types matches what they mean, whatever their keyboard produces.
   Turkish: İ / ı / I / i all match, and ş ç ğ ö ü match s c g o u. Arabic: tashkeel and the common alef / ya / ta-marbuta variants are ignored. */
export function fold(text: string): string {
  return text
    .replace(/İ/g, 'i') // (NFD would also strip its dot; kept explicit so the intent is readable)
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // combining marks: cedilla, breve, diaeresis, Arabic tashkeel…
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}
