'use strict';
// Password di-hash dengan scrypt. Sesi disimpan di memori (restart server = semua staf harus masuk lagi).
const crypto = require('node:crypto');

const SESSION_MS = 12 * 60 * 60 * 1000;
const sessions = new Map();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + hash.toString('hex');
}

function verifyPassword(pw, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const want = Buffer.from(h, 'hex');
  const got = crypto.scryptSync(pw, Buffer.from(s, 'hex'), want.length);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

function createSession(uid) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { uid, exp: Date.now() + SESSION_MS });
  return token;
}

function getSession(token) {
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (s.exp < Date.now()) { sessions.delete(token); return null; }
  return s;
}

const destroySession = (token) => sessions.delete(token);

function destroyUserSessions(uid) {
  for (const [t, s] of sessions) if (s.uid === uid) sessions.delete(t);
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  });
  return out;
}

function sessionCookie(token, secure) {
  return `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}` + (secure ? '; Secure' : '');
}
const clearCookie = (secure) => 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' + (secure ? '; Secure' : '');

module.exports = { hashPassword, verifyPassword, createSession, getSession, destroySession, destroyUserSessions, parseCookies, sessionCookie, clearCookie };
