export function normalizeInvoice(input) {
  const field = (key, label, max, optional = false, multiline = false) => {
    const value = String(input[key] ?? '').normalize('NFC').trim();
    const controls = multiline ? /[\u0000-\u0008\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
    if ((!value && !optional) || value.length > max || controls.test(value)) throw Error(label + ' prüfen.');
    return value;
  };
  const details = {
    name: field('name', 'Name', 70), company: field('company', 'Firma', 70, true),
    email: field('email', 'E-Mail-Adresse', 254).toLowerCase(),
    street: field('street', 'Strasse / Hausnummer', 70), building: '',
    postcode: field('postcode', 'Postleitzahl', 10), city: field('city', 'Ort', 35),
    country: field('country', 'Ländercode', 2).toUpperCase(),
    explanation: field('explanation', 'Rechnungstext', 700, false, true),
    due_on: field('due_on', 'Zahlungsfrist', 10),
  };
  if (!/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(details.email)) throw Error('E-Mail-Adresse prüfen.');
  if (!/^[A-Z]{2}$/.test(details.country)) throw Error('Zweistelligen Ländercode prüfen.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(details.due_on) ||
      new Date(details.due_on + 'T12:00:00Z').toISOString().slice(0, 10) !== details.due_on) throw Error('Zahlungsfrist prüfen.');
  const amount = String(input.amount ?? '').trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(amount)) throw Error('Betrag manuell in CHF eingeben.');
  details.amount_cents = Math.round(Number(amount) * 100);
  if (details.amount_cents < 1) throw Error('Betrag muss grösser als CHF 0.00 sein.');
  return details;
}
