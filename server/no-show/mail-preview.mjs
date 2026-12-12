// Build preview and SMTP content from the same saved invoice revision.
export function noShowMailPreview(row) {
  return {
    from: 'Fonduehüsli Bülach <reservation@fonduehuesli.ch>',
    to: row.details.email,
    subject: 'No-Show-Rechnung ' + row.invoice_no + ' · Fonduehüsli Bülach',
    text: 'Guten Tag\n\n' + row.details.explanation + '\n\nDie Rechnung ' + row.invoice_no +
      ' für die Reservation vom ' + row.reservation_snapshot.date.split('-').reverse().join('.') +
      ' über CHF ' + (row.details.amount_cents / 100).toFixed(2) + ' finden Sie im Anhang.\n\nFreundliche Grüsse\nFonduehüsli Bülach\nreservation@fonduehuesli.ch\n079 484 46 84',
    attachment: 'Rechnung-' + row.invoice_no + '.pdf',
  };
}
