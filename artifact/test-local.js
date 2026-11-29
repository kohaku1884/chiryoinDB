// 体験版のデータ層（local-api.js）が、サーバー版と同じ規則で動くことの確認
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalApi } from './local-api.js';

const mk = () => { const m = new Map(); return createLocalApi({ get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) }); };
const status = async (p) => { try { await p; return 200; } catch (e) { return e.status; } };
const ymOf = (n) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const CUR = ymOf(0), PREV = ymOf(-1), OLD = ymOf(-4);

async function as(api, email) { await api.call('POST', '/api/login', { email }); return api; }
const itemId = async (api, key) => (await api.call('GET', '/api/manage')).items.find((i) => i.key === key).id;

test('サンプルデータで各画面が開ける', async () => {
  const api = await as(mk(), 'admin@example.com');
  const clinics = await api.call('GET', '/api/clinics');
  for (const c of clinics) assert.ok((await api.call('GET', `/api/sheet?clinic_id=${c.id}&ym=${CUR}`)).items.length === 7);
  assert.ok((await api.call('GET', '/api/patients')).length >= 6);
  assert.equal((await api.call('GET', `/api/summary?ym=${CUR}`)).rows.length, 3);
});

test('権限: 院担当者は自院のみ、管理は不可', async () => {
  const api = await as(mk(), 'a1@example.com');
  assert.equal(await status(api.call('GET', `/api/sheet?clinic_id=3&ym=${CUR}`)), 403);
  assert.equal(await status(api.call('GET', '/api/manage')), 403);
  assert.ok((await api.call('GET', '/api/patients')).every((c) => c.clinic_id === 1));
});

const ID = { d10: 1, d15: 2, d20: 3, dend: 4, amount: 5, parts: 6, lawyer: 7 }; // 初期データの項目ID
const put = (api, rid, key, v) => api.call('PUT', `/api/records/${rid}`, { vals: { [ID[key]]: v } });

test('同一人物の複数事故と日付の検証', async () => {
  const api = await as(mk(), 'a1@example.com');
  const base = { clinic_id: 1, ym: CUR, name: '体験 太郎', birth: '1970-01-01', accident_date: `${CUR}-01`, first_visit: `${CUR}-02` };
  assert.equal((await api.call('POST', '/api/patients', base)).existing_person, false);
  const r2 = await api.call('POST', '/api/patients', { ...base, accident_date: `${PREV}-20`, first_visit: `${PREV}-21` });
  assert.deepEqual([r2.existing_person, r2.accident_no], [true, 2]);
  assert.equal(await status(api.call('POST', '/api/patients', base)), 409);
  assert.equal(await status(api.call('POST', '/api/patients', { ...base, name: 'X', accident_date: `${CUR}-02`, first_visit: `${CUR}-01` })), 400);
  assert.equal(await status(api.call('POST', '/api/patients', { ...base, name: 'Y', accident_date: '2026-02-30' })), 400);
});

test('値の検証: 上限・時点の順序・チェック、計算値は書けない', async () => {
  const api = await as(mk(), 'a1@example.com');
  await api.call('POST', '/api/patients', { clinic_id: 1, ym: CUR, name: '入力', birth: '1971-01-01', accident_date: `${CUR}-01`, first_visit: `${CUR}-02` });
  const rid = (await api.call('GET', `/api/sheet?clinic_id=1&ym=${CUR}`)).new.find((r) => r.name === '入力').record_id;
  assert.equal(await status(put(api, rid, 'd10', 11)), 400);
  assert.equal(await status(put(api, rid, 'amount', -1)), 400);
  assert.equal(await status(put(api, rid, 'parts', 100)), 400);
  assert.equal(await status(put(api, rid, 'lawyer', 'yes')), 400);
  await put(api, rid, 'd10', 6); await put(api, rid, 'd15', 9);
  assert.equal(await status(put(api, rid, 'd15', 5)), 400);
  await put(api, rid, 'lawyer', true);
  assert.equal(await status(api.call('PUT', `/api/records/${rid}`, { vals: { cumulative: 9 } })), 400);
  const row = (await api.call('GET', `/api/sheet?clinic_id=1&ym=${CUR}`)).new.find((r) => r.name === '入力');
  assert.deepEqual([row.vals[ID.d10], row.vals[ID.d15], row.vals[ID.lawyer]], [6, 9, 1]);
});

