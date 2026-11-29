import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, seed } from './db.js';
import { createApp } from './server.js';

// 月はテスト実行日からの相対で決める（ロック期限を跨いでも壊れないように）
const ymOf = (n) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 7); };
const PREV = ymOf(-1), CUR = ymOf(0), NEXT = ymOf(1), OLD = ymOf(-4);

const db = openDb(':memory:');
seed(db);
const server = createApp({ db });
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
test.after(() => server.close());

async function client(email) {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  if (email) assert.equal((await call('POST', '/api/login', { email })).status, 200);
  return call;
}

const itemId = (key) => db.prepare('SELECT id FROM items WHERE key=?').get(key).id;
const sheet = async (c, clinic, ym) => (await c('GET', `/api/sheet?clinic_id=${clinic}&ym=${ym}`)).data;
const newPatient = (clinic, ym, o = {}) => ({ clinic_id: clinic, ym, name: '患者', birth: '1980-01-01', accident_date: `${ym}-01`, first_visit: `${ym}-03`, ...o });
const put = (c, rid, key, v) => c('PUT', `/api/records/${rid}`, { vals: { [itemId(key)]: v } });

test('未ログインは拒否', async () => {
  assert.equal((await (await client())('GET', '/api/clinics')).status, 401);
});

test('マスター項目は交通事故用の7項目（氏名・初診日・事故日は患者の基本情報）', async () => {
  const c = await client('a1@example.com');
  const s = await sheet(c, 1, CUR);
  assert.deepEqual(s.items.map((i) => i.label), [
    '通院日数（10日時点）', '通院日数（15日時点）', '通院日数（20日時点）', '通院日数（末日）',
    '請求金額', '請求部位数', '弁護士紹介済み']);
  assert.equal(s.items.at(-1).type, 'check');
});

test('同一人物の複数事故は同じ患者の別患者になる', async () => {
  const c = await client('a1@example.com');
  const r1 = await c('POST', '/api/patients', newPatient(1, CUR, { name: '事故太郎', accident_date: `${PREV}-05`, first_visit: `${PREV}-10` }));
  assert.equal(r1.status, 200); assert.equal(r1.data.existing_person, false);
  const r2 = await c('POST', '/api/patients', newPatient(1, CUR, { name: '事故太郎', accident_date: `${CUR}-02`, first_visit: `${CUR}-04` }));
  assert.equal(r2.status, 200); assert.equal(r2.data.existing_person, true); assert.equal(r2.data.accident_no, 2);
  const rows = (await sheet(c, 1, CUR)).new.filter((r) => r.name === '事故太郎');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.code), ['C1-0001-1', 'C1-0001-2']); // 同じ患者ID、事故ごとの枝番
  assert.ok(rows.every((r) => r.multi));
  // 同じ事故日の二重登録は拒否
  assert.equal((await c('POST', '/api/patients', newPatient(1, CUR, { name: '事故太郎', accident_date: `${CUR}-02`, first_visit: `${CUR}-04` }))).status, 409);
  // 別の人（生年月日が違う）は別患者
  const r3 = await c('POST', '/api/patients', newPatient(1, CUR, { name: '事故太郎', birth: '1990-02-02' }));
  assert.equal(r3.data.existing_person, false);
});

test('日付の検証: 初診日は事故日以降、存在する日付のみ', async () => {
  const c = await client('a1@example.com');
  assert.equal((await c('POST', '/api/patients', newPatient(1, CUR, { name: 'X', accident_date: `${CUR}-10`, first_visit: `${CUR}-05` }))).status, 400);
  assert.equal((await c('POST', '/api/patients', newPatient(1, CUR, { name: 'X', accident_date: '2026-02-30' }))).status, 400);
  assert.equal((await c('POST', '/api/patients', newPatient(1, CUR, { name: 'X', birth: '' }))).status, 400);
  assert.equal((await c('POST', '/api/patients', newPatient(1, PREV, { name: 'X', accident_date: `${CUR}-01`, first_visit: `${CUR}-02` }))).status, 400); // 初診日がシートの月より後
});

