import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {renderVouchers} from './public/vouchers.mjs';
import {voucherReply, voucherTotalCents, voucherNumberLabel, checkedVoucherReply} from './public/voucher-mail.mjs';

const sample = () => ({id: '11111111-1111-4111-8111-111111111111', voucher_no: '26_901', invoice_no: 'RE-GS-2026-901',
  voucher_numbers: ['26_901', '26_902', '26_903'], quantity: 3, amount_cents: 10000,
  name: 'Test Gast', email: 'test@example.invalid', issued_on: '2026-12-12', due_on: '2026-12-26',
  documents: {voucher: 'UERG', invoice: 'UERG'}});
const tick = () => new Promise(resolve => setImmediate(resolve));

test('quantity defaults preserve legacy vouchers and new replies show the correct total', () => {
  const row = sample();
  assert.equal(voucherTotalCents(row), 30000);
  assert.equal(voucherNumberLabel(row), '26_901 – 26_903');
  assert(voucherReply(row).text.includes('300.00'));
  delete row.quantity; delete row.voucher_numbers;
  assert.equal(voucherTotalCents(row), 10000);
  assert.equal(voucherReply(row).subject, 'Dein Fonduehüsli-Gutschein 26_901');
  assert.throws(() => checkedVoucherReply({subject: 'Hallo\r\nBcc:x@example.invalid', text: 'Test'}));
  assert.throws(() => checkedVoucherReply(null));
});

test('quantity is editable and Versand opens the answer editor before a mail can be sent', async t => {
  const {window, document} = parseHTML('<html><body><main id="root"></main></body></html>');
  const previousFormData = globalThis.FormData;
  globalThis.window = window; globalThis.document = document;
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.HTMLElement.prototype.reset = function () {};
  globalThis.FormData = class {
    constructor(form) {this.values = [...form.querySelectorAll('[name]')].map(field => [field.name, field.value]);}
    [Symbol.iterator]() {return this.values[Symbol.iterator]();}
  };
  let current;
  const calls = [];
  const dispose = renderVouchers(document.querySelector('#root'), {
    initialFields: {quantity: 3, amount: '100.00'},
    req: async (url, {body}) => {
      calls.push(body);
      if (body.action === 'list') return [];
      if (body.action === 'create') return current = {...sample(), quantity: Number(body.fields.quantity),
        voucher_numbers: ['26_901', '26_902']};
      if (body.action === 'send') return {sent_at: '2026-12-12T12:00:00Z'};
      throw Error('Unexpected test request');
    },
  });
  t.after(() => {dispose(); globalThis.FormData = previousFormData; delete globalThis.window; delete globalThis.document;});
  const form = document.querySelector('[data-voucher-form]');
  assert.equal(form.querySelector('[name=quantity]').value, '3');
  form.querySelector('[name=quantity]').value = '2';
  form.onsubmit({preventDefault() {}});
  await tick(); await tick();
  assert.equal(calls.find(call => call.action === 'create').fields.quantity, '2');
  assert(document.body.textContent.includes('200.00'));
  document.querySelector('[data-voucher-send]').onclick();
  assert(document.querySelector('[data-voucher-reply]'));
  assert.equal(calls.filter(call => call.action === 'send').length, 0);
  const editor = document.querySelector('[data-voucher-reply]');
  editor.querySelector('[name=subject]').value = 'Deine zwei Gutscheine';
  editor.querySelector('[name=text]').value = 'Hallo Test, besten Dank für deine Bestellung.';
  editor.onsubmit({preventDefault() {}});
  await tick(); await tick();
  assert.deepEqual(calls.find(call => call.action === 'send').reply,
    {subject: 'Deine zwei Gutscheine', text: 'Hallo Test, besten Dank für deine Bestellung.'});
  assert(document.body.textContent.includes('Gutscheinversand bestätigt'));
});

const code = stripTypeScriptTypes(fs.readFileSync('server/voucher-documents/index.ts', 'utf8').replace(/^import .*\n/gm, ''), {mode: 'strip'});
function server({failFirst = false} = {}) {
  let handler;
  let row = {...sample(), first_send_attempt: null, sent_at: null};
  const requests = [];
  const client = {
    auth: {getUser: async () => ({data: {user: {id: 'staff', email_confirmed_at: 'yes'}}})},
    rpc: async name => {
      if (name === 'mail_credentials') return {data: {enabled: true, api_key: 'synthetic'}};
      if (name === 'finish_voucher_delivery') {row.sent_at = '2026-12-12T12:00:00Z'; return {data: {sent_at: row.sent_at}};}
      throw Error('Unexpected RPC');
    },
    from(name) {
      let patch = null; let requiresUnclaimed = false;
      const query = {
        select: () => query, eq: () => query,
        is: (key, value) => {requiresUnclaimed = key === 'first_send_attempt' && value === null; return query;},
        update: value => {patch = value; return query;},
        async maybeSingle() {
          if (name === 'team_members') return {data: {active: true}};
          if (requiresUnclaimed && row.first_send_attempt) return {data: null};
          if (patch) row = {...row, ...patch};
          return {data: {...row}};
        },
        single: () => query.maybeSingle(),
      };
      return query;
    },
  };
  const sandbox = {createClient: () => client, createDocuments: async () => row.documents,
    validateVoucher() {}, voucherReply, checkedVoucherReply, Response, Request, Date, Error,
    AbortSignal, console: {error() {}}, Deno: {env: {get: () => 'test'}, serve: callback => {handler = callback;}},
    fetch: async (url, options) => {
      requests.push({body: JSON.parse(options.body), key: options.headers['Idempotency-Key']});
      if (failFirst && requests.length === 1) return Response.json({}, {status: 503});
      return Response.json({id: '11111111-2222-4333-8444-555555555555'});
    },
  };
  vm.createContext(sandbox); vm.runInContext(code, sandbox);
  return {requests, request: reply => handler(new Request('https://example.invalid/vouchers', {
    method: 'POST', headers: {authorization: 'Bearer synthetic'}, body: JSON.stringify({action: 'send', id: row.id, reply}),
  }))};
}
test('server requires a reviewed reply and freezes it across retries with the same attachments and key', async () => {
  const app = server({failFirst: true});
  assert.equal((await app.request()).status, 500);
  assert.equal(app.requests.length, 0);
  const edited = {subject: 'Zwei Worte', text: 'Persönliche Antwort vor dem Versand.'};
  assert.equal((await app.request(edited)).status, 502);
  assert.equal((await app.request({subject: 'Andere Antwort', text: 'Darf den ersten Versand nicht ersetzen.'})).status, 200);
  assert.equal(app.requests[0].body.subject, edited.subject);
  assert.equal(app.requests[1].body.text, edited.text);
  assert.equal(app.requests[0].key, app.requests[1].key);
  assert.deepEqual(app.requests[0].body.attachments, app.requests[1].body.attachments);
  assert.equal(app.requests[0].body.attachments.length, 2);
  await app.request(edited);
  assert.equal(app.requests.length, 2);
});