test('翌月: 弁護士紹介済みだけ引き継ぎ、累計は積み上がる、終了で以降は非表示', async () => {
  const api = await as(mk(), 'a1@example.com');
  // サンプルの佐藤 花子 (前月・弁護士未紹介) と山田 太郎1件目 (前月・紹介済み)
  let s = await api.call('GET', `/api/sheet?clinic_id=1&ym=${CUR}`);
  const yamada = s.existing.find((r) => r.name === '山田 太郎');
  assert.equal(yamada.state, 'pending');
  assert.deepEqual([yamada.vals[ID.dend], yamada.vals[ID.amount], yamada.vals[ID.lawyer], yamada.cumulative], [0, 0, 1, 15]);
  await put(api, yamada.record_id, 'dend', 5);
  s = await api.call('GET', `/api/sheet?clinic_id=1&ym=${CUR}`);
  assert.equal(s.existing.find((r) => r.name === '山田 太郎').cumulative, 20);
  await api.call('POST', `/api/records/${yamada.record_id}/state`, { state: 'ended' });
  assert.equal(await status(put(api, yamada.record_id, 'dend', 6)), 400);
  const next = ymOf(1);
  assert.equal((await api.call('GET', `/api/sheet?clinic_id=1&ym=${next}`)).existing.some((r) => r.patient_id === yamada.patient_id), false);
});

test('失敗した操作は変更が残らない', async () => {
  const api = await as(mk(), 'a1@example.com');
  const before = (await api.call('GET', '/api/patients')).length;
  await status(api.call('POST', '/api/patients', { clinic_id: 1, ym: CUR, name: '失敗', birth: '1971-01-01', accident_date: `${CUR}-05`, first_visit: `${CUR}-01` }));
  assert.equal((await api.call('GET', '/api/patients')).length, before);
});

test('2か月経過でロック、解除は運営のみ、集計と一覧は権限の範囲', async () => {
  const mkApi = mk();
  const a1 = await as(mkApi, 'a1@example.com');
  assert.equal((await a1.call('GET', `/api/sheet?clinic_id=1&ym=${OLD}`)).locked, true);
  assert.equal(await status(a1.call('POST', '/api/patients', { clinic_id: 1, ym: OLD, name: 'L', birth: '1971-01-01', accident_date: `${OLD}-01`, first_visit: `${OLD}-02` })), 423);
  assert.equal(await status(a1.call('POST', '/api/lock', { clinic_id: 1, ym: OLD, locked: false })), 403);
  assert.equal((await a1.call('GET', `/api/summary?ym=${CUR}`)).rows.length, 1);
  await as(mkApi, 'admin@example.com');
  await mkApi.call('POST', '/api/lock', { clinic_id: 1, ym: OLD, locked: false });
  assert.equal((await mkApi.call('GET', `/api/sheet?clinic_id=1&ym=${OLD}`)).locked, false);
});

test('管理: 運営だけが項目設定、会社管理者は自社の院を追加', async () => {
  const api = mk();
  await as(api, 'a-admin@example.com');
  assert.equal(await status(api.call('PUT', '/api/company-items', { company_id: 1, item_id: 1, enabled: false })), 403);
  await api.call('POST', '/api/clinics', { name: 'A3院', company_id: 2 });
  assert.ok((await api.call('GET', '/api/manage')).clinics.every((c) => c.company_id === 1));
  await as(api, 'admin@example.com');
  await api.call('PUT', '/api/company-items', { company_id: 2, item_id: ID.parts, enabled: false });
  await as(api, 'b1@example.com');
  assert.ok(!(await api.call('GET', `/api/sheet?clinic_id=3&ym=${CUR}`)).items.some((i) => i.key === 'parts'));
});

