/* Sollevo — encrypted cloud backup.
 *
 * The app exports the same JSON backup it already writes to a file, then encrypts it here
 * (AES-GCM 256, key derived with PBKDF2-SHA-256) before uploading. The friends server only ever
 * holds ciphertext, so a stolen database cannot reveal anyone's training history.
 *
 * Envelope: {v:1, kdf:'PBKDF2-SHA256', iter:200000, salt:<b64>, iv:<b64>, ct:<b64>}
 * Plain ES5 + Promises; needs WebCrypto (all current browsers, the Android WebView, no build step).
 */
(function (global) {
'use strict';

var VERSION = 1, ITER = 200000, SALT = 16, IV = 12;

function T(k, v) { return global.I18n ? global.I18n.t(k, v) : k; }
function subtle() {
  if (!global.crypto || !global.crypto.subtle) return null;
  return global.crypto.subtle;
}
function b64(bytes) {
  var s = '', CH = 0x8000;
  for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return global.btoa(s);
}
function unb64(str) {
  var s = global.atob(String(str || '')), out = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function derive(pass, salt, iterations) {
  var s = subtle();
  return s.importKey('raw', new global.TextEncoder().encode(String(pass)), 'PBKDF2', false, ['deriveKey'])
    .then(function (base) {
      return s.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' },
        base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
}

function encrypt(text, passphrase) {
  var s = subtle();
  if (!s) return Promise.reject(new Error(T('bkc.noEncrypt')));
  if (!passphrase || String(passphrase).length < 8) return Promise.reject(new Error(T('cld.short')));
  var salt = global.crypto.getRandomValues(new Uint8Array(SALT));
  var iv = global.crypto.getRandomValues(new Uint8Array(IV));
  return derive(passphrase, salt, ITER).then(function (key) {
    return s.encrypt({ name: 'AES-GCM', iv: iv }, key, new global.TextEncoder().encode(String(text)));
  }).then(function (ct) {
    return { v: VERSION, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
  });
}

function decrypt(envelope, passphrase) {
  var s = subtle();
  if (!s) return Promise.reject(new Error(T('bkc.noDecrypt')));
  if (!envelope || envelope.v !== VERSION || !envelope.salt || !envelope.iv || !envelope.ct) {
    return Promise.reject(new Error(T('bkc.notBackup')));
  }
  return derive(passphrase, unb64(envelope.salt), envelope.iter || ITER).then(function (key) {
    return s.decrypt({ name: 'AES-GCM', iv: unb64(envelope.iv) }, key, unb64(envelope.ct));
  }).then(function (buf) {
    return new global.TextDecoder().decode(buf);
  }, function () {
    throw new Error(T('bkc.wrongPass'));
  });
}

global.GymCrypto = {
  encrypt: encrypt,
  decrypt: decrypt,
  available: function () { return !!subtle(); }
};
})(window);
