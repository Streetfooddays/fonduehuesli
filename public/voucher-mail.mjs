export const voucherQuantity = row => row.quantity ?? 1;
export const voucherTotalCents = row => row.amount_cents * voucherQuantity(row);
export function voucherNumbers(row) {
  return row.voucher_numbers?.length ? row.voucher_numbers : [row.voucher_no];
}
export function voucherNumberLabel(row) {
  const numbers = voucherNumbers(row);
  return numbers.length > 1 ? numbers[0] + ' – ' + numbers.at(-1) : numbers[0];
}
export function voucherReply(row) {
  const quantity = voucherQuantity(row);
  if (quantity === 1) return {
    subject: 'Dein Fonduehüsli-Gutschein ' + row.voucher_no,
    text: 'Guten Tag\n\nIm Anhang findest du deinen Gutschein für das Fonduehüsli Bülach und die Rechnung.\n\nViel Freude beim Verschenken und bis bald auf dem Lindenhof!\n\nFreundliche Grüsse\nFonduehüsli Bülach',
  };
  const money = cents => new Intl.NumberFormat('de-CH', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(cents / 100);
  return {
    subject: 'Deine Fonduehüsli-Gutscheine ' + voucherNumberLabel(row),
    text: 'Guten Tag\n\nIm Anhang findest du deine ' + quantity + ' Gutscheine für das Fonduehüsli Bülach im Wert von je CHF ' +
      money(row.amount_cents) + ' und die gemeinsame Rechnung über CHF ' + money(voucherTotalCents(row)) +
      '.\n\nViel Freude beim Verschenken und bis bald auf dem Lindenhof!\n\nFreundliche Grüsse\nFonduehüsli Bülach',
  };
}
export function checkedVoucherReply(input) {
  if (!input || typeof input.subject !== 'string' || typeof input.text !== 'string') throw Error('Bitte die Antwort vor dem Versand öffnen und prüfen.');
  const subject = input.subject.trim();
  const text = input.text.replace(/\r\n?/g, '\n').trim();
  if (!subject || subject.length > 200 || /[\r\n\u0000-\u001f\u007f]/.test(subject)) throw Error('Betreff prüfen.');
  if (!text || text.length > 8000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) throw Error('Antworttext prüfen.');
  return {subject, text};
}
