'use strict';
const $ = q => document.querySelector(q);
const E = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const at = t => new Date(t).toLocaleString('en-GB', {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'});
const ready = /^https:/.test(CONFIG.url);
const sb = ready && supabase.createClient(CONFIG.url, CONFIG.key, {auth: {storage: sessionStorage, detectSessionInUrl: false}});
const EXAMS = ['Chest X-ray', 'Wrist X-ray', 'Other X-ray'];
const TPL = {
  'Normal chest': ['The lungs are clear. No consolidation, pleural effusion or pneumothorax. Normal heart size.', 'No acute cardiopulmonary abnormality.'],
  'Consolidation': ['Airspace opacity in the [zone]. No pleural effusion or pneumothorax. Normal heart size.', '[Zone] consolidation, in keeping with infection. Suggest clinical correlation.']
};
let me = null, page = 'login', mfa = null, list = [], cur = null, film = null, patients = [], F = {}, view = {b:100, c:100, z:1, i:false}, busy = false, last = Date.now();

const rpc = async (fn, args) => { const {data, error} = await sb.rpc(fn, args); if (error) throw error; return data; };
let timer; const say = m => { $('#say').textContent = m; clearTimeout(timer); timer = setTimeout(() => $('#say').textContent = '', 6000); };
const inp = (k, label, more = '') => `<label>${label}<input id="${k}" data-f="${k}" value="${E(F[k])}" ${more}></label>`;
const area = (k, label, rows = 3) => `<label>${label}<textarea id="${k}" data-f="${k}" rows="${rows}">${E(F[k])}</textarea></label>`;
const ck = (k, label) => `<label class="ck"><input type="checkbox" id="${k}" data-f="${k}" ${F[k] ? 'checked' : ''}><span>${label}</span></label>`;
const sel = (k, label, o) => `<label>${label}<select id="${k}" data-f="${k}">${o.map(x => `<option value="${E(x[0])}" ${F[k] === x[0] ? 'selected' : ''}>${E(x[1])}</option>`).join('')}</select></label>`;

// Sign-in ---------------------------------------------------------------------
async function enter() {
  me = await rpc('me') || {role: 'patient', name: '', code_ok: true};
  document.body.className = me.role;
  if (me.role !== 'patient' && !me.code_ok) {
    const {data} = await sb.auth.mfa.listFactors(), ok = data?.all?.find(f => f.status === 'verified');
    if (ok) mfa = {id: ok.id};
    else {
      for (const f of data?.all || []) await sb.auth.mfa.unenroll({factorId: f.id});
      const r = await sb.auth.mfa.enroll({factorType: 'totp', friendlyName: 'Authenticator'}); if (r.error) throw r.error;
      mfa = {id: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret};
    }
    F = {}; page = 'code'; return;
  }
  mfa = null; F = {}; page = 'home'; if (me.role !== 'system_admin') await load();
}
async function leave(msg) { await sb.auth.signOut(); me = cur = film = mfa = null; list = []; patients = []; F = {}; page = 'login'; document.body.className = ''; if (msg) say(msg); }
async function load() { list = await rpc('list_cases'); }
async function open(id) {
  cur = await rpc('open_case', {p_case: id}); film = null; view = {b:100, c:100, z:1, i:false}; F = {summary: cur?.summary || '', visit: cur?.ask_visit || false}; page = 'case';
  if (!cur) { page = 'home'; return say('This case is not available to you.'); }
  if (me.role !== 'patient') {
    const {data} = await sb.storage.from('films').list(id);
    if (data?.length) film = (await sb.storage.from('films').createSignedUrl(id + '/' + data[0].name, 600)).data?.signedUrl;
  }
}

// Screens ---------------------------------------------------------------------
const bar = () => `<header><div><h1>${E(me.clinic || {radiologist: 'Reading room', patient: 'My results', system_admin: 'Administrator'}[me.role])}</h1><span>${E(me.name)}</span></div><div class="row"><button data-a="pw">Password</button><button data-a="out">Sign out</button></div></header><div class="demo">Test system. Invented data only. Do not enter real patients.</div>`;
const state = c => me.role === 'patient' ? (c.ready ? 'Result ready' : 'In progress') : c.critical_open ? '<span class="red">Critical, not acknowledged</span>'
  : {waiting: me.role === 'radiologist' && c.mine ? 'Claimed by you' : c.claimed ? 'Being read' : (c.urgent ? '<span class="red">Urgent, waiting</span>' : 'Waiting'), review: me.role === 'radiologist' ? 'With doctor' : 'Needs doctor review', released: 'Released'}[c.status];
const items = () => list.map(c => `<button data-a="open" data-v="${E(c.id)}" aria-current="${cur?.id === c.id}"><b>${E(c.patient || 'Case ' + c.case_no)}</b><span class="m">${E(c.exam)}${c.clinic ? ', ' + E(c.clinic) : ''}</span><span>${state(c)}</span><span class="m">${at(c.created_at)}</span></button>`).join('') || '<p class="m">No cases yet.</p>';
const rep = r => `<div><h3>Findings</h3><p class="pre">${E(r.findings)}</p></div><div><h3>Impression</h3><p class="pre">${E(r.impression)}</p></div>${r.addenda.map(a => `<div class="box"><h3>Addendum, ${at(a.at)}</h3><p class="pre">${E(a.body)}</p></div>`).join('')}<small>${E(r.radiologist)}, radiologist. Signed ${at(r.signed_at)}.</small><div><button data-a="pdf">Download PDF</button></div>`;
const viewer = () => film ? `<div class="st"><div class="film"><img id="film" src="${E(film)}" alt="Film for case ${cur.case_no}" style="${style()}"></div><div class="two"><label>Brightness<input type="range" data-r="b" min="40" max="220" value="${view.b}"></label><label>Contrast<input type="range" data-r="c" min="40" max="260" value="${view.c}"></label></div><div class="row"><button data-a="zin">Zoom in</button><button data-a="zout">Zoom out</button><button data-a="inv">Invert</button></div></div>` : '<div class="box"><p>No film attached.</p></div>';
const style = () => `width:${view.z * 100}%;max-width:none;filter:brightness(${view.b}%) contrast(${view.c}%) invert(${view.i ? 1 : 0})`;

function detail() {
  const c = cur, r = c.report;
  const head = `<div><button class="back" data-a="home">Back</button></div><div><h2>${E(c.patient.name)}</h2><p class="m">Case ${c.case_no}, ${E(c.exam)}, born ${E(c.patient.birth_date)}, ${E(c.patient.sex)}</p></div>`;
  if (me.role === 'patient') return `${head}<div class="box"><h3>From your doctor</h3><p class="pre">${E(c.summary)}</p></div>${c.ask_visit ? '<div class="alert"><b>Please visit your clinic.</b> Your doctor would like to discuss this result.</div>' : ''}<details><summary>Radiologist’s full report</summary><div class="st">${rep(r)}</div></details><p>If you feel worse, contact your clinic, or call 999 in an emergency.</p>`;
  let b = `<div><h3>History and question</h3><p>${E(c.history)} <b>${E(c.question)}</b></p></div>`;
  if (me.role === 'radiologist') b += r ? rep(r) + area('addendum', 'Addendum', 2) + '<div><button data-a="addendum">Add addendum</button></div><small>The doctor must review again before the patient sees the update.</small>'
    : `<div class="row">${Object.keys(TPL).map(t => `<button data-a="tpl" data-v="${t}">${t}</button>`).join('')}</div>${area('findings', 'Findings', 6)}${area('impression', 'Impression', 3)}${ck('critical', '<b>Critical finding.</b> The doctor must acknowledge it.')}${ck('read', 'I read the image myself and checked this report.')}<div class="row"><button class="go" data-a="sign">Sign and send to doctor</button><button data-a="giveback">Return to worklist</button></div>`;
  else if (!r) b += `<div class="box">Waiting for the radiologist.</div>${film ? '' : '<label>Attach film (JPG or PNG)<input type="file" id="late" accept="image/jpeg,image/png"></label><div><button data-a="attach">Attach film</button></div>'}`;
  else {
    const open = r.critical && !c.critical_ack_at;
    if (r.critical) b += `<div class="alert st"><p class="red">Critical finding</p>${open ? '<p>Contact the patient now.</p><div><button class="go" data-a="ack">Acknowledge and act</button></div>' : `<p>Acknowledged ${at(c.critical_ack_at)}.</p>`}</div>`;
    b += rep(r) + '<hr>' + (c.status === 'review' ? `${area('summary', 'Summary for the patient, in plain words', 4)}${ck('visit', 'Ask the patient to come in and discuss this result.')}${ck('seen', 'I have read the full report and this summary is accurate.')}<div><button class="go" data-a="release" ${open ? 'disabled' : ''}>Release to patient</button></div>` : `<div class="box"><h3>Released ${at(c.released_at)}</h3><p class="pre">${E(c.summary)}</p></div>`);
  }
  return `${head}<div class="v">${me.role === 'radiologist' ? viewer() + `<div class="st">${b}</div>` : `<div class="st">${b}</div>` + viewer()}</div>`;
}
const S = {
  login: () => `<main class="card st"><h1>Teleradiology test system</h1><p class="demo" style="border-radius:6px">Invented data only.</p>${ready ? `${inp('email', 'Email', 'type="email" autocomplete="username"')}<label>Password<input id="password" type="password" autocomplete="current-password"></label><button class="go" data-a="login">Sign in</button><small>Accounts are created by the administrator.</small>` : '<p>Add the project URL and publishable key to config.js first.</p>'}</main>`,
  code: () => `<main class="card st"><h1>${mfa.qr ? 'Set up your authenticator' : 'Enter your code'}</h1>${mfa.qr ? `<p>Scan this with Google Authenticator or Microsoft Authenticator, then enter the 6-digit code.</p><div class="qr"><img src="${E(mfa.qr)}" alt="QR code"></div><p class="m">Or type this key: <b class="pre">${E(mfa.secret)}</b></p>` : '<p>Open your authenticator app.</p>'}<label>6-digit code<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label><button class="go" data-a="code">Continue</button><button data-a="out">Sign out</button></main>`,
  pw: () => `${bar()}<main class="card st"><h2>Change password</h2><label>New password, at least 12 characters<input id="newpw" type="password" autocomplete="new-password"></label><div class="row"><button class="go" data-a="savepw">Save</button><button data-a="home">Cancel</button></div></main>`,
  main(b) { return `${bar()}<main><div class="g ${b ? 'open' : ''}"><div class="st">${me.role === 'doctor' ? '<button class="go" data-a="new">New case</button>' : ''}<div class="list" id="list">${items()}</div></div><section class="st">${b || '<h2>Select a case</h2>'}</section></div></main>`; },
  home: () => me.role === 'system_admin' ? `${bar()}<main><p>Accounts are managed in the Supabase dashboard. This role cannot see cases or reports.</p></main>` : S.main(''),
  case: () => S.main(detail()),
  claim: () => S.main(`<h2>Case ${E(F.no)}</h2><p>Claim this case to see the patient, history and film. No one else can report it while you hold it.</p><div><button class="go" data-a="claim">Claim and start reading</button></div>`),
  new: () => S.main(`<div><button class="back" data-a="home">Back</button></div><h2>New case</h2>${sel('patient', 'Patient', [['', 'New invented patient'], ...patients.map(p => [p.id, `${p.name}, ${p.birth_date}`])])}${F.patient ? '' : `<div class="two">${inp('name', 'Name')}${inp('birth', 'Date of birth', 'type="date"')}${sel('sex', 'Sex', [['', 'Select'], ['M', 'Male'], ['F', 'Female']])}</div>`}${sel('exam', 'Examination', EXAMS.map(x => [x, x]))}${area('history', 'Clinical history')}${inp('question', 'Clinical question')}<label>Film (JPG or PNG, no names on the image)<input id="file" type="file" accept="image/jpeg,image/png"></label>${ck('urgent', 'Urgent')}${ck('consent', 'The patient gave written consent for an external radiologist to read the images.')}<div class="row"><button class="go" data-a="send">Send to radiologist</button><button data-a="home">Cancel</button></div>`)
};
function draw() { $('#app').innerHTML = S[page](); }

// Actions ---------------------------------------------------------------------
async function upload(id, f) {
  if (!f) return; if (!['image/jpeg', 'image/png'].includes(f.type) || f.size > 20e6) throw Error('Use a JPG or PNG film under 20 MB');
  const {error} = await sb.storage.from('films').upload(`${id}/film.${f.type === 'image/png' ? 'png' : 'jpg'}`, f, {contentType: f.type}); if (error) throw error;
}
const again = async id => { await open(id); await load(); };
const A = {
  async login() { const {error} = await sb.auth.signInWithPassword({email: $('#email').value.trim(), password: $('#password').value}); if (error) throw Error('Email or password is wrong'); await enter(); },
  async code() { const {error} = await sb.auth.mfa.challengeAndVerify({factorId: mfa.id, code: $('#code').value.trim()}); if (error) throw Error('That code did not work. Try the newest one'); await enter(); },
  out: () => leave(), home() { cur = null; page = 'home'; F = {}; }, pw() { page = 'pw'; },
  async savepw() { const p = $('#newpw').value; if (p.length < 12) throw Error('Use at least 12 characters'); const {error} = await sb.auth.updateUser({password: p}); if (error) throw error; page = 'home'; cur = null; say('Password changed.'); },
  async open(id) { const c = list.find(x => x.id === id); if (me.role === 'patient' && !c.ready) return say('Your doctor has not released this result yet.'); if (me.role === 'clinic_admin') return say('Clinic administrators cannot open reports.'); if (me.role === 'radiologist' && !c.mine) { cur = null; F = {id, no: c.case_no}; page = 'claim'; return; } await open(id); },
  async new() { patients = await rpc('list_patients'); cur = null; F = {exam: EXAMS[0], patient: ''}; page = 'new'; },
  async send() {
    const f = $('#file').files[0]; if (!F.history?.trim() || !F.question?.trim()) throw Error('Complete the history and question'); if (!F.consent) throw Error('Confirm patient consent first'); if (!f) throw Error('Attach the film');
    if (!['image/jpeg', 'image/png'].includes(f.type) || f.size > 20e6) throw Error('Use a JPG or PNG film under 20 MB');
    if (!F.patient) { if (!F.name?.trim() || !F.birth || !F.sex) throw Error('Complete the patient details'); F.patient = await rpc('add_patient', {p_name: F.name, p_birth: F.birth, p_sex: F.sex}); }
    const id = await rpc('send_case', {p_patient: F.patient, p_exam: F.exam, p_history: F.history, p_question: F.question, p_urgent: !!F.urgent, p_consent: true});
    let bad; try { await upload(id, f); } catch { bad = true; } await again(id); say(bad ? 'Case sent, but the film did not upload. Attach it again here.' : 'Case sent to the radiologist.');
  },
  async attach() { await upload(cur.id, $('#late').files[0]); await open(cur.id); },
  async claim() { const id = F.id; try { await rpc('claim_case', {p_case: id}); } catch (e) { await load(); page = 'home'; throw e; } await again(id); },
  async giveback() { await rpc('return_case', {p_case: cur.id}); A.home(); await load(); },
  tpl(t) { if ((F.findings || F.impression) && !Object.values(TPL).some(x => x[0] === F.findings && x[1] === F.impression)) return say('Clear your text first.'); [F.findings, F.impression] = TPL[t]; },
  async sign() { if (!F.findings?.trim() || !F.impression?.trim()) throw Error('Complete the findings and impression'); if (/\[[^\]]+\]/.test(F.findings + F.impression)) throw Error('Replace the text in square brackets'); if (!F.read) throw Error('Confirm that you read the image'); await rpc('sign_report', {p_case: cur.id, p_findings: F.findings, p_impression: F.impression, p_critical: !!F.critical, p_ai_assisted: false, p_image_read: true}); await again(cur.id); say('Report signed and sent to the doctor.'); },
  async addendum() { if (!F.addendum?.trim()) throw Error('Write the addendum first'); await rpc('add_addendum', {p_case: cur.id, p_body: F.addendum}); await again(cur.id); },
  async ack() { const keep = {...F}; await rpc('acknowledge_critical', {p_case: cur.id}); await again(cur.id); F = keep; },
  async release() { if (!F.seen) throw Error('Confirm that you have read the full report'); try { await rpc('release_case', {p_case: cur.id, p_summary: F.summary, p_ask_visit: !!F.visit, p_addenda_read: cur.report.addenda.length}); } catch (e) { const s = F.summary; await again(cur.id); F.summary = s; throw e; } await again(cur.id); say('The patient can now see this result.'); },
  zin() { view.z = Math.min(4, view.z + .5); }, zout() { view.z = Math.max(1, view.z - .5); }, inv() { view.i = !view.i; },
  pdf() {
    const c = cur, r = c.report, d = new window.jspdf.jsPDF({unit: 'mm', format: 'a4'}); let y = 20;
    const plain = x => String(x ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/[^\n\x20-\x7e\xa0-\xff]/g, '?');
    const t = (x, bold, size = 11) => { d.setFont('helvetica', bold ? 'bold' : 'normal'); d.setFontSize(size); for (const l of d.splitTextToSize(plain(x), 170)) { if (y > 275) { d.addPage(); y = 20; } d.text(l, 20, y); y += size * .48; } y += 2; };
    t('TEST SYSTEM. Not a medical report.', true); t('Radiology report', true, 20); t(`${c.patient.name}   Born ${c.patient.birth_date}   ${c.patient.sex}\nCase ${c.case_no}   ${c.exam}   ${c.clinic}   ${at(c.created_at)}`); y += 4;
    t('Findings', true); t(r.findings); t('Impression', true); t(r.impression); for (const a of r.addenda) { t('Addendum, ' + at(a.at), true); t(a.body); }
    y += 4; t(r.radiologist, true); t(`Radiologist. Electronically signed ${at(r.signed_at)}.`); d.save(`Report-${c.case_no}.pdf`);
  }
};
const run = async (a, v) => { if (busy) return; busy = true; try { await A[a](v); } catch (e) { say((e.message || 'Something went wrong') + '.'); if (["login", "code", "savepw", "send", "attach"].includes(a)) { busy = false; return; } } busy = false; draw(); };
document.addEventListener('click', e => { last = Date.now(); const b = e.target.closest('[data-a]'); if (b && !b.disabled) run(b.dataset.a, b.dataset.v); });
document.addEventListener('keydown', e => { last = Date.now(); if (e.key === 'Enter' && e.target.matches('#password,#email')) run('login'); if (e.key === 'Enter' && e.target.id === 'code') run('code'); });
document.addEventListener('input', e => { const t = e.target; if (t.dataset.f) { F[t.dataset.f] = t.type === 'checkbox' ? t.checked : t.value; if (t.id === 'patient') draw(); } if (t.dataset.r) { view[t.dataset.r] = +t.value; $('#film').style.cssText = style(); } });
setInterval(async () => {
  if (!me || busy) return; if (Date.now() - last > 15 * 6e4) { busy = true; await leave('Signed out after 15 minutes without activity.'); busy = false; return draw(); }
  if (page === 'code' || me.role === 'system_admin' || document.hidden) return; try { await load(); if ($('#list') && !$('#list').contains(document.activeElement)) $('#list').innerHTML = items(); } catch {}
}, 10000);
(async () => { if (ready) { const {data} = await sb.auth.getSession(); if (data.session) try { await enter(); } catch { await leave(); } } draw(); })();