test('月次入力: 通院日数の上限・順序、金額・部位数・チェック', async () => {
  const c = await client('a1@example.com');
  await c('POST', '/api/patients', newPatient(1, CUR, { name: '入力花子' }));
  const rid = (await sheet(c, 1, CUR)).new.find((r) => r.name === '入力花子').record_id;
  assert.equal((await put(c, rid, 'd10', 11)).status, 400); // 10日時点は10日まで
  assert.equal((await put(c, rid, 'd15', 16)).status, 400);
  assert.equal((await put(c, rid, 'dend', 32)).status, 400);
  assert.equal((await put(c, rid, 'amount', -1)).status, 400);
  assert.equal((await put(c, rid, 'amount', 1.5)).status, 400);
  assert.equal((await put(c, rid, 'parts', 100)).status, 400);
  assert.equal((await put(c, rid, 'lawyer', 'yes')).status, 400);
  assert.equal((await put(c, rid, 'd10', 6)).status, 200);
  assert.equal((await put(c, rid, 'd15', 9)).status, 200);
  assert.equal((await put(c, rid, 'd15', 5)).status, 400); // 10日時点(6)より少ない
  assert.equal((await put(c, rid, 'amount', 120000)).status, 200);
  assert.equal((await put(c, rid, 'parts', 3)).status, 200);
  assert.equal((await put(c, rid, 'lawyer', true)).status, 200);
  const row = (await sheet(c, 1, CUR)).new.find((r) => r.name === '入力花子');
  assert.equal(row.vals[itemId('amount')], 120000);
  assert.equal(row.vals[itemId('lawyer')], 1);
  // 計算値は受け付けない
  assert.equal((await c('PUT', `/api/records/${rid}`, { vals: { cumulative: 99 } })).status, 400);
});

test('翌月: 通院日数・金額は0から、弁護士紹介済みだけ引き継ぎ、累計通院日数は積み上がる', async () => {
  const c = await client('b1@example.com');
  await c('POST', '/api/patients', newPatient(3, PREV, { name: '繰越', accident_date: `${PREV}-01`, first_visit: `${PREV}-02` }));
  const rid = (await sheet(c, 3, PREV)).new[0].record_id;
  await put(c, rid, 'dend', 12); await put(c, rid, 'amount', 80000); await put(c, rid, 'lawyer', true);
  let s = await sheet(c, 3, CUR);
  assert.equal(s.new.length, 0);
  let row = s.existing.find((r) => r.name === '繰越');
  assert.equal(row.state, 'pending');
  assert.equal(row.vals[itemId('amount')], 0);
  assert.equal(row.vals[itemId('dend')], 0);
  assert.equal(row.vals[itemId('lawyer')], 1);
  assert.equal(row.cumulative, 12);
  await put(c, row.record_id, 'dend', 7);
  row = (await sheet(c, 3, CUR)).existing.find((r) => r.name === '繰越');
  assert.equal(row.cumulative, 19);
  // 終了 → 同月は表示（合計から除外）、翌月は非表示
  await c('POST', `/api/records/${row.record_id}/state`, { state: 'ended' });
  s = await sheet(c, 3, CUR);
  assert.equal(s.existing.find((r) => r.name === '繰越').state, 'ended');
  assert.equal(s.totals.existing.cumulative, 0);
  assert.equal((await put(c, row.record_id, 'dend', 8)).status, 400);
  assert.equal((await sheet(c, 3, NEXT)).existing.find((r) => r.name === '繰越'), undefined);
});

test('事故日・初診日の訂正', async () => {
  const c = await client('a1@example.com');
  await c('POST', '/api/patients', newPatient(1, CUR, { name: '訂正', birth: '1971-01-01', accident_date: `${CUR}-05`, first_visit: `${CUR}-06` }));
  const row = (await sheet(c, 1, CUR)).new.find((r) => r.name === '訂正');
  assert.equal((await c('PUT', `/api/patients/${row.patient_id}`, { ym: CUR, first_visit: `${CUR}-04` })).status, 400); // 事故日より前
  assert.equal((await c('PUT', `/api/patients/${row.patient_id}`, { ym: CUR, accident_date: `${CUR}-03` })).status, 200);
  assert.equal((await sheet(c, 1, CUR)).new.find((r) => r.name === '訂正').accident_date, `${CUR}-03`);
});

