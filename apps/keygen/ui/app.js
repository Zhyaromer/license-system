'use strict';
const $ = id => document.getElementById(id);
let items = [];
let current = null;
let messageTimer;

function show(text, kind = 'ok') {
  const box = $('message');
  box.textContent = text; box.className = 'notice ' + kind; box.hidden = false;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { box.hidden = true; }, kind === 'error' ? 9000 : 5000);
}
async function call(promise) {
  const result = await promise;
  if (!result.ok) { show(result.error, 'error'); return undefined; }
  return result.value;
}
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const label = type => type === 'doctor' ? 'Doctor' : type === 'gym' ? 'Gym' : 'Market';
const when = iso => new Date(iso).toLocaleString();

function renderHistory() {
  const query = $('search').value.trim().toLowerCase();
  const list = $('history-list');
  list.replaceChildren();
  const shown = items.filter(item => !query || [item.name, item.phone, item.date, item.appType, label(item.appType), item.motherboardSerial || '', item.id, item.appId || '', item.clientName || '', item.clinicName || '', item.kind === 'glic' ? 'glic license' : 'key pair'].join(' ').toLowerCase().includes(query));
  for (const item of shown) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'history-item' + (current && current.id === item.id ? ' active' : '');
    const top = document.createElement('span'); top.className = 'row';
    const name = document.createElement('strong'); name.textContent = item.name; name.dir = 'auto';
    const tag = document.createElement('span'); tag.className = 'tag ' + item.appType; tag.textContent = label(item.appType) + (item.kind === 'glic' ? ' · .glic' : '');
    top.append(name, tag);
    const meta = document.createElement('span'); meta.className = 'muted small-text';
    meta.textContent = `${item.phone} · ${item.date} · created ${when(item.createdAt)}`;
    const serial = document.createElement('span'); serial.className = 'muted small-text mono';
    serial.textContent = 'Serial: ' + (item.motherboardSerial || '— (older license)');
    button.append(top, meta, serial);
    button.addEventListener('click', () => open(item.id));
    li.append(button); list.append(li);
  }
  $('count').textContent = items.length ? `${items.length} generated` : '';
  $('history-empty').hidden = shown.length > 0;
  $('history-empty').textContent = items.length ? 'No matches.' : 'Nothing generated yet.';
}

async function loadHistory() {
  const value = await call(window.keys.history());
  if (value) { items = value; renderHistory(); }
}

function showEntry(entry) {
  current = entry;
  $('result').hidden = false;
  $('result-title').textContent = entry.name;
  $('result-type').textContent = label(entry.appType);
  $('result-type').className = 'tag ' + entry.appType;
  $('r-name').textContent = entry.name;
  $('r-phone').textContent = entry.phone;
  $('r-date').textContent = entry.date;
  $('r-created').textContent = when(entry.createdAt);
  $('r-id').textContent = entry.id;
  $('r-serial').textContent = entry.motherboardSerial || '— (older license, no serial)';
  $('r-format').textContent = entry.format || 'offline-license-v1';
  $('r-secret').textContent = '••••••••'; $('r-secret-toggle').textContent = 'Show';
  $('r-public').value = entry.publicText;
  $('r-private').value = entry.privateText;
  renderHistory();
  $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function open(id) {
  const entry = await call(window.keys.get(id));
  if (!entry) return;
  if (entry.kind === 'glic') showGlic(entry); else showEntry(entry);
}

// ------------------------------------------------------------------ .lr -> .glic
const typeLabel = type => type === 'doctor' ? 'Doctor POS' : type === 'gym' ? 'Ganjina Gym' : 'Market POS';
function fillRequest(prefix, r) {
  const doctor = r.appType === 'doctor';
  $(prefix + '-clinic-label').hidden = !doctor; $(prefix + '-clinicName').hidden = !doctor;
  $(prefix + '-clinicName').textContent = r.clinicName || '';
  $(prefix + '-clientName').textContent = r.clientName;
  $(prefix + '-phone').textContent = r.phone;
  $(prefix + '-appId').textContent = r.appId;
}
function showGlic(entry) {
  current = entry;
  $('glic-result').hidden = false;
  $('glic-title').textContent = entry.appId;
  $('glic-type').textContent = typeLabel(entry.appType); $('glic-type').className = 'tag ' + entry.appType;
  fillRequest('g', entry);
  $('g-serial').textContent = entry.motherboardSerial;
  $('g-dateCreated').textContent = when(entry.dateCreated);
  $('g-issued').textContent = when(entry.createdAt);
  $('g-id').textContent = entry.id;
  $('glic-file-label').textContent = entry.fileName;
  $('glic-text').value = entry.glicText;
  renderHistory();
  $('lr-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('upload-lr').addEventListener('click', async () => {
  const value = await call(window.keys.openRequest());
  if (value === undefined) { $('lr-details').hidden = true; return; } // rejected: error already shown
  if (!value) return; // dialog cancelled
  const r = value.request;
  $('glic-result').hidden = true;
  $('lr-details').hidden = false;
  $('lr-file').textContent = value.fileName;
  fillRequest('lr', r);
  $('lr-motherboardSerial').textContent = r.motherboardSerial;
  $('lr-appType').textContent = `${r.appType} (${typeLabel(r.appType)})`;
  $('lr-dateCreated').textContent = `${when(r.dateCreated)} (${r.dateCreated})`;
  $('issue-glic').disabled = false;
  show('License request decrypted and authenticated.');
});
$('issue-glic').addEventListener('click', async () => {
  $('issue-glic').disabled = true;
  const entry = await call(window.keys.issueLicense());
  if (!entry) { $('issue-glic').disabled = false; return; }
  $('lr-details').hidden = true;
  show('License generated, signed and added to history.');
  await loadHistory(); showGlic(entry);
});
$('save-glic').addEventListener('click', async () => {
  if (!current || current.kind !== 'glic') return;
  const where = await call(window.keys.saveGlic(current.id));
  if (where) show('Saved to ' + where);
});

async function save(which) {
  if (!current || current.kind === 'glic') return;
  const where = await call(window.keys.save(current.id, which));
  if (where) show('Saved to ' + where);
}

$('form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('generate');
  button.disabled = true; button.textContent = 'Generating…';
  try {
    const entry = await call(window.keys.generate({ name: $('name').value, appType: $('appType').value, phone: $('phone').value, date: $('date').value, secretCode: $('secretCode').value, motherboardSerial: $('motherboardSerial').value }));
    if (entry) {
      show('Key pair generated and added to history.');
      $('form').reset(); $('date').value = today();
      await loadHistory(); showEntry(entry);
    }
  } finally { button.disabled = false; button.textContent = 'Generate keys'; }
});

document.querySelectorAll('[data-toggle]').forEach(button => button.addEventListener('click', () => {
  const input = $(button.dataset.toggle);
  input.type = input.type === 'password' ? 'text' : 'password';
  button.textContent = input.type === 'password' ? 'Show' : 'Hide';
}));
$('r-secret-toggle').addEventListener('click', () => {
  const hidden = $('r-secret-toggle').textContent === 'Show';
  $('r-secret').textContent = hidden ? current.secretCode : '••••••••';
  $('r-secret-toggle').textContent = hidden ? 'Hide' : 'Show';
});
$('save-public').addEventListener('click', () => save('public'));
$('save-private').addEventListener('click', () => save('private'));
$('save-both').addEventListener('click', () => save('both'));
$('save-verifier').addEventListener('click', async () => { const where = await call(window.keys.saveVerifier()); if (where) show('Verifier saved to ' + where); });
$('search').addEventListener('input', renderHistory);

$('date').value = today();
loadHistory();
