// ブラウザ内だけで動く体験版のデータ層とAPI。server.js と同じ画面APIを、サーバー・DBなしで実装している。
// データはブラウザの localStorage に保存（使えない環境ではメモリのみ）。本番の仕様確認と操作の体験用。
export function createLocalApi(storage, now = () => new Date()) {
  const KEY = 'chiryoin-demo-v3';
  const err = (status, message) => Object.assign(new Error(message), { status });
  const bad = (m) => err(400, m);
  const forbidden = (m = '権限がありません') => err(403, m);
  const notFound = (m = '見つかりません') => err(404, m);

  // ---- 年月 ----
  const ymRe = /^\d{4}-(0[1-9]|1[0-2])$/;
  const nextYm = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
  const curYm = () => { const d = now(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const addYm = (ym, n) => { for (let i = 0; i < n; i++) ym = nextYm(ym); return ym; };
  const subYm = (ym, n) => { const [y, m] = ym.split('-').map(Number); const t = new Date(y, m - 1 - n, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; };
  const LOCK_MONTHS = 2;
  const daysIn = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

  // ---- データ ----
  const ITEMS = [
    ['d10', '通院日数（10日時点）', 'number', 0], ['d15', '通院日数（15日時点）', 'number', 0],
    ['d20', '通院日数（20日時点）', 'number', 0], ['dend', '通院日数（末日）', 'number', 0],
    ['amount', '請求金額', 'number', 0], ['parts', '請求部位数', 'number', 0], ['lawyer', '弁護士紹介済み', 'check', 1],
  ];
  function seedData() {
    const db = { n: { company: 2, clinic: 3, item: 7, person: 0, patient: 0, record: 0 }, unlocks: [], closes: [] };
    db.companies = [{ id: 1, name: 'A社' }, { id: 2, name: 'B社' }];
    db.clinics = [{ id: 1, company_id: 1, name: 'A院', manager: '山田' }, { id: 2, company_id: 1, name: 'A2院', manager: '佐藤' }, { id: 3, company_id: 2, name: 'B院', manager: '鈴木' }];
    db.items = ITEMS.map(([key, label, type, carry], i) => ({ id: i + 1, key, label, type, carry }));
    db.company_items = db.companies.flatMap((c) => db.items.map((i) => ({ company_id: c.id, item_id: i.id })));
    db.users = [
      ['admin@example.com', '運営 管理者', 'admin', null, null], ['a-admin@example.com', 'A社 管理者', 'company_admin', 1, null],
      ['a1@example.com', 'A院 担当', 'clinic_staff', 1, 1], ['a2@example.com', 'A2院 担当', 'clinic_staff', 1, 2],
      ['b-admin@example.com', 'B社 管理者', 'company_admin', 2, null], ['b1@example.com', 'B院 担当', 'clinic_staff', 2, 3],
    ].map(([email, name, role, company_id, clinic_id]) => ({ email, name, role, company_id, clinic_id }));
    db.persons = []; db.patients = []; db.records = [];
    // サンプルの患者（実行日からの相対月）
    const cur = curYm(), p1 = subYm(cur, 1), p2 = subYm(cur, 2);
    const id = (k) => item(db, k).id;
    const add = (clinic, name, birth, accident, first, firstMonth, recs) => {
      const cl = db.clinics.find((c) => c.id === clinic);
      let p = db.persons.find((x) => x.company_id === cl.company_id && x.name === name && x.birth === birth);
      if (!p) { p = { id: ++db.n.person, company_id: cl.company_id, seq: db.persons.filter((x) => x.company_id === cl.company_id).length + 1, name, birth }; db.persons.push(p); }
      const c = { id: ++db.n.patient, person_id: p.id, company_id: cl.company_id, clinic_id: clinic, accident_no: db.patients.filter((x) => x.person_id === p.id).length + 1, accident_date: accident, first_visit: first, first_month: firstMonth, ended_month: null };
      db.patients.push(c);
      for (const [ym, v] of recs) {
        const keys = ['d10', 'd15', 'd20', 'dend', 'amount', 'parts', 'lawyer'];
        const vals = {};
        keys.forEach((k, i) => { if (v[i] !== null) vals[id(k)] = v[i]; }); // null = 未入力（サンプル）
        db.records.push({ id: ++db.n.record, patient_id: c.id, ym, state: 'confirmed', note: '', vals });
      }
    };
    add(1, '田中 美咲', '1990-06-15', `${p2}-03`, `${p2}-06`, p2, [[p2, [4, 7, 10, 14, 150000, 3, 0]], [p1, [3, 6, 9, 12, 128000, 3, 1]]]);
    add(1, '山田 太郎', '1975-04-02', `${p1}-05`, `${p1}-08`, p1, [[p1, [5, 8, 12, 15, 168000, 3, 1]]]);
    add(1, '山田 太郎', '1975-04-02', `${cur}-02`, `${cur}-04`, cur, [[cur, [2, 0, 0, 0, 0, 1, 0]]]); // 同じ人の2件目の事故
    add(1, '佐藤 花子', '1988-09-10', `${p1}-12`, `${p1}-13`, p1, [[p1, [4, 7, 10, 13, null, null, 0]]]); // 請求金額・部位数は未入力（締めのデモ用）
    add(2, '鈴木 一郎', '1968-11-23', `${p1}-02`, `${p1}-03`, p1, [[p1, [3, 5, 8, 9, 90000, 2, 0]]]);
    add(3, '高橋 次郎', '1982-01-30', `${p1}-10`, `${p1}-11`, p1, [[p1, [5, 9, 13, 16, 176000, 4, 1]]]);
    return db;
  }
  const item = (db, key) => db.items.find((i) => i.key === key);

  let db = null;
  let email = null;
  const read = () => { try { const t = storage.get(KEY); return t ? JSON.parse(t) : null; } catch { return null; } };
  const write = () => { try { storage.set(KEY, JSON.stringify(db)); } catch { /* 保存できなくても動作は続ける */ } };
  db = read() || seedData();
  try { email = storage.get(KEY + '-user') || null; } catch { email = null; }
  const setEmail = (e) => { email = e; try { e ? storage.set(KEY + '-user', e) : storage.remove(KEY + '-user'); } catch { /* 保存できなくても動作は続ける */ } };

  // ---- 権限 ----
  const me = () => (email ? db.users.find((u) => u.email === email) || null : null);
  const requireAuth = (u) => { if (!u) throw err(401, 'ログインしてください'); return u; };
  function clinicOf(u, clinicId) {
    const c = db.clinics.find((x) => x.id === Number(clinicId));
    if (!c) throw notFound('院が見つかりません');
    const ok = u.role === 'admin' || (u.role === 'company_admin' && u.company_id === c.company_id) || (u.role === 'clinic_staff' && u.clinic_id === c.id);
    if (!ok) throw forbidden();
    return c;
  }
  const scopedClinics = (u) => db.clinics.filter((c) => u.role === 'admin' || (u.role === 'company_admin' ? c.company_id === u.company_id : c.id === u.clinic_id));
  const enabledItems = (companyId) => db.items.filter((i) => db.company_items.some((ci) => ci.company_id === companyId && ci.item_id === i.id)).map(({ id, key, label, type }) => ({ id, key, label, type }));
  const coName = (id) => db.companies.find((c) => c.id === id)?.name ?? '';

  // ---- ロック ----
  const isLocked = (clinicId, ym) => curYm() > addYm(ym, LOCK_MONTHS) && !db.unlocks.some((u) => u.clinic_id === clinicId && u.ym === ym);
  const closeOf = (clinicId, ym) => db.closes.find((x) => x.clinic_id === clinicId && x.ym === ym);
  const assertEditable = (clinicId, ym) => {
    if (isLocked(clinicId, ym)) throw err(423, `${ym} は編集ロックされています。解除は運営にご依頼ください`);
    if (closeOf(clinicId, ym)) throw err(423, `${ym} は締め済みです。修正が必要な場合は運営に締めの解除をご依頼ください`);
  };

  // ---- 検証 ----
  const DAY_KEYS = ['d10', 'd15', 'd20', 'dend'];
  const maxOf = (key, ym) => ({ d10: 10, d15: 15, d20: 20, dend: daysIn(ym), parts: 99 }[key] ?? 99_999_999);
  function mergeVals(items, vals, input, ym) {
    for (const [id, raw] of Object.entries(input || {})) {
      const it = items.find((i) => String(i.id) === String(id));
      if (!it) throw bad('この会社では使用できない項目です');
      if (it.type === 'check') {
        if (raw !== true && raw !== false && raw !== 0 && raw !== 1) throw bad(`${it.label}の値が不正です`);
        vals[it.id] = raw ? 1 : 0;
      } else if (raw === '' || raw === null) {
        delete vals[it.id]; // 入力を消して「未入力」に戻す
      } else {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 0) throw bad(`${it.label}は0以上の整数で入力してください`);
        if (n > maxOf(it.key, ym)) throw bad(`${it.label}は${maxOf(it.key, ym).toLocaleString('ja-JP')}以下で入力してください`);
        vals[it.id] = n;
      }
    }
    let prev = 0, prevLabel = '';
    for (const key of DAY_KEYS) {
      const it = items.find((i) => i.key === key);
      if (!it) continue;
      const v = Number(vals[it.id] || 0);
      if (v > 0 && v < prev) throw bad(`${it.label}が${prevLabel}より少なくなっています`);
      if (v > 0) { prev = v; prevLabel = it.label; }
    }
    return vals;
  }
  function checkAccidentDates(accident, firstVisit) {
    if (!isDate(accident)) throw bad('事故日を正しく入力してください');
    if (!isDate(firstVisit)) throw bad('初診日を正しく入力してください');
    if (firstVisit < accident) throw bad('初診日が事故日より前になっています');
  }

  // ---- 月次シート ----
  function carryOver(clinicId, ym) {
    const carryIds = db.items.filter((i) => i.carry).map((i) => String(i.id));
    for (const c of db.patients) {
      if (c.clinic_id !== clinicId || !(c.first_month < ym) || (c.ended_month && c.ended_month < ym)) continue;
      if (db.records.some((r) => r.patient_id === c.id && r.ym === ym)) continue;
      const prev = db.records.filter((r) => r.patient_id === c.id && r.ym < ym).sort((a, b) => (a.ym < b.ym ? 1 : -1))[0];
      const vals = {};
      for (const k of carryIds) if (prev && prev.vals[k] !== undefined) vals[k] = prev.vals[k];
      db.records.push({ id: ++db.n.record, patient_id: c.id, ym, vals, state: 'pending', note: '' });
    }
  }
  const codeOf = (companyId, p, c) => `C${companyId}-${String(p.seq).padStart(4, '0')}-${c.accident_no}`;
  function buildSheet(clinic, ym) {
    carryOver(clinic.id, ym);
    const items = enabledItems(clinic.company_id);
    const dend = items.find((i) => i.key === 'dend');
    const patientIds = new Set(db.patients.filter((c) => c.clinic_id === clinic.id).map((c) => c.id));
    const cumulative = {};
    if (dend) for (const r of db.records) if (patientIds.has(r.patient_id) && r.ym <= ym) cumulative[r.patient_id] = (cumulative[r.patient_id] || 0) + Number(r.vals[dend.id] || 0);
    const accidentCount = {};
    for (const c of db.patients) if (c.company_id === clinic.company_id) accidentCount[c.person_id] = (accidentCount[c.person_id] || 0) + 1;
    const rows = db.records.filter((r) => r.ym === ym && patientIds.has(r.patient_id)).map((r) => {
      const c = db.patients.find((x) => x.id === r.patient_id), p = db.persons.find((x) => x.id === c.person_id);
      const shown = {};
      for (const it of items) shown[it.id] = Number(r.vals[it.id] || 0);
      const missing = items.filter((i) => i.type === 'number' && r.vals[i.id] === undefined).map((i) => i.id);
      return { missing, note: r.note || '', record_id: r.id, patient_id: c.id, person_id: p.id, seq: p.seq, code: codeOf(clinic.company_id, p, c), name: p.name, birth: p.birth,
        accident_date: c.accident_date, first_visit: c.first_visit, accident_no: c.accident_no, multi: accidentCount[p.id] > 1, vals: shown,
        cumulative: cumulative[c.id] || 0, state: r.state, isNew: c.first_month === ym };
    }).sort((a, b) => a.seq - b.seq || a.accident_no - b.accident_no);
    const sum = (list) => {
      const t = { cumulative: 0, vals: {} };
      for (const it of items) t.vals[it.id] = 0;
      for (const r of list) { t.cumulative += r.cumulative; for (const it of items) t.vals[it.id] += r.vals[it.id]; }
      return t;
    };
    const live = (l) => l.filter((r) => r.state !== 'ended');
    const newP = rows.filter((r) => r.isNew), existing = rows.filter((r) => !r.isNew);
    const closed = closeOf(clinic.id, ym);
    const check = { can_close_now: ym < curYm(), zero: rows.length === 0, pending: rows.filter((r) => r.state === 'pending').length,
      missing_rows: rows.filter((r) => r.missing.length && !r.note.trim()).length, excused_rows: rows.filter((r) => r.missing.length && r.note.trim()).length };
    return { clinic, ym, items, locked: isLocked(clinic.id, ym), past: curYm() > addYm(ym, LOCK_MONTHS), new: newP, existing,
      close: closed ? { closed_at: closed.closed_at, closed_by: db.users.find((u) => u.email === closed.closed_by)?.name ?? closed.closed_by, note: closed.note } : null, check,
      totals: { new: sum(live(newP)), existing: sum(live(existing)), all: sum(live(rows)) } };
  }
  function recordOf(u, id) {
    const r = db.records.find((x) => x.id === Number(id));
    if (!r) throw notFound();
    const c = db.patients.find((x) => x.id === r.patient_id);
    clinicOf(u, c.clinic_id);
    return { r, c };
  }

  // ---- ルート ----
  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler });

  route('POST', '/api/login', ({ body }) => {
    const u = db.users.find((x) => x.email === String(body.email || '').toLowerCase());
    if (!u) throw err(401, '登録されていないアカウントです');
    setEmail(u.email);
    return u;
  });
  route('POST', '/api/logout', () => { setEmail(null); return { ok: true }; });
  route('GET', '/api/dev-users', () => db.users.map(({ email: e, name, role }) => ({ email: e, name, role })));
  route('GET', '/api/me', ({ user }) => requireAuth(user));
  route('GET', '/api/clinics', ({ user }) => scopedClinics(requireAuth(user)));

  route('GET', '/api/sheet', ({ user, query }) => {
    requireAuth(user);
    const clinic = clinicOf(user, query.clinic_id);
    if (!ymRe.test(query.ym || '')) throw bad('年月の形式が不正です');
    if (query.ym > nextYm(curYm())) throw bad('翌月より先のシートは作成できません');
    return buildSheet(clinic, query.ym);
  });

  route('POST', '/api/patients', ({ user, body }) => {
    requireAuth(user);
    const clinic = clinicOf(user, body.clinic_id);
    const name = String(body.name || '').trim();
    const birth = String(body.birth || '');
    if (!name || name.length > 50) throw bad('氏名を入力してください（50文字以内）');
    if (!isDate(birth)) throw bad('生年月日を正しく入力してください');
    if (!ymRe.test(body.ym || '')) throw bad('年月の形式が不正です');
    assertEditable(clinic.id, body.ym);
    checkAccidentDates(body.accident_date, body.first_visit);
    if (body.first_visit.slice(0, 7) > body.ym) throw bad('初診日がこの月より後になっています');
    let p = db.persons.find((x) => x.company_id === clinic.company_id && x.name === name && x.birth === birth);
    const existingPerson = !!p;
    if (!p) {
      const seq = Math.max(0, ...db.persons.filter((x) => x.company_id === clinic.company_id).map((x) => x.seq)) + 1;
      p = { id: ++db.n.person, company_id: clinic.company_id, seq, name, birth };
      db.persons.push(p);
    } else if (db.patients.some((c) => c.person_id === p.id && c.accident_date === body.accident_date)) {
      throw err(409, '同じ患者・同じ事故日の登録が既にあります');
    }
    const accidentNo = Math.max(0, ...db.patients.filter((c) => c.person_id === p.id).map((c) => c.accident_no)) + 1;
    const c = { id: ++db.n.patient, person_id: p.id, company_id: clinic.company_id, clinic_id: clinic.id, accident_no: accidentNo, accident_date: body.accident_date, first_visit: body.first_visit, first_month: body.ym, ended_month: null };
    db.patients.push(c);
    db.records.push({ id: ++db.n.record, patient_id: c.id, ym: body.ym, vals: {}, state: 'confirmed', note: '' });
    return { ok: true, existing_person: existingPerson, accident_no: accidentNo };
  });

  route('PUT', '/api/patients/:id', ({ user, params, body }) => {
    requireAuth(user);
    const c = db.patients.find((x) => x.id === Number(params.id));
    if (!c) throw notFound();
    clinicOf(user, c.clinic_id);
    if (!ymRe.test(body.ym || '')) throw bad('年月の形式が不正です');
    assertEditable(c.clinic_id, body.ym);
    const accident = body.accident_date ?? c.accident_date, firstVisit = body.first_visit ?? c.first_visit;
    checkAccidentDates(accident, firstVisit);
    if (db.patients.some((x) => x.person_id === c.person_id && x.accident_date === accident && x.id !== c.id)) throw err(409, '同じ患者・同じ事故日の登録が既にあります');
    c.accident_date = accident; c.first_visit = firstVisit;
    return { ok: true };
  });

  route('PUT', '/api/records/:id', ({ user, params, body }) => {
    requireAuth(user);
    const { r, c } = recordOf(user, params.id);
    assertEditable(c.clinic_id, r.ym);
    if (r.state === 'ended') throw bad('終了した患者は編集できません');
    r.vals = mergeVals(enabledItems(c.company_id), { ...r.vals }, body.vals, r.ym);
    return { ok: true };
  });

  route('POST', '/api/records/:id/state', ({ user, params, body }) => {
    requireAuth(user);
    const { r, c } = recordOf(user, params.id);
    if (!['confirmed', 'ended', 'pending'].includes(body.state)) throw bad('state が不正です');
    assertEditable(c.clinic_id, r.ym);
    r.state = body.state;
    c.ended_month = body.state === 'ended' ? r.ym : null;
    if (body.state !== 'ended') db.records = db.records.filter((x) => !(x.patient_id === c.id && x.ym > r.ym && x.state === 'pending'));
    return { ok: true };
  });

  route('PUT', '/api/records/:id/note', ({ user, params, body }) => {
    requireAuth(user);
    const { r, c } = recordOf(user, params.id);
    assertEditable(c.clinic_id, r.ym);
    const note = String(body.note ?? '').trim();
    if (note.length > 200) throw bad('事情は200文字以内で入力してください');
    r.note = note;
    return { ok: true };
  });
  route('POST', '/api/closes', ({ user, body }) => {
    requireAuth(user);
    const clinic = clinicOf(user, body.clinic_id);
    const ym = body.ym;
    if (!ymRe.test(ym || '')) throw bad('年月の形式が不正です');
    const note = String(body.note ?? '').trim();
    if (note.length > 200) throw bad('事情は200文字以内で入力してください');
    if (closeOf(clinic.id, ym)) throw err(409, `${ym} は既に締め済みです`);
    if (ym >= curYm()) throw bad('締めは月が終わってから行えます');
    const { check } = buildSheet(clinic, ym);
    const problems = [];
    if (check.pending) problems.push(`継続か終了が未確認の患者が${check.pending}名います`);
    if (check.missing_rows) problems.push(`未入力のある患者が${check.missing_rows}名います（入力するか、事情を記載してください）`);
    if (check.zero && !note) problems.push('この月の患者が0名です（事情を記載してください）');
    if (problems.length) throw bad(`締められません：${problems.join('／')}`);
    db.closes.push({ clinic_id: clinic.id, ym, closed_by: user.email, closed_at: now().toISOString(), note: check.zero ? note : '' });
    return { ok: true };
  });
  route('POST', '/api/closes/reopen', ({ user, body }) => {
    if (requireAuth(user).role !== 'admin') throw forbidden();
    const clinic = clinicOf(user, body.clinic_id);
    if (!ymRe.test(body.ym || '')) throw bad('年月の形式が不正です');
    db.closes = db.closes.filter((x) => !(x.clinic_id === clinic.id && x.ym === body.ym));
    return { ok: true };
  });
  route('POST', '/api/lock', ({ user, body }) => {
    if (requireAuth(user).role !== 'admin') throw forbidden();
    const clinic = clinicOf(user, body.clinic_id);
    if (!ymRe.test(body.ym || '')) throw bad('年月の形式が不正です');
    db.unlocks = db.unlocks.filter((u) => !(u.clinic_id === clinic.id && u.ym === body.ym));
    if (!body.locked) db.unlocks.push({ clinic_id: clinic.id, ym: body.ym });
    return { ok: true };
  });

  // 患者一覧・経過・集計
  route('GET', '/api/patients', ({ user, query }) => {
    requireAuth(user);
    const clinics = query.clinic_id ? [clinicOf(user, query.clinic_id)] : scopedClinics(user);
    const ids = new Set(clinics.map((c) => c.id));
    const dend = item(db, 'dend').id, amount = item(db, 'amount').id, lawyer = item(db, 'lawyer').id;
    const q = String(query.q || '').trim().toLowerCase();
    const out = [];
    for (const c of db.patients.filter((x) => ids.has(x.clinic_id)).sort((a, b) => db.persons.find((p) => p.id === a.person_id).seq - db.persons.find((p) => p.id === b.person_id).seq || a.accident_no - b.accident_no)) {
      const p = db.persons.find((x) => x.id === c.person_id);
      const recs = db.records.filter((r) => r.patient_id === c.id).sort((a, b) => (a.ym < b.ym ? -1 : 1));
      const last = recs.at(-1);
      const row = { patient_id: c.id, code: codeOf(c.company_id, p, c), clinic_id: c.clinic_id, clinic_name: clinics.find((x) => x.id === c.clinic_id).name, name: p.name, birth: p.birth,
        accident_date: c.accident_date, first_visit: c.first_visit, status: c.ended_month ? 'ended' : 'active', ended_month: c.ended_month,
        lawyer: last && Number(last.vals[lawyer]) ? 1 : 0, cum_days: recs.reduce((a, r) => a + Number(r.vals[dend] || 0), 0),
        cum_amount: recs.reduce((a, r) => a + Number(r.vals[amount] || 0), 0), last_ym: last?.ym ?? null, months: recs.length };
      if (q && !row.name.toLowerCase().includes(q)) continue;
      if (query.status && row.status !== query.status) continue;
      if (query.lawyer !== undefined && query.lawyer !== '' && String(row.lawyer) !== query.lawyer) continue;
      out.push(row);
    }
    return out;
  });
  route('GET', '/api/patients/:id/history', ({ user, params }) => {
    requireAuth(user);
    const c = db.patients.find((x) => x.id === Number(params.id));
    if (!c) throw notFound();
    clinicOf(user, c.clinic_id);
    const p = db.persons.find((x) => x.id === c.person_id), items = enabledItems(c.company_id);
    return { patient: { patient_id: c.id, name: p.name, birth: p.birth, accident_date: c.accident_date, first_visit: c.first_visit }, items,
      rows: db.records.filter((r) => r.patient_id === c.id).sort((a, b) => (a.ym < b.ym ? -1 : 1))
        .map((r) => ({ ym: r.ym, state: r.state, vals: Object.fromEntries(items.map((i) => [i.id, Number(r.vals[i.id] || 0)])) })) };
  });
  route('GET', '/api/summary', ({ user, query }) => {
    requireAuth(user);
    if (!ymRe.test(query.ym || '')) throw bad('年月の形式が不正です');
    if (query.ym > nextYm(curYm())) throw bad('翌月より先は集計できません');
    return { ym: query.ym, rows: scopedClinics(user).map((cl) => {
      carryOver(cl.id, query.ym);
      const items = enabledItems(cl.company_id);
      const ids = new Set(db.patients.filter((c) => c.clinic_id === cl.id).map((c) => c.id));
      const rows = db.records.filter((r) => r.ym === query.ym && ids.has(r.patient_id));
      const live = rows.filter((r) => r.state !== 'ended');
      const total = (key) => { const it = items.find((i) => i.key === key); return it ? live.reduce((a, r) => a + Number(r.vals[it.id] || 0), 0) : null; };
      return { clinic_id: cl.id, clinic_name: cl.name, company_id: cl.company_id, company_name: coName(cl.company_id), patients: live.length,
        new_patients: live.filter((r) => db.patients.find((c) => c.id === r.patient_id).first_month === query.ym).length, ended: rows.length - live.length,
        dend: total('dend'), amount: total('amount'), parts: total('parts'), lawyer: total('lawyer'), closed: !!closeOf(cl.id, query.ym) };
    }) };
  });

  // 管理
  route('GET', '/api/manage', ({ user }) => {
    requireAuth(user);
    if (user.role === 'clinic_staff') throw forbidden();
    const own = (x) => user.role === 'admin' || x.company_id === user.company_id;
    return { companies: db.companies.filter((c) => user.role === 'admin' || c.id === user.company_id), clinics: db.clinics.filter(own), users: db.users.filter(own), items: db.items, company_items: db.company_items.filter(own) };
  });
  route('POST', '/api/companies', ({ user, body }) => {
    if (requireAuth(user).role !== 'admin') throw forbidden();
    const name = String(body.name || '').trim();
    if (!name) throw bad('会社名を入力してください');
    const id = ++db.n.company;
    db.companies.push({ id, name });
    for (const i of db.items) db.company_items.push({ company_id: id, item_id: i.id });
    return { id };
  });
  route('POST', '/api/clinics', ({ user, body }) => {
    requireAuth(user);
    if (user.role === 'clinic_staff') throw forbidden();
    const companyId = user.role === 'admin' ? Number(body.company_id) : user.company_id;
    if (!db.companies.some((c) => c.id === companyId)) throw bad('会社が不正です');
    const name = String(body.name || '').trim();
    if (!name) throw bad('院名を入力してください');
    const id = ++db.n.clinic;
    db.clinics.push({ id, company_id: companyId, name, manager: String(body.manager || '').trim() });
    return { id };
  });
  route('POST', '/api/users', ({ user, body }) => {
    requireAuth(user);
    if (user.role === 'clinic_staff') throw forbidden();
    const em = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(em)) throw bad('メールアドレスが不正です');
    if (db.users.some((u) => u.email === em)) throw err(409, '既に登録されています');
    const name = String(body.name || '').trim() || em;
    let { role, company_id, clinic_id } = body;
    if (user.role === 'company_admin') { if (!['company_admin', 'clinic_staff'].includes(role)) throw forbidden(); company_id = user.company_id; }
    if (!['admin', 'company_admin', 'clinic_staff'].includes(role)) throw bad('権限が不正です');
    if (role === 'admin') { company_id = null; clinic_id = null; }
    else {
      if (!db.companies.some((c) => c.id === Number(company_id))) throw bad('会社が必要です');
      if (role === 'company_admin') clinic_id = null;
      else { const c = db.clinics.find((x) => x.id === Number(clinic_id)); if (!c || c.company_id !== Number(company_id)) throw bad('院が不正です'); }
    }
    db.users.push({ email: em, name, role, company_id: company_id == null ? null : Number(company_id), clinic_id: clinic_id == null ? null : Number(clinic_id) });
    return { ok: true };
  });
  route('POST', '/api/items', ({ user, body }) => {
    if (requireAuth(user).role !== 'admin') throw forbidden();
    const label = String(body.label || '').trim();
    if (!label) throw bad('項目名を入力してください');
    const id = ++db.n.item;
    db.items.push({ id, key: null, label, type: body.type === 'check' ? 'check' : 'number', carry: 0 });
    return { id };
  });
  route('PUT', '/api/items/:id', ({ user, params, body }) => {
    if (requireAuth(user).role !== 'admin') throw forbidden();
    const label = String(body.label || '').trim();
    if (!label) throw bad('項目名を入力してください');
    const it = db.items.find((i) => i.id === Number(params.id));
    if (!it) throw notFound();
    it.label = label;
    return { ok: true };
  });
  route('PUT', '/api/company-items', ({ user, body }) => {
    if (requireAuth(user).role !== 'admin') throw forbidden();
    const cid = Number(body.company_id), iid = Number(body.item_id);
    if (!db.companies.some((c) => c.id === cid) || !db.items.some((i) => i.id === iid)) throw bad('不正な指定です');
    db.company_items = db.company_items.filter((x) => !(x.company_id === cid && x.item_id === iid));
    if (body.enabled) db.company_items.push({ company_id: cid, item_id: iid });
    return { ok: true };
  });

  return {
    // サーバーの fetch と同じ形で呼ぶ。失敗時は変更を巻き戻す。
    async call(method, url, body = {}) {
      const u = new URL(url, 'http://local');
      const r = routes.find((x) => x.method === method && x.re.test(u.pathname));
      if (!r) throw notFound('API が見つかりません');
      const snap = JSON.stringify(db);
      try {
        const out = r.handler({ user: me(), body: JSON.parse(JSON.stringify(body ?? {})), query: Object.fromEntries(u.searchParams), params: u.pathname.match(r.re).groups || {} });
        write();
        return JSON.parse(JSON.stringify(out ?? {}));
      } catch (e) { db = JSON.parse(snap); throw e; }
    },
    reset() { db = seedData(); write(); },
  };
}
