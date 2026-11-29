// フロントエンド（依存なし）。計算値はすべてサーバーが返すため、画面上で数式を編集する手段は存在しない。
const $app = document.getElementById('app');
const ROLE = { admin: '運営（自社）', company_admin: '会社管理者', clinic_staff: '院担当者' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const yen = (n) => Number(n).toLocaleString('ja-JP');
const curYm = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const shiftYm = (ym, d) => { const [y, m] = ym.split('-').map(Number); const t = new Date(y, m - 1 + d, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; };

// 年月は年・月の2つの選択肢、日付は「2026-11-03」形式の文字入力にする
// （スマホによってはブラウザ標準の月・日付ピッカーが空白で表示されるため）
function monthSelect(id, ym) {
  const [y, m] = ym.split('-').map(Number), cy = Number(curYm().slice(0, 4));
  const ys = []; for (let v = cy - 4; v <= cy + 1; v++) ys.push(v);
  if (!ys.includes(y)) ys.push(y);
  return `<span class="ymsel" id="${id}"><select data-y aria-label="年">${ys.map((v) => `<option value="${v}" ${v === y ? 'selected' : ''}>${v}年</option>`).join('')}</select>`
    + `<select data-m aria-label="月">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i + 1 === m ? 'selected' : ''}>${i + 1}月</option>`).join('')}</select></span>`;
}
const monthValue = (id) => { const el = document.getElementById(id); return `${el.querySelector('[data-y]').value}-${String(el.querySelector('[data-m]').value).padStart(2, '0')}`; };
const dateInput = (attrs) => `<input type="text" inputmode="numeric" maxlength="10" placeholder="2026-11-03" pattern="\\d{4}-\\d{2}-\\d{2}" autocomplete="off" ${attrs}>`;

async function api(method, url, body) {
  if (globalThis.__localApi) return globalThis.__localApi.call(method, url, body); // 体験版（ブラウザ内で完結）
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `エラー (${res.status})`); e.status = res.status; throw e; }
  return data;
}

const S = { me: null, tab: 'sheet', cl: { clinic: '', q: '', status: '', lawyer: '', list: null, history: null }, sm: null, clinics: [], clinicId: null, ym: curYm(), sheet: null, manage: null, error: '' };

async function boot() {
  try { S.me = await api('GET', '/api/me'); } catch { S.me = null; }
  if (!S.me) return renderLogin();
  S.clinics = await api('GET', '/api/clinics');
  S.clinicId = S.clinicId || S.clinics[0]?.id || null;
  await loadSheet();
}

async function renderLogin() {
  let users = [];
  try { users = await api('GET', '/api/dev-users'); } catch { /* 本番では無効 */ }
  $app.innerHTML = `<div class="login section card">
    <h2>患者管理シート</h2>
    <p class="sub">役割を選んで試せます（本番では「Googleでログイン」になります）</p>
    ${users.map((u) => `<button class="ghost" data-email="${esc(u.email)}"><b>${esc(u.name)}</b><br><span class="sub">${esc(u.email)} ／ ${ROLE[u.role]}</span></button>`).join('')}
    <div class="err" id="err"></div></div>`;
  $app.querySelectorAll('[data-email]').forEach((b) => b.onclick = async () => {
    try { await api('POST', '/api/login', { email: b.dataset.email }); await boot(); }
    catch (e) { document.getElementById('err').textContent = e.message; }
  });
}

async function loadSheet(error = null, info = '') {
  S.error = error || '';
  S.info = info;
  S.sheet = null;
  if (S.clinicId) {
    try { S.sheet = await api('GET', `/api/sheet?clinic_id=${S.clinicId}&ym=${S.ym}`); }
    catch (e) { S.error = e.message; }
  }
  render();
}

function render() {
  const canManage = S.me.role !== 'clinic_staff';
  $app.innerHTML = `
    <header><h1>患者管理シート</h1>
      ${globalThis.__localApi ? '<span class="tag pending" title="このブラウザの中だけで動いています">体験版</span><button class="ghost" id="reset">サンプルに戻す</button>' : ''}
      <span class="who">${esc(S.me.name)}（${ROLE[S.me.role]}）</span>
      <button class="ghost" id="logout">ログアウト</button></header>
    <nav><button data-tab="sheet" class="${S.tab === 'sheet' ? 'on' : ''}">月次シート</button>
      <button data-tab="patients" class="${S.tab === 'patients' ? 'on' : ''}">患者一覧</button>
      <button data-tab="summary" class="${S.tab === 'summary' ? 'on' : ''}">集計</button>
      ${canManage ? `<button data-tab="manage" class="${S.tab === 'manage' ? 'on' : ''}">管理</button>` : ''}</nav>
    <main id="main"></main>`;
  const reset = document.getElementById('reset');
  if (reset) reset.onclick = async () => { globalThis.__localApi.reset(); S.sheet = null; S.cl.history = null; S.cl.list = null; await boot(); };
  document.getElementById('logout').onclick = async () => { await api('POST', '/api/logout'); S.me = null; renderLogin(); };
  $app.querySelectorAll('[data-tab]').forEach((b) => b.onclick = async () => {
    S.tab = b.dataset.tab;
    if (S.tab === 'manage') S.manage = await api('GET', '/api/manage');
    if (S.tab === 'patients') await loadPatients();
    if (S.tab === 'summary') await loadSummary();
    render();
  });
  if (S.tab === 'manage') renderManage();
  else if (S.tab === 'patients') renderPatients();
  else if (S.tab === 'summary') renderSummary();
  else renderSheet();
}

// ---------------- 月次シート ----------------
function renderSheet() {
  const main = document.getElementById('main');
  const sh = S.sheet;
  main.innerHTML = `
    <div class="bar">
      <select id="clinic">${S.clinics.map((c) => `<option value="${c.id}" ${c.id === S.clinicId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <button class="ghost" id="prev">◀</button>
      ${monthSelect('ym', S.ym)}
      <button class="ghost" id="next" aria-label="翌月">▶</button>
      <button class="ghost" id="today" ${S.ym === curYm() ? 'disabled' : ''}>当月</button>
    </div>
    <div class="err" id="err">${esc(S.error)}</div>
    ${S.info ? `<div class="note">${esc(S.info)}</div>` : ''}
    ${sh ? sheetHtml(sh) : ''}`;
  document.getElementById('clinic').onchange = (e) => { S.clinicId = Number(e.target.value); loadSheet(); };
  document.getElementById('ym').onchange = () => { S.ym = monthValue('ym'); loadSheet(); };
  document.getElementById('prev').onclick = () => { S.ym = shiftYm(S.ym, -1); loadSheet(); };
  document.getElementById('next').onclick = () => { S.ym = shiftYm(S.ym, 1); loadSheet(); };
  document.getElementById('today').onclick = () => { S.ym = curYm(); loadSheet(); };
  if (!sh) return;
  const fail = (e) => { document.getElementById('err').textContent = e.message; };
  main.querySelectorAll('input[data-rec]').forEach((inp) => inp.onchange = async () => {
    const value = inp.type === 'checkbox' ? inp.checked : inp.value;
    try { await api('PUT', `/api/records/${inp.dataset.rec}`, { vals: { [inp.dataset.item]: value } }); await loadSheet(); } catch (e) { fail(e); await loadSheet(e.message); }
  });
  main.querySelectorAll('input[data-note]').forEach((inp) => inp.onchange = async () => {
    try { await api('PUT', `/api/records/${inp.dataset.note}/note`, { note: inp.value }); await loadSheet(); } catch (e) { await loadSheet(e.message); }
  });
  const goto = document.getElementById('goto-miss');
  if (goto) goto.onclick = () => main.querySelector('td.miss:not(.excused)')?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  const closeBtn = document.getElementById('close-btn');
  if (closeBtn) closeBtn.onclick = async () => {
    const zn = document.getElementById('zero-note');
    if (zn && !zn.value.trim()) return fail(new Error('患者が0名の事情を記載してください'));
    try { await api('POST', '/api/closes', { clinic_id: S.clinicId, ym: S.ym, note: zn ? zn.value : '' }); await loadSheet(null, `${S.ym} を締めました`); } catch (e) { fail(e); }
  };
  const reopen = document.getElementById('reopen');
  if (reopen) reopen.onclick = async () => { try { await api('POST', '/api/closes/reopen', { clinic_id: S.clinicId, ym: S.ym }); await loadSheet(null, `${S.ym} の締めを解除しました`); } catch (e) { fail(e); } };
  main.querySelectorAll('input[data-patient]').forEach((inp) => inp.onchange = async () => {
    try { await api('PUT', `/api/patients/${inp.dataset.patient}`, { ym: S.ym, [inp.dataset.field]: inp.value }); await loadSheet(); } catch (e) { await loadSheet(e.message); }
  });
  main.querySelectorAll('button[data-state]').forEach((b) => b.onclick = async () => {
    try { await api('POST', `/api/records/${b.dataset.rec}/state`, { state: b.dataset.state }); await loadSheet(); } catch (e) { fail(e); }
  });
  main.querySelectorAll('button[data-lock]').forEach((b) => b.onclick = async () => {
    try { await api('POST', '/api/lock', { clinic_id: S.clinicId, ym: S.ym, locked: b.dataset.lock === '1' }); await loadSheet(); } catch (e) { fail(e); }
  });
  const form = document.getElementById('add');
  if (form) form.onsubmit = async (ev) => {
    ev.preventDefault();
    const body = { clinic_id: S.clinicId, ym: S.ym, name: form.name.value, birth: form.birth.value, accident_date: form.accident_date.value, first_visit: form.first_visit.value };
    try {
      const r = await api('POST', '/api/patients', body);
      await loadSheet(null, r.existing_person ? `既存の患者「${body.name}」に、${r.accident_no}件目の事故として追加しました` : '');
    } catch (e) { fail(e); }
  };
}

function closePanel(sh) {
  const c = sh.check, admin = S.me.role === 'admin';
  if (sh.close) {
    const t = new Date(sh.close.closed_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<section class="card close done"><h2>✓ ${esc(sh.ym)} は締め済みです</h2>
      <p class="sub">${esc(t)}　${esc(sh.close.closed_by)}${sh.close.note ? `<br>患者が0名の事情：${esc(sh.close.note)}` : ''}</p>
      ${admin ? '<button class="ghost" id="reopen">締めを解除（運営）</button>' : '<p class="sub">修正が必要な場合は運営にご連絡ください。</p>'}</section>`;
  }
  const li = (ok, text) => `<li class="${ok ? 'ok' : 'ng'}"><b>${ok ? '✓' : '✗'}</b> ${text}</li>`;
  const list = [
    li(c.can_close_now, c.can_close_now ? '月が終わっています' : '月がまだ終わっていません（締めは月が終わってから）'),
    li(!c.pending, c.pending ? `継続か終了が未確認の患者が ${c.pending} 名います` : '未確認の患者はいません'),
    li(!c.missing_rows, c.missing_rows ? `未入力のある患者が ${c.missing_rows} 名います（赤い欄を入力するか、右端に事情を記載）` : `未入力はありません${c.excused_rows ? `（事情を記載済み ${c.excused_rows} 名）` : ''}`)
      + (c.missing_rows ? `<ul class="who">${[...sh.new, ...sh.existing].filter((r) => r.missing.length && !r.note.trim()).map((r) => `<li>${esc(r.name)}：${r.missing.map((id) => esc(sh.items.find((i) => i.id === id).label)).join('、')}</li>`).join('')}</ul><button class="ghost" id="goto-miss">未入力の欄へ移動</button>` : ''),
  ];
  if (c.zero) list.push(li(false, 'この月の患者が0名です。入力漏れでないことを確認し、事情を記載してください'));
  const blocked = !c.can_close_now || c.pending || c.missing_rows;
  return `<section class="card close"><h2>月の締め</h2>
    <p class="sub">月が終わったら、入力漏れがないことを確認して締めます。締めた月は修正できなくなります。</p>
    <ul class="checks">${list.join('')}</ul>
    ${c.zero ? '<input type="text" id="zero-note" maxlength="200" placeholder="例: 院の改装のため休診" aria-label="患者が0名の事情" class="wide">' : ''}
    <button class="btn" id="close-btn" ${blocked ? 'disabled' : ''}>この月を締める</button></section>`;
}

const DAY_MAX = { d10: 10, d15: 15, d20: 20, dend: 31, parts: 99 };
function sheetHtml(sh) {
  const showCum = sh.items.some((i) => i.key === 'dend');
  const head = `<th>ID</th><th>氏名</th><th>生年月日</th><th>事故日</th><th>初診日</th>
    ${sh.items.map((i) => `<th class="${i.type === 'check' ? 'chk' : 'num'}">${esc(i.label)}</th>`).join('')}${showCum ? '<th class="num">累計通院日数</th>' : ''}<th>未入力の事情</th>`;
  const frozen = sh.locked || !!sh.close; // ロック中・締め済みは入力不可
  const row = (r, existing) => {
    const ended = r.state === 'ended';
    const ro = ended || frozen; // 終了済み・ロック・締め済みは入力不可
    const date = (field, v) => ro ? `<td>${esc(v)}</td>` : `<td>${dateInput(`data-patient="${r.patient_id}" data-field="${field}" value="${esc(v)}" aria-label="${field === 'accident_date' ? '事故日' : '初診日'}"`)}</td>`;
    const cell = (i) => {
      const v = r.vals[i.id], at = `data-rec="${r.record_id}" data-item="${i.id}"`;
      if (i.type === 'check') return `<td class="chk"><input type="checkbox" ${at} ${v ? 'checked' : ''} ${ro ? 'disabled' : ''} aria-label="${esc(i.label)}"></td>`;
      // 未入力（0 を入力した場合は入力済み）は淡い赤。事情を記載済みなら淡い黄色
      const miss = r.missing.includes(i.id), cls = `num${miss ? ` miss${r.note.trim() ? ' excused' : ''}` : ''}`;
      return ro ? `<td class="${cls}">${miss ? '' : yen(v)}</td>` : `<td class="${cls}"><input type="number" min="0" step="1" ${DAY_MAX[i.key] ? `max="${DAY_MAX[i.key]}"` : ''} ${at} value="${miss ? '' : v}" ${miss ? 'aria-invalid="true"' : ''}></td>`;
    };
    return `<tr class="${ended ? 'ended' : ''}"><td>${esc(r.code)}</td><td>${esc(r.name)}${r.multi ? ` <span class="tag ended">事故${r.accident_no}件目</span>` : ''}</td><td>${esc(r.birth)}</td>
      ${date('accident_date', r.accident_date)}${date('first_visit', r.first_visit)}
      ${sh.items.map(cell).join('')}
      ${showCum ? `<td class="calc">${r.cumulative}</td>` : ''}
      <td class="why">${r.missing.length || r.note ? (frozen ? esc(r.note) : `<input type="text" data-note="${r.record_id}" maxlength="200" placeholder="例: 請求金額は協議中" value="${esc(r.note)}" aria-label="未入力の事情">`) : ''}</td>
      ${existing ? `<td><span class="tag ${r.state}">${{ pending: '未確認', confirmed: '継続', ended: '終了' }[r.state]}</span></td>
        <td>${frozen ? '' : ended ? `<button class="ghost" data-rec="${r.record_id}" data-state="pending">終了を取消</button>`
          : `${r.state === 'pending' ? `<button class="btn" data-rec="${r.record_id}" data-state="confirmed">継続</button> ` : ''}<button class="ghost danger" data-rec="${r.record_id}" data-state="ended">終了</button>`}</td>` : ''}
    </tr>`;
  };
  // 合計行: 数値項目は合計、チェック項目は件数
  const sumRow = (label, t, extraCols) => `<tr class="sum"><td colspan="5">${label}</td>
    ${sh.items.map((i) => `<td class="${i.type === 'check' ? 'chk' : 'num'}">${i.type === 'check' ? `${t.vals[i.id]}件` : yen(t.vals[i.id])}</td>`).join('')}${showCum ? `<td class="num">${t.cumulative}</td>` : ''}${extraCols}</tr>`;
  const pendingCount = sh.existing.filter((r) => r.state === 'pending').length;
  const lockBar = sh.locked
    ? `<div class="note">この月は編集ロック中です（月が終わって2か月経過）。${S.me.role === 'admin' ? `<button class="ghost" data-lock="0">ロックを解除</button>` : '修正が必要な場合は運営にご連絡ください。'}</div>`
    : (S.me.role === 'admin' && sh.past ? `<div class="note">この月は運営によりロック解除中です。<button class="ghost" data-lock="1">再ロック</button></div>` : '');
  return `${closePanel(sh)}${lockBar}
    <section class="card"><h2>新規患者（今月から通院）</h2><p class="sub">${esc(sh.clinic.name)} ／ ${esc(sh.ym)}</p>
      ${sh.new.length ? `<table><thead><tr>${head}</tr></thead><tbody>${sh.new.map((r) => row(r, false)).join('')}${sumRow('小計', sh.totals.new, '<td></td>')}</tbody></table>` : '<div class="empty">新規の患者はありません</div>'}
      ${frozen ? '' : `<form id="add" class="inline-form">
        <input name="name" placeholder="氏名" aria-label="氏名" required maxlength="50">
        <label class="f">生年月日${dateInput('name="birth" required')}</label>
        <label class="f">事故日${dateInput('name="accident_date" required')}</label>
        <label class="f">初診日${dateInput('name="first_visit" required')}</label>
        <button class="btn">患者を追加</button></form>
      <p class="sub">同じ氏名・生年月日の患者がいる場合は同一人物として、その人の新しい事故として追加されます。</p>`}
    </section>
    <section class="card"><h2>既存患者（先月以前から継続）</h2>
      <p class="sub">通院日数・請求金額・請求部位数は毎月0から入力します（累計通院日数は自動集計）。弁護士紹介済みは前月の状態を引き継ぎます。通院を続けている患者は「継続」、通院をやめた患者は「終了」を押してください。</p>
      ${pendingCount ? `<div class="note">未確認の患者が ${pendingCount} 名います</div>` : ''}
      ${sh.existing.length ? `<table><thead><tr>${head}<th>状態</th><th></th></tr></thead><tbody>${sh.existing.map((r) => row(r, true)).join('')}${sumRow('小計（終了を除く）', sh.totals.existing, '<td></td><td></td><td></td>')}</tbody></table>` : '<div class="empty">既存の患者はありません</div>'}
    </section>
    <section class="card"><h2>院合計</h2><table><thead><tr><th colspan="5"></th>${sh.items.map((i) => `<th class="${i.type === 'check' ? 'chk' : 'num'}">${esc(i.label)}</th>`).join('')}${showCum ? '<th class="num">累計通院日数</th>' : ''}</tr></thead>
      <tbody>${sumRow('新規 + 既存（終了を除く）', sh.totals.all, '')}</tbody></table></section>`;
}

// ---------------- 患者一覧 ----------------
async function loadPatients() {
  const c = S.cl;
  const qs = new URLSearchParams({ q: c.q, status: c.status, lawyer: c.lawyer });
  if (c.clinic) qs.set('clinic_id', c.clinic);
  c.list = await api('GET', `/api/patients?${qs}`);
}

function renderPatients() {
  const c = S.cl, main = document.getElementById('main');
  const multi = S.clinics.length > 1;
  main.innerHTML = `
    <form class="bar" id="cl-filter">
      ${multi ? `<select name="clinic"><option value="">すべての院</option>${S.clinics.map((x) => `<option value="${x.id}" ${String(x.id) === String(c.clinic) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
      <input name="q" value="${esc(c.q)}" placeholder="氏名で検索" aria-label="氏名で検索">
      <select name="status"><option value="">すべての状態</option><option value="active" ${c.status === 'active' ? 'selected' : ''}>通院中</option><option value="ended" ${c.status === 'ended' ? 'selected' : ''}>終了</option></select>
      <select name="lawyer"><option value="">弁護士紹介：すべて</option><option value="1" ${c.lawyer === '1' ? 'selected' : ''}>紹介済み</option><option value="0" ${c.lawyer === '0' ? 'selected' : ''}>未紹介</option></select>
      <button class="btn">絞り込む</button>
    </form>
    <div class="err" id="err"></div>
    <section class="card"><h2>患者一覧</h2><p class="sub">${c.list.length} 件。累計は、これまでの全期間の合計です。</p>
      ${c.list.length ? `<table><thead><tr><th>ID</th><th>氏名</th>${multi ? '<th>院</th>' : ''}<th>事故日</th><th>初診日</th><th>状態</th><th class="chk">弁護士紹介</th><th class="num">累計通院日数</th><th class="num">累計請求金額</th><th>最終入力月</th><th></th></tr></thead><tbody>
      ${c.list.map((r) => `<tr><td>${esc(r.code)}</td><td>${esc(r.name)}</td>${multi ? `<td>${esc(r.clinic_name)}</td>` : ''}<td>${esc(r.accident_date)}</td><td>${esc(r.first_visit)}</td>
        <td><span class="tag ${r.status === 'ended' ? 'ended' : 'confirmed'}">${r.status === 'ended' ? `終了（${esc(r.ended_month)}）` : '通院中'}</span></td>
        <td class="chk">${r.lawyer ? '✓' : '−'}</td><td class="num">${r.cum_days}</td><td class="num">${yen(r.cum_amount)}</td><td>${esc(r.last_ym ?? '')}</td>
        <td><button class="ghost" data-hist="${r.patient_id}">経過を見る</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">該当する患者はありません</div>'}
    </section>
    <div id="hist"></div>`;
  const f = document.getElementById('cl-filter');
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    Object.assign(c, { clinic: d.clinic ?? '', q: d.q, status: d.status, lawyer: d.lawyer, history: null });
    try { await loadPatients(); renderPatients(); } catch (e) { document.getElementById('err').textContent = e.message; }
  };
  main.querySelectorAll('[data-hist]').forEach((b) => b.onclick = async () => {
    try { c.history = await api('GET', `/api/patients/${b.dataset.hist}/history`); renderHistory(); } catch (e) { document.getElementById('err').textContent = e.message; }
  });
  if (c.history) renderHistory();
}

function renderHistory() {
  const h = S.cl.history;
  const th = (i) => `<th class="${i.type === 'check' ? 'chk' : 'num'}">${esc(i.label)}</th>`;
  document.getElementById('hist').innerHTML = `<section class="card"><h2>${esc(h.patient.name)}　月別の経過</h2>
    <p class="sub">事故日 ${esc(h.patient.accident_date)} ／ 初診日 ${esc(h.patient.first_visit)}</p>
    <table><thead><tr><th>月</th>${h.items.map(th).join('')}<th>状態</th></tr></thead><tbody>
    ${h.rows.map((r) => `<tr><td>${esc(r.ym)}</td>${h.items.map((i) => `<td class="${i.type === 'check' ? 'chk' : 'num'}">${i.type === 'check' ? (r.vals[i.id] ? '✓' : '−') : yen(r.vals[i.id])}</td>`).join('')}
      <td><span class="tag ${r.state}">${{ pending: '未確認', confirmed: '継続', ended: '終了' }[r.state]}</span></td></tr>`).join('')}</tbody></table></section>`;
  document.getElementById('hist').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------------- 集計 ----------------
async function loadSummary(ym = S.sm?.ym ?? curYm()) {
  S.sm = await api('GET', `/api/summary?ym=${ym}`);
}

function renderSummary() {
  const sm = S.sm, main = document.getElementById('main');
  const num = (v) => (v == null ? '−' : yen(v));
  const add = (a, b) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));
  const FIELDS = ['patients', 'new_patients', 'ended', 'dend', 'amount', 'parts', 'lawyer'];
  const total = (rows) => rows.reduce((t, r) => { for (const f of FIELDS) t[f] = add(t[f], r[f]); return t; }, {});
  const line = (label, r, cls = '', company = '') => `<tr class="${cls}"><td>${esc(company)}</td><td>${esc(label)}</td><td class="num">${num(r.patients)}</td><td class="num">${num(r.new_patients)}</td><td class="num">${num(r.ended)}</td>
    <td class="num">${num(r.dend)}</td><td class="num">${num(r.amount)}</td><td class="num">${num(r.parts)}</td><td class="num">${r.lawyer == null ? '−' : `${r.lawyer}件（${r.patients ? Math.round((r.lawyer / r.patients) * 100) : 0}%）`}</td><td>${r.closed === undefined ? '' : r.closed ? '<span class="tag confirmed">締め済み</span>' : sm.ym < curYm() ? '<span class="tag pending">未締め</span>' : '<span class="tag ended">入力中</span>'}</td></tr>`;
  const groups = [...new Set(sm.rows.map((r) => r.company_id))].map((id) => sm.rows.filter((r) => r.company_id === id));
  let body = '';
  for (const g of groups) {
    for (const r of g) body += line(r.clinic_name, r, '', r.company_name);
    if (g.length > 1) body += line('小計', total(g), 'sum', g[0].company_name);
  }
  if (groups.length > 1) body += line('全社合計', total(sm.rows), 'sum');
  main.innerHTML = `
    <div class="bar"><button class="ghost" id="sm-prev">◀</button>${monthSelect('sm-ym', sm.ym)}<button class="ghost" id="sm-next" aria-label="翌月">▶</button><button class="ghost" id="sm-today" ${sm.ym === curYm() ? 'disabled' : ''}>当月</button></div>
    <div class="err" id="err"></div>
    <section class="card"><h2>月別集計</h2><p class="sub">終了した患者は含みません。通院日数は「末日」時点の合計です。</p>
      <table><thead><tr><th>会社</th><th>院</th><th class="num">患者数</th><th class="num">うち新規</th><th class="num">終了</th><th class="num">通院日数（末日）</th><th class="num">請求金額</th><th class="num">請求部位数</th><th class="num">弁護士紹介済み</th><th>締め</th></tr></thead>
      <tbody>${body}</tbody></table></section>`;
  const go = async (ym) => { try { await loadSummary(ym); renderSummary(); } catch (e) { document.getElementById('err').textContent = e.message; } };
  document.getElementById('sm-prev').onclick = () => go(shiftYm(sm.ym, -1));
  document.getElementById('sm-next').onclick = () => go(shiftYm(sm.ym, 1));
  document.getElementById('sm-today').onclick = () => go(curYm());
  document.getElementById('sm-ym').onchange = () => go(monthValue('sm-ym'));
}

// ---------------- 管理 ----------------
function renderManage() {
  const m = S.manage;
  const main = document.getElementById('main');
  const isAdmin = S.me.role === 'admin';
  const coName = (id) => esc(m.companies.find((c) => c.id === id)?.name ?? '-');
  const clName = (id) => esc(m.clinics.find((c) => c.id === id)?.name ?? '-');
  const companyOpts = m.companies.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  main.innerHTML = `
    <div class="err" id="err"></div>
    ${isAdmin ? `<section class="card"><h2>マスター項目</h2><p class="sub">名称を変更すると全社に反映されます。会社ごとの使用可否はチェックで設定します。</p>
      <table><thead><tr><th>項目</th>${m.companies.map((c) => `<th>${esc(c.name)}</th>`).join('')}</tr></thead><tbody>
      ${m.items.map((i) => `<tr><td><input data-item-label="${i.id}" value="${esc(i.label)}"> <span class="tag ended">${i.type === 'check' ? 'チェック' : '数値'}</span></td>
        ${m.companies.map((c) => `<td><input type="checkbox" data-ci="${c.id}:${i.id}" ${m.company_items.some((x) => x.company_id === c.id && x.item_id === i.id) ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}
      </tbody></table>
      <form class="inline-form" id="f-item"><input name="label" placeholder="新しい項目名" required><select name="type"><option value="number">数値</option><option value="check">チェック</option></select><button class="btn">項目を追加</button></form></section>` : ''}
    <div class="grid">
      ${isAdmin ? `<section class="card"><h2>会社</h2><table><tbody>${m.companies.map((c) => `<tr><td>${esc(c.name)}</td></tr>`).join('')}</tbody></table>
        <form class="inline-form" id="f-company"><input name="name" placeholder="会社名" required><button class="btn">会社を追加</button></form></section>` : ''}
      <section class="card"><h2>院</h2><p class="sub">院の追加は会社管理者でも行えます。</p>
        <table><tbody>${m.clinics.map((c) => `<tr><td>${coName(c.company_id)}</td><td>${esc(c.name)}</td><td>${esc(c.manager)}</td></tr>`).join('')}</tbody></table>
        <form class="inline-form" id="f-clinic">${isAdmin ? `<select name="company_id">${companyOpts}</select>` : ''}
          <input name="name" placeholder="院名" required><input name="manager" placeholder="担当者"><button class="btn">院を追加</button></form></section>
    </div>
    <section class="card"><h2>アカウント（Googleアカウント）</h2><p class="sub">ここに登録したGoogleアカウントだけがログインでき、権限に応じた範囲のみ閲覧・編集できます。</p>
      <table><thead><tr><th>メール</th><th>名前</th><th>権限</th><th>会社</th><th>院</th></tr></thead><tbody>
      ${m.users.map((u) => `<tr><td>${esc(u.email)}</td><td>${esc(u.name)}</td><td>${ROLE[u.role]}</td><td>${u.company_id ? coName(u.company_id) : '-'}</td><td>${u.clinic_id ? clName(u.clinic_id) : '-'}</td></tr>`).join('')}</tbody></table>
      <form class="inline-form" id="f-user"><input name="email" type="email" placeholder="メールアドレス" required><input name="name" placeholder="名前">
        <select name="role">${isAdmin ? '<option value="admin">運営（自社）</option>' : ''}<option value="company_admin">会社管理者</option><option value="clinic_staff" selected>院担当者</option></select>
        ${isAdmin ? `<select name="company_id">${companyOpts}</select>` : ''}
        <select name="clinic_id">${m.clinics.map((c) => `<option value="${c.id}">${coName(c.company_id)} / ${esc(c.name)}</option>`).join('')}</select>
        <button class="btn">アカウントを追加</button></form></section>`;
  const fail = (e) => { document.getElementById('err').textContent = e.message; };
  const reload = async () => { S.manage = await api('GET', '/api/manage'); S.clinics = await api('GET', '/api/clinics'); renderManage(); };
  const submit = (id, url, build) => { const f = document.getElementById(id); if (f) f.onsubmit = async (ev) => { ev.preventDefault(); try { await api('POST', url, build(Object.fromEntries(new FormData(f)))); await reload(); } catch (e) { fail(e); } }; };
  submit('f-item', '/api/items', (d) => d);
  submit('f-company', '/api/companies', (d) => d);
  submit('f-clinic', '/api/clinics', (d) => d);
  submit('f-user', '/api/users', (d) => d);
  main.querySelectorAll('[data-item-label]').forEach((i) => i.onchange = async () => { try { await api('PUT', `/api/items/${i.dataset.itemLabel}`, { label: i.value }); await reload(); } catch (e) { fail(e); } });
  main.querySelectorAll('[data-ci]').forEach((i) => i.onchange = async () => {
    const [company_id, item_id] = i.dataset.ci.split(':');
    try { await api('PUT', '/api/company-items', { company_id, item_id, enabled: i.checked }); await reload(); } catch (e) { fail(e); }
  });
}

boot();
