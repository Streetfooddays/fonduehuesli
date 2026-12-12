import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {canInvoiceNoShow, askNoShowAfterStatusChange, noShowDefaults, swissNow} from './public/no-show-core.mjs';
import {noShowMailPreview} from './server/no-show/mail-preview.mjs';
import {normalizeInvoice} from './server/no-show/validation.mjs';

const booking = {id: 'booking-test', date: '2000-12-01', time: '18:00', people: 3,
  status: 'Bestätigt', arrived: false, data: JSON.stringify({first: 'Test', last: 'Gast', email: 'guest@example.invalid'})};
const details = {name: 'Test Gast', email: 'guest@example.invalid', street: 'Teststrasse 1',
  postcode: '8180', city: 'Bülach', country: 'CH', amount: '45.50', due_on: '2100-12-20',
  explanation: 'Testrechnung gemäss Reservationshinweis.'};
const code = stripTypeScriptTypes(fs.readFileSync('server/no-show/index.ts', 'utf8').replace(/^import .*\n/gm, ''), {mode: 'strip'});

function setup({active = true, currentBooking = booking, failure = '', copyFails = false, holdSend = null} = {}) {
  let handler;
  let sent = 0;
  let sentMessage;
  let invoice = {id: 'invoice-test', invoice_no: 'NS-1', reservation_id: booking.id,
    reservation_snapshot: booking, details: {...normalizeInvoice(details)}, state: 'draft',
    revision: 2, document: 'UERG', created_at: '2026-12-12T12:00:00Z'};
  const client = {
    auth: {getUser: async token => ({data: {user: token === 'valid' ? {id: 'test-user', email_confirmed_at: 'yes'} : null}})},
    from(name) {
      let patch = null;
      const predicates = [];
      const query = {
        select: () => query,
        eq: (key, value) => {predicates.push(row => row[key] === value); return query;},
        in: (key, values) => {predicates.push(row => values.includes(row[key])); return query;},
        update: value => {patch = value; return query;},
        async maybeSingle() {
          if (name === 'team_members') return {data: {active}};
          if (name === 'reservations') return {data: currentBooking};
          if (!predicates.every(predicate => predicate(invoice))) return {data: null};
          if (patch) invoice = {...invoice, ...patch};
          return {data: {...invoice}};
        },
        single: () => query.maybeSingle(),
        then(resolve) {return query.maybeSingle().then(resolve);},
      };
      return query;
    },
  };
  const sandbox = {
    createClient: () => client, canInvoiceNoShow, swissNow, normalizeInvoice, noShowMailPreview,
    createInvoice: async () => 'UERG', MAILBOX: 'reservation@fonduehuesli.ch',
    sendStackmail: async message => {sentMessage = message; sent++; if (holdSend) await holdSend; if (failure) throw Error(failure); return {id: '<test@example.invalid>'};},
    saveSentCopy: async () => {if (copyFails) throw Error('IMAP unavailable'); return true;},
    Buffer, Response, Request, Date, Error, console: {error() {}},
    Deno: {env: {get: () => 'test'}, serve: callback => {handler = callback;}},
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return {
    request(body, token = 'valid') {return handler(new Request('https://example.invalid/no-show', {
      method: 'POST', headers: {authorization: 'Bearer ' + token},
      body: JSON.stringify({reservation_id: booking.id, ...body}),
    }));},
    get sentMessage() {return sentMessage;}, get sent() {return sent;}, get invoice() {return invoice;},
  };
}

test('eligibility follows Zurich time, excludes arrivals and future bookings, and supports cancelled no-shows', () => {
  const local = {...booking, date: '2026-12-12', time: '18:00'};
  assert.equal(canInvoiceNoShow(local, new Date('2026-12-12T16:59:00Z')), false);
  assert.equal(canInvoiceNoShow(local, new Date('2026-12-12T17:00:00Z')), true);
  assert.equal(canInvoiceNoShow({...booking, arrived: true}), false);
  assert.equal(canInvoiceNoShow({...booking, status: 'Warteliste'}), false);
  assert.equal(canInvoiceNoShow({...booking, status: 'Storniert'}), true);
  assert.equal(askNoShowAfterStatusChange(booking, {...booking}), false);
  assert.equal(askNoShowAfterStatusChange(booking, {...booking, status: 'Storniert'}), true);
  assert.equal(noShowDefaults(booking).amount, '');
});
test('manual amounts reject empty values, excessive precision, and injected mail headers', () => {
  assert.equal(normalizeInvoice(details).amount_cents, 4550);
  for (const amount of ['', '0', '-1', '12.333', 'NaN']) assert.throws(() => normalizeInvoice({...details, amount}));
  assert.throws(() => normalizeInvoice({...details, email: 'x@example.invalid\r\nBcc:other@example.invalid'}));
});
test('unauthenticated and inactive staff cannot send invoices', async () => {
  let app = setup();
  assert.equal((await app.request({action: 'send'}, 'invalid')).status, 401);
  app = setup({active: false});
  assert.equal((await app.request({action: 'send'})).status, 403);
  assert.equal(app.sent, 0);
});
test('server rechecks arrival and requires explicit review of the current PDF version', async () => {
  const arrived = setup({currentBooking: {...booking, arrived: true}});
  assert.equal((await arrived.request({action: 'send', reviewed: true, revision: 2})).status, 400);
  const app = setup();
  assert.equal((await app.request({action: 'send', revision: 2})).status, 400);
  assert.equal((await app.request({action: 'send', reviewed: true, revision: 1})).status, 400);
  assert.equal(app.sent, 0);
});
test('simultaneous clicks and reopening a sent invoice do not send duplicate mail', async () => {
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  const app = setup({holdSend: gate});
  const first = app.request({action: 'send', reviewed: true, revision: 2});
  while (!app.sent) await new Promise(resolve => setImmediate(resolve));
  assert.equal((await app.request({action: 'send', reviewed: true, revision: 2})).status, 400);
  release();
  assert.equal((await first).status, 200);
  assert.equal((await app.request({action: 'send', reviewed: true, revision: 2})).status, 200);
  assert.equal(app.sent, 1);
});
test('SMTP uncertainty blocks another send while a rejected delivery remains retryable', async () => {
  const uncertain = setup({failure: '1aHosting hat den Versandstatus nicht bestätigt.'});
  await uncertain.request({action: 'send', reviewed: true, revision: 2});
  assert.equal(uncertain.invoice.state, 'uncertain');
  await uncertain.request({action: 'send', reviewed: true, revision: 2});
  assert.equal(uncertain.sent, 1);
  const rejected = setup({failure: '1aHosting hat die Nachricht abgelehnt. Der Versand kann erneut versucht werden.'});
  await rejected.request({action: 'send', reviewed: true, revision: 2});
  assert.equal(rejected.invoice.state, 'failed');
});
test('failure to store a Sent copy preserves successful SMTP delivery', async () => {
  const app = setup({copyFails: true});
  const result = await (await app.request({action: 'send', reviewed: true, revision: 2})).json();
  assert.equal(result.invoice.state, 'sent');
  assert(result.warning.includes('Kopie'));
  assert.equal(app.sent, 1);
});

test('full mail preview exactly matches sent content and uses saved reservation date', async () => {
  const app = setup({currentBooking: {...booking, date: '2000-12-02'}});
  const preview = (await (await app.request({action: 'get'})).json()).invoice.mail_preview;
  assert(preview.text.includes('01.12.2000'));
  await app.request({action: 'send', reviewed: true, revision: 2});
  assert.equal(app.sentMessage.text, preview.text);
  assert.equal(app.sentMessage.subject, preview.subject);
  assert.equal(app.sentMessage.to[0], preview.to);
  assert.equal(app.sentMessage.attachments[0].filename, preview.attachment);
});
