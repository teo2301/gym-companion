/* Sollevo — encrypted cloud backup UI.
 *
 * Opt-in copy of the same JSON backup the app can export to a file, encrypted on this device
 * (GymCrypto: AES-GCM + PBKDF2) before it is uploaded to the friends account. The server only
 * stores ciphertext, so a new device can restore the whole training history after signing in,
 * while the server operator cannot read it.
 *
 * Passphrase is never stored. Lose it and the cloud copy cannot be opened — by anyone.
 */
(function (global) {
'use strict';

var offered = false;

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
function toast(m) { if (typeof global.toast === 'function') global.toast(m); }
function toastOk(m) { if (typeof global.toastOk === 'function') global.toastOk(m); }
function buzz() { if (typeof global.buzz === 'function') global.buzz(); }
function when(d) { try { return new Date(d).toLocaleDateString((typeof I18n !== 'undefined' ? I18n.locale() : 'en-GB'), { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } }
function ready() {
  return !!(global.Social && global.Social.enabled && global.Social.enabled() && global.Social.joined && global.Social.joined()
    && global.GymCrypto && global.GymCrypto.available && global.GymCrypto.available());
}
function errText(e) {
  var m = (e && e.message) || 'Something went wrong';
  if (e && e.status === 404) m = 'No cloud backup yet.';
  if (e && e.status === 413) m = 'That backup is too large to store.';
  if (e && e.status === 401) m = 'Sign in to Friends first.';
  return m;
}

function open(msg) {
  if (!global.Social || !global.Social.joined || !global.Social.joined()) {
    toast('Join Friends first — the cloud backup lives in your friends account');
    if (global.Social && global.Social.friends) global.Social.friends();
    return;
  }
  if (!global.GymCrypto || !global.GymCrypto.available || !global.GymCrypto.available()) {
    global.openSheet('<h2 style="margin:0 0 8px;font-size:24px">Cloud backup</h2>' +
      '<p class="sub">This browser cannot encrypt a backup. Use the file backup in Settings instead.</p>');
    return;
  }
  global.openSheet('<h2 style="margin:0 0 4px;font-size:24px">☁️ Encrypted cloud backup</h2>' +
    '<p class="sub" style="margin-bottom:10px">' + (msg ? esc(msg) + ' ' : '') +
      'A copy of your workouts, encrypted on this phone before upload. The server cannot read it — only your passphrase can.</p>' +
    '<div id="cuStatus" class="sub" style="margin-bottom:12px">Checking…</div>' +
    '<input class="txt" id="cuPass" type="password" placeholder="Passphrase (at least 8 characters)" autocomplete="new-password">' +
    '<input class="txt" id="cuPass2" type="password" placeholder="Repeat passphrase (new backups only)" autocomplete="new-password">' +
    '<label class="stog" style="margin-top:10px"><input type="checkbox" id="cuAck"><span>I have saved this passphrase somewhere safe — without it, nobody can open the backup.</span></label>' +
    '<button class="log" id="cuSave" disabled style="opacity:.45">Back up now</button>' +
    '<button class="finish" id="cuGet">Restore from cloud</button>' +
    '<button class="danger" id="cuDel">Delete the cloud backup</button>' +
    '<p class="sub" style="font-size:12.5px;margin-top:10px">Use the same passphrase on a new phone. ' +
      'It is never stored, so if you lose it the cloud copy cannot be opened.</p>');

  global.Social.api('GET', '/api/me').then(function (j) {
    var m = j.me || {};
    if (!$('cuStatus')) return;
    $('cuStatus').innerHTML = m.hasBackup
      ? 'Last encrypted backup: <b>' + esc(when(m.backupUpdated)) + '</b>.'
      : 'No cloud backup yet. Make one after your next workout.';
  }).catch(function () { if ($('cuStatus')) $('cuStatus').textContent = 'Could not read the backup status.'; });

  $('cuAck').onchange = function () {
    $('cuSave').disabled = !this.checked;
    $('cuSave').style.opacity = this.checked ? 1 : .45;
  };

  $('cuSave').onclick = function () {
    var p = $('cuPass').value, p2 = $('cuPass2').value, btn = this;
    if (!$('cuAck').checked) { toast('Tick the box to confirm you saved the passphrase'); return; }
    if (p.length < 8) { toast('Use at least 8 characters'); return; }
    if (p2 && p !== p2) { toast('The passphrases do not match'); return; }
    btn.disabled = true; btn.textContent = 'Encrypting…';
    global.Backup.snapshot().then(function (data) {
      return global.GymCrypto.encrypt(JSON.stringify(data), p);
    }).then(function (env) {
      return global.Social.api('PUT', '/api/me/backup', { blob: JSON.stringify(env) });
    }).then(function () {
      buzz(); toastOk('Encrypted backup uploaded');
      if (global.Store) global.Store.set('lastBackupAt', Date.now());
      global.closeSheet();
    }).catch(function (e) { toast(errText(e)); btn.disabled = false; btn.textContent = 'Back up now'; });
  };

  $('cuGet').onclick = function () {
    var p = $('cuPass').value;
    if (p.length < 8) { toast('Enter the passphrase you used for the backup'); return; }
    if (!global.confirm('Replace ALL gym data on this phone with the cloud backup? This cannot be undone.')) return;
    var btn = this; btn.disabled = true; btn.textContent = 'Downloading…';
    global.Social.api('GET', '/api/me/backup').then(function (j) {
      var env = JSON.parse(j.blob);
      return global.GymCrypto.decrypt(env, p);
    }).then(function (text) {
      var data = JSON.parse(text);
      global.closeSheet();
      return global.Backup.apply(data, 'replace');
    }).then(function () {
      buzz(); toastOk('Restored from the cloud backup');
    }).catch(function (e) {
      toast(errText(e)); btn.disabled = false; btn.textContent = 'Restore from cloud';
    });
  };

  $('cuDel').onclick = function () {
    if (!global.confirm('Delete the encrypted cloud backup? Your phone copy is not affected.')) return;
    global.Social.api('DELETE', '/api/me/backup').then(function () {
      toastOk('Cloud backup deleted'); global.closeSheet();
    }).catch(function (e) { toast(errText(e)); });
  };
}

/* On a device with no workouts (a new phone), offer the cloud copy once after signing in. */
function offerRestore() {
  if (offered || !ready() || !global.Backup || !global.Backup.hasData) return;
  offered = true;
  global.Backup.hasData().then(function (has) {
    if (has) return;
    return global.Social.api('GET', '/api/me').then(function (j) {
      if (j.me && j.me.hasBackup) {
        setTimeout(function () { open('This phone has no workouts yet.'); }, 700);
      }
    });
  }).catch(function () {});
}

global.GymCloud = { open: open, offerRestore: offerRestore };
})(window);
