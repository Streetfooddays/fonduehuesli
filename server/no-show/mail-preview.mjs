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

export function noShowReminderPreview(row, dueOn) {
  const invoice = noShowMailPreview(row);
  const dates = day => String(day).split('-').reverse().join('.');
  const name = row.details.name ? ' ' + row.details.name : '';
  return {
    ...invoice,
    subject: 'Mahnung / Zahlungserinnerung – Rechnung ' + row.invoice_no + ' · Fonduehüsli Bülach',
    text: 'Guten Tag' + name + '\n\nZu unserer No-Show-Rechnung ' + row.invoice_no +
      ' über CHF ' + (row.details.amount_cents / 100).toFixed(2) +
      ' konnten wir bisher keinen Zahlungseingang feststellen. Die ursprüngliche Zahlungsfrist war der ' + dates(row.details.due_on) +
      '. Bitte begleichen Sie den offenen Betrag bis spätestens ' + dates(dueOn) +
      '. Die Originalrechnung mit den Zahlungsangaben finden Sie im Anhang.\n\nFalls Sie den Betrag bereits überwiesen haben, betrachten Sie diese Zahlungserinnerung bitte als gegenstandslos.\n\nFreundliche Grüsse\nFonduehüsli Bülach\nreservation@fonduehuesli.ch',
    due_on: dueOn,
  };
}