test('権限: 他院・他社は閲覧/編集不可', async () => {
  const a1 = await client('a1@example.com');
  assert.equal((await a1('GET', `/api/sheet?clinic_id=2&ym=${CUR}`)).status, 403);
  assert.equal((await a1('GET', `/api/sheet?clinic_id=3&ym=${CUR}`)).status, 403);
  assert.equal((await a1('GET', '/api/manage')).status, 403);
  const aa = await client('a-admin@example.com');
  assert.equal((await aa('GET', `/api/sheet?clinic_id=2&ym=${CUR}`)).status, 200);
  assert.equal((await aa('GET', `/api/sheet?clinic_id=3&ym=${CUR}`)).status, 403);
  const rid = (await sheet(a1, 1, CUR)).new[0].record_id;
  const b1 = await client('b1@example.com');
  assert.equal((await put(b1, rid, 'amount', 1)).status, 403);
  assert.equal((await b1('POST', `/api/records/${rid}/state`, { state: 'ended' })).status, 403);
  assert.equal((await b1('POST', '/api/patients', newPatient(1, CUR))).status, 403);
});

test('管理: 会社管理者は自社に院/アカウントを追加可。項目設定は運営のみ', async () => {
  const aa = await client('a-admin@example.com');
  assert.equal((await aa('POST', '/api/clinics', { name: 'A3院', manager: '田中', company_id: 2 })).status, 200);
  const m = (await aa('GET', '/api/manage')).data;
  assert.ok(m.clinics.every((c) => c.company_id === 1) && m.clinics.some((c) => c.name === 'A3院'));
  const clinicId = m.clinics.find((c) => c.name === 'A3院').id;
  assert.equal((await aa('POST', '/api/users', { email: 'a3@example.com', role: 'clinic_staff', clinic_id: clinicId })).status, 200);
  assert.equal((await aa('POST', '/api/users', { email: 'x@example.com', role: 'admin' })).status, 403);
  assert.equal((await aa('POST', '/api/users', { email: 'y@example.com', role: 'clinic_staff', clinic_id: 3 })).status, 400);
  assert.equal((await aa('PUT', '/api/company-items', { company_id: 1, item_id: 1, enabled: false })).status, 403);
  assert.equal((await aa('POST', '/api/items', { label: 'x' })).status, 403);
});

test('マスター更新は全社に反映 / 会社別の項目オン・オフ / 追加項目', async () => {
  const ad = await client('admin@example.com');
  await ad('PUT', `/api/items/${itemId('amount')}`, { label: '請求金額（円）' });
  await ad('PUT', '/api/company-items', { company_id: 2, item_id: itemId('parts'), enabled: false });
  const b1 = await client('b1@example.com');
  let s = await sheet(b1, 3, CUR);
  assert.ok(s.items.some((i) => i.label === '請求金額（円）'));
  assert.ok(!s.items.some((i) => i.key === 'parts')); // B社は請求部位数をオフ
  const rid = s.new.concat(s.existing)[0].record_id;
  assert.equal((await put(b1, rid, 'parts', 2)).status, 400); // オフの項目には書けない
  const a1 = await client('a1@example.com');
  assert.ok((await sheet(a1, 1, CUR)).items.some((i) => i.key === 'parts')); // A社は使用中のまま
  await ad('POST', '/api/items', { label: '備考件数', type: 'number' });
  await ad('PUT', '/api/company-items', { company_id: 2, item_id: db.prepare('SELECT MAX(id) m FROM items').get().m, enabled: true });
  assert.equal((await sheet(b1, 3, CUR)).items.at(-1).label, '備考件数');
});

test('不正な年月・先の月は拒否', async () => {
  const a1 = await client('a1@example.com');
  assert.equal((await a1('GET', `/api/sheet?clinic_id=1&ym=2026-13`)).status, 400);
  assert.equal((await a1('GET', `/api/sheet?clinic_id=1&ym=2099-01`)).status, 400);
});