test('保存と復元、サンプルに戻す', async () => {
  const m = new Map();
  const st = { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) };
  const a = createLocalApi(st);
  await a.call('POST', '/api/login', { email: 'a1@example.com' });
  await a.call('POST', '/api/patients', { clinic_id: 1, ym: CUR, name: '保存', birth: '1971-01-01', accident_date: `${CUR}-01`, first_visit: `${CUR}-02` });
  const b = createLocalApi(st); // 再読み込み相当
  assert.ok((await b.call('GET', '/api/patients')).some((c) => c.name === '保存'));
  b.reset();
  assert.ok(!(await b.call('GET', '/api/patients')).some((c) => c.name === '保存'));
});

// ---- 締め（サーバー版と同じ規則） ----
const cb = (clinic, ym, note) => ({ clinic_id: clinic, ym, ...(note !== undefined ? { note } : {}) });

test('締め: 当月は不可、未入力があると不可、事情の記載で可、締め後は編集不可、解除は運営のみ', async () => {
  const api = await as(mk(), 'a1@example.com');
  assert.equal(await status(api.call('POST', '/api/closes', cb(1, CUR))), 400); // 当月
  // サンプルの前月は 佐藤 花子 の請求金額・部位数が未入力
  const s = await api.call('GET', `/api/sheet?clinic_id=1&ym=${PREV}`);
  const hanako = s.new.find((r) => r.name === '佐藤 花子');
  assert.deepEqual(hanako.missing.sort(), [ID.amount, ID.parts].sort());
  assert.equal(s.check.missing_rows, 1);
  await assert.rejects(api.call('POST', '/api/closes', cb(1, PREV)), /未入力のある患者が1名/);
  await api.call('PUT', `/api/records/${hanako.record_id}/note`, { note: '請求金額・部位数は協議中' });
  assert.equal((await api.call('GET', `/api/sheet?clinic_id=1&ym=${PREV}`)).check.excused_rows, 1);
  await api.call('POST', '/api/closes', cb(1, PREV));
  const closed = await api.call('GET', `/api/sheet?clinic_id=1&ym=${PREV}`);
  assert.equal(closed.close.closed_by, 'A院 担当');
  assert.equal(await status(put(api, hanako.record_id, 'amount', 1)), 423);
  assert.equal(await status(api.call('POST', '/api/closes', cb(1, PREV))), 409);
  assert.equal(await status(api.call('POST', '/api/closes/reopen', cb(1, PREV))), 403);
  await as(api, 'admin@example.com');
  await api.call('POST', '/api/closes/reopen', cb(1, PREV));
  assert.equal(await status(put(api, hanako.record_id, 'amount', 1)), 200);
});

test('締め: 0 は入力済み、消すと未入力、未確認の既存患者・患者0名の扱い', async () => {
  const api = await as(mk(), 'a2@example.com'); // A2院は3か月前には患者がいない
  const Z = ymOf(-3);
  assert.equal((await api.call('GET', `/api/sheet?clinic_id=2&ym=${Z}`)).check.zero, true);
  await assert.rejects(api.call('POST', '/api/closes', cb(2, Z)), /患者が0名/);
  await api.call('POST', '/api/closes', cb(2, Z, '院の改装で休診'));
  assert.equal((await api.call('GET', `/api/sheet?clinic_id=2&ym=${Z}`)).close.note, '院の改装で休診');

  await as(api, 'a1@example.com');
  const cur = await api.call('GET', `/api/sheet?clinic_id=1&ym=${CUR}`);
  const row = cur.existing.find((r) => r.name === '佐藤 花子'); // 前月から引き継ぎ、未確認
  assert.equal(row.state, 'pending');
  assert.equal(row.missing.length, 6); // 引き継がれるのは弁護士紹介済みだけ
  await put(api, row.record_id, 'd10', 0);
  assert.ok(!(await api.call('GET', `/api/sheet?clinic_id=1&ym=${CUR}`)).existing.find((r) => r.name === '佐藤 花子').missing.includes(ID.d10));
  await put(api, row.record_id, 'd10', '');
  assert.ok((await api.call('GET', `/api/sheet?clinic_id=1&ym=${CUR}`)).existing.find((r) => r.name === '佐藤 花子').missing.includes(ID.d10));
});
