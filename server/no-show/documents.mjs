import {PDFDocument, StandardFonts, rgb} from 'npm:pdf-lib@1.17.1';
import QRCode from 'npm:qrcode@1.5.4';

const mm = value => value * 72 / 25.4;
const width = mm(210);
const height = mm(297);
const black = rgb(0, 0, 0);
const white = rgb(1, 1, 1);
const business = 'SOO! Event & Catering GmbH';
const address = 'Trottenstrasse 20';
const location = '8180 Bülach';
const iban = 'CH5580808009564340831';
const printIban = 'CH55 8080 8009 5643 4083 1';
const formatDate = (date, long = false) => new Intl.DateTimeFormat('de-CH', {
  day: '2-digit', month: long ? 'long' : '2-digit', year: 'numeric', timeZone: 'UTC',
}).format(new Date(date + 'T12:00:00Z'));
const amount = d => (d.amount_cents / 100).toFixed(2);

function fits(font, source, size, maxWidth) {
  for (let current = size; current >= 6; current -= 0.5) {
    if (font.widthOfTextAtSize(source, current) <= maxWidth) return current;
  }
  throw new Error('Der Text ist für das PDF zu lang.');
}

function wrap(value, font, size, maxWidth) {
  const result = [];
  for (const paragraph of value.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (font.widthOfTextAtSize(word, size) > maxWidth) throw new Error('Ein Wort im Rechnungstext ist zu lang.');
      const joined = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(joined, size) <= maxWidth) line = joined;
      else { result.push(line); line = word; }
    }
    result.push(line);
  }
  return result;
}

async function document(title, date) {
  const stamp = new Date(date + 'T12:00:00Z');
  const pdf = await PDFDocument.create({updateMetadata: false});
  pdf.setTitle(title);
  pdf.setAuthor(business);
  pdf.setCreationDate(stamp);
  pdf.setModificationDate(stamp);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  return {pdf, regular, bold};
}

function draw(page, regular, bold) {
  function text(value, x, top, size = 10, options = {}) {
    const font = options.bold ? bold : regular;
    const fontSize = options.fit ? fits(font, value, size, options.fit) : size;
    const measure = font.widthOfTextAtSize(value, fontSize);
    const offset = options.align === 'center' ? measure / 2 : options.align === 'right' ? measure : 0;
    page.drawText(value, {x: x - offset, y: height - top - fontSize, font, size: fontSize, color: options.color || black});
  }
  function line(x, top, toX, toTop = top, dashed = false) {
    page.drawLine({start: {x, y: height - top}, end: {x: toX, y: height - toTop},
      thickness: dashed ? 0.6 : 0.45, color: black, ...(dashed ? {dashArray: [2, 2]} : {})});
  }
  function rect(x, top, w, h, color = black) {
    page.drawRectangle({x, y: height - top - h, width: w, height: h, color});
  }
  function image(asset, x, top, w, h) {
    page.drawImage(asset, {x, y: height - top - h, width: w, height: h});
  }
  return {text, line, rect, image};
}

const paymentNote = (d, demo) => demo ? 'NICHT ZUR ZAHLUNG VERWENDEN' : 'Rechnung ' + d.invoice_no;
const paymentAmount = (d, demo) => demo ? '0.00' : amount(d);

export function paymentPayload(d, demo = false) {
  return ['SPC', '0200', '1', iban, 'S', business, 'Trottenstrasse', '20', '8180', 'Bülach', 'CH',
    '', '', '', '', '', '', '', paymentAmount(d, demo), 'CHF',
    'S', d.name, d.street, d.building, d.postcode, d.city, d.country || 'CH',
    'NON', '', paymentNote(d, demo), 'EPD'].join('\n');
}