test('2か月経過でロック、解除は運営のみ', async () => {
  const a1 = await client('a1@example.com');
  assert.equal((await sheet(a1, 1, ymOf(-2))).locked, false); // 2か月前はまだ編集可
  db.prepare("INSERT INTO persons(company_id,seq,name,birth) VALUES (1,900,'古い','1950-01-01')").run();
  const pid = db.prepare('SELECT id FROM persons WHERE seq=900').get().id;
  const cid = db.prepare(`INSERT INTO patients(person_id,company_id,clinic_id,accident_no,accident_date,first_visit,first_month) VALUES (?,1,1,1,?,?,?)`).run(pid, `${OLD}-01`, `${OLD}-02`, OLD).lastInsertRowid;
  const rid = db.prepare("INSERT INTO records(patient_id,ym,state) VALUES (?,?,'confirmed')").run(cid, OLD).lastInsertRowid;
  assert.equal((await sheet(a1, 1, OLD)).locked, true);
  assert.equal((await put(a1, rid, 'amount', 1)).status, 423);
  assert.equal((await a1('POST', `/api/records/${rid}/state`, { state: 'ended' })).status, 423);
  assert.equal((await a1('POST', '/api/patients', newPatient(1, OLD, { name: '追加' }))).status, 423);
  assert.equal((await a1('PUT', `/api/patients/${cid}`, { ym: OLD, first_visit: `${OLD}-05` })).status, 423);
  assert.equal((await a1('POST', '/api/lock', { clinic_id: 1, ym: OLD, locked: false })).status, 403);
  const aa = await client('a-admin@example.com');
  assert.equal((await aa('POST', '/api/lock', { clinic_id: 1, ym: OLD, locked: false })).status, 403);
  const ad = await client('admin@example.com');
  assert.equal((await ad('POST', '/api/lock', { clinic_id: 1, ym: OLD, locked: false })).status, 200);
  assert.equal((await put(a1, rid, 'amount', 1)).status, 200);
  assert.equal((await ad('POST', '/api/lock', { clinic_id: 1, ym: OLD, locked: true })).status, 200);
  assert.equal((await put(a1, rid, 'amount', 2)).status, 423);
});

test('患者一覧: 検索・絞り込み・累計・権限', async () => {
  const c = await client('a2@example.com'); // A2院（clinic 2）
  await c('POST', '/api/patients', newPatient(2, PREV, { name: '一覧 一郎', birth: '1960-03-03', accident_date: `${PREV}-02`, first_visit: `${PREV}-04` }));
  await c('POST', '/api/patients', newPatient(2, PREV, { name: '一覧 二郎', birth: '1961-03-03', accident_date: `${PREV}-02`, first_visit: `${PREV}-04` }));
  const ids = (await sheet(c, 2, PREV)).new;
  const r1 = ids.find((r) => r.name === '一覧 一郎').record_id;
  await put(c, r1, 'dend', 10); await put(c, r1, 'amount', 50000); await put(c, r1, 'lawyer', true);
  const cur = (await sheet(c, 2, CUR)).existing.find((r) => r.name === '一覧 一郎');
  await put(c, cur.record_id, 'dend', 6); await put(c, cur.record_id, 'amount', 30000);
  const two = (await sheet(c, 2, CUR)).existing.find((r) => r.name === '一覧 二郎');
  await c('POST', `/api/records/${two.record_id}/state`, { state: 'ended' });

  const all = (await c('GET', '/api/patients')).data;
  const one = all.find((r) => r.name === '一覧 一郎');
  assert.deepEqual([one.cum_days, one.cum_amount, one.lawyer, one.status], [16, 80000, 1, 'active']);
  assert.equal(all.find((r) => r.name === '一覧 二郎').status, 'ended');
  assert.deepEqual((await c('GET', '/api/patients?q=' + encodeURIComponent('一郎'))).data.map((r) => r.name), ['一覧 一郎']);
  assert.ok((await c('GET', '/api/patients?status=ended')).data.every((r) => r.status === 'ended'));
  assert.ok((await c('GET', '/api/patients?lawyer=1')).data.every((r) => r.lawyer === 1));
  // 経過
  const h = (await c('GET', `/api/patients/${one.patient_id}/history`)).data;
  assert.deepEqual(h.rows.map((r) => r.ym), [PREV, CUR]);
  // 権限: 院担当者は自院のみ。他院・他社の患者は見えない
  assert.ok(all.every((r) => r.clinic_id === 2));
  assert.equal((await c('GET', '/api/patients?clinic_id=1')).status, 403);
  const b1 = await client('b1@example.com');
  assert.equal((await b1('GET', `/api/patients/${one.patient_id}/history`)).status, 403);
  assert.ok((await b1('GET', '/api/patients')).data.every((r) => r.clinic_id === 3));
  // 会社管理者は自社の全院
  const aa = await client('a-admin@example.com');
  assert.ok(new Set((await aa('GET', '/api/patients')).data.map((r) => r.clinic_id)).size >= 2);
});

