import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {parseHTML} from 'linkedom';
import {renderVouchers} from './public/vouchers.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const sample = () => ({id, voucher_no: '26_901', invoice_no: 'RE-GS-2026-901',
  voucher_numbers: ['26_901', '26_902'], quantity: 2, amount_cents: 10000,
  name: 'Test Gast', email: 'test@example.invalid', issued_on: '2026-12-16',
  paid_at: null, redeemed_numbers: [], deleted_at: null, status_revision: 0});
const tick = async () => {await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));};
const code = stripTypeScriptTypes(fs.readFileSync('server/voucher-documents/index.ts', 'utf8').replace(/^import .*\n/gm, ''), {mode: 'strip'});
function api({active = true, race = false} = {}) {
  let handler, row = sample();
  const client = {
    auth: {getUser: async () => ({data: {user: {id: 'staff', email_confirmed_at: 'yes'}}})},
    from(name) {
      let patch, expected;
      const query = {select: () => query,
        eq(key, value) {if (key === 'status_revision') expected = value; return query;},
        update(value) {patch = value; return query;},
        async maybeSingle() {
          if (name === 'team_members') return {data: {active}};
          if (patch && (race || expected !== row.status_revision)) return {data: null};
          if (patch) row = {...row, ...patch};
          return {data: {...row}};
        }};
      return query;
    },
  };
  const sandbox = {createClient: () => client, Response, Request, Date, Error, console: {error() {}},
    Deno: {env: {get: () => 'test'}, serve: callback => {handler = callback;}}};
  vm.createContext(sandbox); vm.runInContext(code, sandbox);
  return {row: () => row, call: body => handler(new Request('https://example.invalid/vouchers', {
    method: 'POST', headers: {authorization: 'Bearer synthetic'}, body: JSON.stringify({action: 'status', id, ...body}),
  }))};
}

test('payment and each redemption persist independently; deletion preserves records and restores', async () => {
  const app = api();
  assert.equal((await app.call({revision: 0, paid: true})).status, 200);
  assert(app.row().paid_at);
  assert.equal((await app.call({revision: 1, redeemed_numbers: ['26_902']})).status, 200);
  assert.deepEqual(Array.from(app.row().redeemed_numbers), ['26_902']);
  assert.equal((await app.call({revision: 2, deleted: true})).status, 200);
  assert(app.row().deleted_at);
  assert.equal((await app.call({revision: 3, paid: false})).status, 409);
  assert.equal((await app.call({revision: 3, deleted: false})).status, 200);
  assert.equal(app.row().deleted_at, null);
  assert(app.row().paid_at);
  assert.deepEqual(Array.from(app.row().redeemed_numbers), ['26_902']);
  assert.equal(app.row().amount_cents, 10000);
  assert.equal(app.row().status_updated_by, 'staff');
});
test('rejects invalid numbers, stale writes, races and inactive team members', async () => {
  const app = api();
  assert.equal((await app.call({revision: 0, redeemed_numbers: ['26_999']})).status, 400);
  assert.equal((await app.call({revision: 0, redeemed_numbers: ['26_901', '26_901']})).status, 400);
  assert.equal((await app.call({revision: 0, paid: 'yes'})).status, 400);
  assert.equal((await app.call({revision: 1, paid: true})).status, 409);
  assert.equal((await api({race: true}).call({revision: 0, paid: true})).status, 409);
  assert.equal((await api({active: false}).call({revision: 0, paid: true})).status, 403);
});

test('overview saves checkboxes, cancels deletion and offers restore without sending email', async t => {
  const {window, document} = parseHTML('<html><body><main></main></body></html>');
  globalThis.window = window; globalThis.document = document;
  let row = sample(), confirm = false;
  window.confirm = () => confirm;
  const calls = [];
  const dispose = renderVouchers(document.querySelector('main'), {req: async (_, {body}) => {
    calls.push(body);
    if (body.action === 'list') return !!body.deleted === !!row.deleted_at ? [{...row}] : [];
    assert.equal(body.action, 'status');
    assert.equal(body.revision, row.status_revision);
    row = {...row, status_revision: row.status_revision + 1};
    if ('paid' in body) row.paid_at = body.paid ? '2026-12-17T07:00:00Z' : null;
    if ('redeemed_numbers' in body) row.redeemed_numbers = body.redeemed_numbers;
    if ('deleted' in body) row.deleted_at = body.deleted ? '2026-12-17T07:01:00Z' : null;
    return row;
  }});
  t.after(() => {dispose(); delete globalThis.window; delete globalThis.document;});
  await tick();
  let input = document.querySelector('[data-voucher-paid]');
  input.checked = true; input.onchange(); await tick();
  assert(row.paid_at);
  input = document.querySelector('[data-voucher-number="26_902"]');
  input.checked = true; input.onchange(); await tick();
  assert.deepEqual(row.redeemed_numbers, ['26_902']);
  document.querySelector('[data-voucher-delete]').onclick(); await tick();
  assert.equal(row.deleted_at, null);
  confirm = true;
  document.querySelector('[data-voucher-delete]').onclick(); await tick();
  assert(row.deleted_at);
  assert.equal(document.querySelector('[data-voucher-delete]'), null);
  const filter = document.querySelector('[data-voucher-deleted]');
  filter.checked = true; filter.onchange(); await tick();
  assert(document.querySelector('[data-voucher-restore]'));
  assert(document.querySelector('[data-voucher-paid]').disabled);
  document.querySelector('[data-voucher-restore]').onclick(); await tick();
  assert.equal(row.deleted_at, null);
  assert.equal(calls.some(call => call.action === 'send'), false);
});