function qrSlip(d, page, fonts, demo) {
  const {text, line, rect} = draw(page, fonts.regular, fonts.bold);
  const ink = (x, y, value, size, options) => text(value, mm(x), mm(y + 192), size, options);
  const rule = (x, y, x2, y2) => line(mm(x), mm(y + 192), mm(x2), mm(y2 + 192), true);
  rule(0, 0, 210, 0);
  rule(62, 0, 62, 105);
  function scissors(x, y, vertical = false) {
    const point = (a, b) => ({x: mm(x + (vertical ? -b : a)), y: height - mm(192 + y + (vertical ? a : b))});
    page.drawCircle({...point(-1.45, -0.72), size: mm(0.55), color: white, borderColor: black, borderWidth: 0.6});
    page.drawCircle({...point(-1.45, 0.72), size: mm(0.55), color: white, borderColor: black, borderWidth: 0.6});
    for (const sign of [-1, 1]) page.drawLine({
      start: point(-0.9, sign * 0.52), end: point(2, -sign * 0.65), thickness: 0.75, color: black,
    });
  }
  rect(mm(5), mm(190.1), mm(5.4), mm(3.8), white);
  scissors(7.5, 0);
  rect(mm(60.1), mm(273), mm(3.8), mm(5.4), white);
  scissors(62, 83.5, true);
  ink(5, 5, 'Empfangsschein', 11, {bold: true});
  ink(67, 5, 'Zahlteil', 11, {bold: true});
  const streetLine = [d.street, d.building].filter(Boolean).join(' ');
  const placeLine = d.postcode + ' ' + d.city;
  const label = (x, y, value, receipt) => ink(x, y, value, receipt ? 6 : 8, {bold: true});
  const detail = (x, y, values, receipt) => {
    const size = receipt ? 8 : 10;
    const lines = values.flatMap(value => wrap(value, fonts.regular, size, mm(receipt ? 51 : 86)));
    for (const [i, value] of lines.entries()) ink(x, y + i * (receipt ? 3.15 : 3.85), value, size);
  };
  for (const [x, receipt] of [[5, true], [118, false]]) {
    const y = receipt ? 13 : 5;
    label(x, y, 'Konto / Zahlbar an', receipt);
    detail(x, y + (receipt ? 2.7 : 3.5), [printIban, business, address, location], receipt);
    if (!receipt) {
      label(x, 27, 'Zusätzliche Informationen', false);
      detail(x, 30.5, [paymentNote(d, demo)], false);
    }
    const debtorY = receipt ? 33 : 40;
    label(x, debtorY, 'Zahlbar durch', receipt);
    detail(x, debtorY + (receipt ? 2.7 : 3.5), [d.name, streetLine, placeLine], receipt);
  }
  for (const [x, y, receipt] of [[5, 68, true], [67, 70, false]]) {
    label(x, y, 'Währung', receipt);
    label(x + 15, y, 'Betrag', receipt);
    detail(x, y + 3.2, ['CHF'], receipt);
    detail(x + 15, y + 3.2, [paymentAmount(d, demo)], receipt);
  }
  ink(57, 92, 'Annahmestelle', 6, {align: 'right', bold: true});

  const matrix = QRCode.create(paymentPayload(d, demo), {errorCorrectionLevel: 'M'}).modules;
  const x = mm(67), top = mm(209), side = mm(46), unit = side / matrix.size;
  // Draw contiguous dark runs with no gaps between modules.
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size;) {
      if (!matrix.get(row, col)) { col += 1; continue; }
      const start = col;
      while (col < matrix.size && matrix.get(row, col)) col += 1;
      rect(x + start * unit, top + row * unit, (col - start) * unit, unit);
    }
  }
  const centerX = x + side / 2, centerY = top + side / 2;
  rect(centerX - mm(3.5), centerY - mm(3.5), mm(7), mm(7), white);
  rect(centerX - mm(3.15), centerY - mm(3.15), mm(6.3), mm(6.3));
  rect(centerX - mm(2.0), centerY - mm(0.6), mm(4.0), mm(1.2), white);
  rect(centerX - mm(0.6), centerY - mm(2.0), mm(1.2), mm(4.0), white);
}


export async function createInvoice(row) {
  const d = {...row.details, invoice_no: row.invoice_no, issued_on: new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(row.created_at))};
  const invoice = await document('No-Show-Rechnung ' + row.invoice_no, d.issued_on);
  const page = invoice.pdf.addPage([width, height]);
  const i = draw(page, invoice.regular, invoice.bold);
  i.text('FONDUEHÜSLI BÜLACH', 55, 42, 21, {bold: true});
  i.text(business, 55, 77, 11, {bold: true});
  i.text(address + ', ' + location, 55, 94);
  i.text('reservation@fonduehuesli.ch | 079 484 46 84', 55, 109);
  const addressLines = [d.company, d.name, d.street, d.postcode + ' ' + d.city, d.country].filter(Boolean);
  addressLines.forEach((line, index) => i.text(line, 325, 145 + index * 16, 11, {fit: 215}));
  i.text('No-Show-Rechnung ' + row.invoice_no, 55, 245, 20, {bold: true, fit: 485});
  i.text('Rechnungsdatum: ' + formatDate(d.issued_on), 55, 279);
  i.text('Zahlbar bis: ' + formatDate(d.due_on), 325, 279);
  const booking = row.reservation_snapshot;
  i.text('Reservation: ' + formatDate(booking.date) + ' · ' + (booking.time || 'Zeit offen') +
    ' · ' + booking.people + ' Personen', 55, 305, 11, {bold: true, fit: 485});
  const lines = wrap(d.explanation, invoice.regular, 11, 485);
  if (lines.length > 12) throw Error('Der Rechnungstext darf höchstens zwölf Zeilen belegen.');
  lines.forEach((line, index) => i.text(line, 55, 340 + index * 15, 11));
  const totalTop = 350 + lines.length * 15;
  i.line(55, totalTop, 540);
  i.text('Umtriebsentschädigung / No-Show', 55, totalTop + 15, 11);
  i.text('CHF ' + amount(d), 540, totalTop + 15, 12, {align: 'right', bold: true});
  i.line(55, totalTop + 41, 540);
  i.text('Gesamtbetrag CHF ' + amount(d), 540, totalTop + 55, 15, {align: 'right', bold: true});
  i.text('Freundliche Grüsse', 55, totalTop + 100, 11);
  i.text('Fonduehüsli Bülach', 55, totalTop + 117, 11);
  i.text('IBAN ' + printIban, 55, 762, 10);
  i.text('www.fonduehuesli.ch', 55, 780, 10);
  const paymentPage = invoice.pdf.addPage([width, height]);
  qrSlip(d, paymentPage, invoice, false);
  return invoice.pdf.saveAsBase64();
}