test('集計: 権限の範囲だけ、終了を除く', async () => {
  const c = await client('a2@example.com');
  const sm = (await c('GET', `/api/summary?ym=${CUR}`)).data;
  assert.equal(sm.rows.length, 1);
  const r = sm.rows[0];
  assert.deepEqual([r.clinic_name, r.patients, r.new_patients, r.ended], ['A2院', 1, 0, 1]); // 一郎のみ継続、二郎は終了
  assert.deepEqual([r.dend, r.amount, r.lawyer], [6, 30000, 1]);
  const ad = await client('admin@example.com');
  assert.equal((await ad('GET', `/api/summary?ym=${CUR}`)).data.rows.length, db.prepare('SELECT COUNT(*) n FROM clinics').get().n);
  const b1 = await client('b1@example.com');
  assert.ok((await b1('GET', `/api/summary?ym=${CUR}`)).data.rows.every((x) => x.company_id === 2));
  assert.equal((await c('GET', '/api/summary?ym=2099-01')).status, 400);
  assert.equal((await (await client())('GET', `/api/summary?ym=${CUR}`)).status, 401);
});

// ---- 締め ----
const closeBody = (clinic, ym, note) => ({ clinic_id: clinic, ym, ...(note !== undefined ? { note } : {}) });
const fillAll = async (c, rid) => { for (const [k, v] of [['d10', 3], ['d15', 5], ['d20', 8], ['dend', 11], ['amount', 100000], ['parts', 2]]) assert.equal((await put(c, rid, k, v)).status, 200); };

test('締め: 未入力は missing に出る。0 は入力済み、消すと未入力に戻る。チェック項目は対象外', async () => {
  const c = await client('a-admin@example.com');
  await c('POST', '/api/patients', newPatient(1, PREV, { name: '締め 一', birth: '1950-01-01' }));
  let row = (await sheet(c, 1, PREV)).new.find((r) => r.name === '締め 一');
  assert.deepEqual(row.missing.sort(), ['d10', 'd15', 'd20', 'dend', 'amount', 'parts'].map(itemId).sort());
  await put(c, row.record_id, 'd10', 0);
  row = (await sheet(c, 1, PREV)).new.find((r) => r.name === '締め 一');
  assert.ok(!row.missing.includes(itemId('d10'))); // 0日も入力済み
  assert.ok(!row.missing.includes(itemId('lawyer')));
  await put(c, row.record_id, 'd10', '');
  row = (await sheet(c, 1, PREV)).new.find((r) => r.name === '締め 一');
  assert.ok(row.missing.includes(itemId('d10')));
});

test('締め: 当月は締められない。未入力があると締められず、事情を書けば締められる。締め後は編集不可', async () => {
  const c = await client('a2@example.com'); // A2院 (clinic 2)
  const M = ymOf(-2);
  assert.equal((await c('POST', '/api/closes', closeBody(2, CUR))).status, 400); // 当月
  await c('POST', '/api/patients', newPatient(2, M, { name: '締め 二', birth: '1951-01-01', accident_date: `${M}-01`, first_visit: `${M}-02` }));
  const rid = (await sheet(c, 2, M)).new.find((r) => r.name === '締め 二').record_id;
  let r = await c('POST', '/api/closes', closeBody(2, M));
  assert.equal(r.status, 400); assert.match(r.data.error, /未入力のある患者が1名/);
  await c('PUT', `/api/records/${rid}/note`, { note: '   ' }); // 空白だけは事情にならない
  assert.equal((await c('POST', '/api/closes', closeBody(2, M))).status, 400);
  assert.equal((await c('PUT', `/api/records/${rid}/note`, { note: 'x'.repeat(201) })).status, 400);
  assert.equal((await c('PUT', `/api/records/${rid}/note`, { note: '請求金額・部位数は保険会社と協議中' })).status, 200);
  const s1 = await sheet(c, 2, M);
  assert.deepEqual([s1.check.missing_rows, s1.check.excused_rows, s1.check.pending], [0, 1, 0]);
  assert.equal((await c('POST', '/api/closes', closeBody(2, M))).status, 200);
  // 締め後
  const s2 = await sheet(c, 2, M);
  assert.equal(s2.close.closed_by, 'A2院 担当');
  assert.equal((await put(c, rid, 'dend', 5)).status, 423);
  assert.equal((await c('PUT', `/api/records/${rid}/note`, { note: 'y' })).status, 423);
  assert.equal((await c('POST', `/api/records/${rid}/state`, { state: 'ended' })).status, 423);
  assert.equal((await c('POST', '/api/patients', newPatient(2, M, { name: '遅れて追加' }))).status, 423);
  assert.equal((await c('POST', '/api/closes', closeBody(2, M))).status, 409); // 二重に締められない
  // 解除は運営のみ。解除すると編集できる
  assert.equal((await c('POST', '/api/closes/reopen', closeBody(2, M))).status, 403);
  const aa = await client('a-admin@example.com');
  assert.equal((await aa('POST', '/api/closes/reopen', closeBody(2, M))).status, 403);
  const ad = await client('admin@example.com');
  assert.equal((await ad('POST', '/api/closes/reopen', closeBody(2, M))).status, 200);
  assert.equal((await put(c, rid, 'dend', 5)).status, 200);
  assert.equal((await sheet(c, 2, M)).close, null);
});

test('締め: 全項目を入力すれば事情なしで締められる。未確認の既存患者がいると締められない', async () => {
  const c = await client('b1@example.com');
  const M = ymOf(-2);
  await c('POST', '/api/patients', newPatient(3, M, { name: '全部入力', birth: '1952-01-01', accident_date: `${M}-01`, first_visit: `${M}-02` }));
  const rid = (await sheet(c, 3, M)).new.find((r) => r.name === '全部入力').record_id;
  // B社は請求部位数をオフにしている（別テスト）ので、有効な項目だけ入力する
  const vals = { d10: 3, d15: 5, d20: 8, dend: 11, amount: 100000, parts: 2 };
  for (const it of (await sheet(c, 3, M)).items.filter((i) => i.type === 'number')) assert.equal((await c('PUT', `/api/records/${rid}`, { vals: { [it.id]: vals[it.key] ?? 1 } })).status, 200); // 追加項目も含め全部入力
  // 翌月に引き継がれる既存患者（未確認）
  const N = ymOf(-1);
  const sn = await sheet(c, 3, N);
  assert.ok(sn.existing.some((r) => r.name === '全部入力' && r.state === 'pending'));
  assert.equal((await c('POST', '/api/closes', closeBody(3, N))).status, 400); // N月は未確認・未入力あり
  assert.equal((await c('POST', '/api/closes', closeBody(3, M))).status, 200); // M月は入力済みで事情なし
  assert.equal((await sheet(c, 3, M)).close.note, '');
});

test('締め: 患者0名の月は事情が必要', async () => {
  const c = await client('a2@example.com');
  const Z = ymOf(-3); // A2院 clinic 2 は Z 月に患者がいない
  const s = await sheet(c, 2, Z);
  assert.equal(s.check.zero, true);
  let r = await c('POST', '/api/closes', closeBody(2, Z));
  assert.equal(r.status, 400); assert.match(r.data.error, /患者が0名/);
  assert.equal((await c('POST', '/api/closes', closeBody(2, Z, '院の改装で休診'))).status, 200);
  assert.equal((await sheet(c, 2, Z)).close.note, '院の改装で休診');
  // 集計に締め状況が出る
  assert.equal((await c('GET', `/api/summary?ym=${Z}`)).data.rows[0].closed, true);
});

test('締め: 他院は締められない', async () => {
  const b1 = await client('b1@example.com');
  assert.equal((await b1('POST', '/api/closes', closeBody(1, ymOf(-2)))).status, 403);
  assert.equal((await b1('PUT', '/api/records/1/note', { note: 'x' })).status, 403);
});
