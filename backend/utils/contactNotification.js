// Sends the Web3Forms email alert for a contact message that is already saved, and records the
// outcome on that message. It runs before the HTTP response is sent: on Vercel, work left running
// after the response is not guaranteed to finish, which is how alerts were silently lost before.
//
// It never throws. The message is already persisted, so a notification problem must not turn a
// successful submission into an error the visitor would retry.
const ContactMessage = require('../models/ContactMessage');

const WEB3FORMS_ENDPOINT = 'https://api.web3forms.com/submit';
const NOTIFICATION_TIMEOUT_MS = 3000;
const MAX_ERROR_LENGTH = 300;

// Failures that happen before any part of the request can have reached Web3Forms, so the email was
// definitely not sent. Every other error (a reset mid-request, a timeout) may have been delivered,
// and is recorded as `unknown` rather than `failed` so nobody resends it and duplicates the email.
const NOT_DELIVERED_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);

// Logs carry ids, statuses and codes only: never names, addresses, subjects, message text or keys.
const log = (level, event, fields) => console[level](JSON.stringify({ event, ...fields }));
const durationSince = (startedAt) => Number((Number(process.hrtime.bigint() - startedAt) / 1e6).toFixed(2));
const truncate = (text) => String(text).slice(0, MAX_ERROR_LENGTH);

const sendToWeb3Forms = async ({ accessKey, name, email, subject, message }, timeoutMs) => {
  // One signal bounds the whole exchange, connection and response body included.
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await globalThis.fetch(WEB3FORMS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        access_key: accessKey,
        name,
        email,
        subject: `Portfolio Contact: ${subject}`,
        message,
        from_name: process.env.WEB3FORMS_FROM_NAME || 'Portfolio',
      }),
      signal,
    });

    // The status line is Web3Forms' answer. The body only adds detail, so a body that is missing,
    // malformed or cut off by the timeout does not change the outcome the status already gave.
    const body = await response.json().catch(() => null);

    if (!response.ok) {
      const detail = typeof body?.message === 'string' ? `: ${body.message}` : '';
      return { status: 'failed', httpStatus: response.status, error: `Web3Forms returned HTTP ${response.status}${detail}` };
    }
    if (body?.success === false) {
      const detail = typeof body.message === 'string' ? `: ${body.message}` : '';
      return { status: 'failed', httpStatus: response.status, error: `Web3Forms rejected the submission${detail}` };
    }
    return { status: 'sent', httpStatus: response.status };
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return { status: 'unknown', errorCode: 'TIMEOUT', error: `No response within ${timeoutMs} ms` };
    }
    const code = error?.cause?.code || error?.code;
    return {
      status: code && NOT_DELIVERED_CODES.has(code) ? 'failed' : 'unknown',
      errorCode: code || error?.name || 'UNKNOWN',
      error: `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}`,
    };
  }
};

const recordOutcome = async (messageId, outcome, attemptedAt) => {
  const update = { 'notification.status': outcome.status };
  if (attemptedAt) update['notification.attemptedAt'] = attemptedAt;
  if (outcome.status === 'sent') update['notification.sentAt'] = new Date();
  if (outcome.error) update['notification.lastError'] = truncate(outcome.error);

  try {
    // Dotted $set paths touch only the notification fields, so a concurrent admin action (marking
    // the message read, replying) is never overwritten. Matching on `pending` makes this a one-time
    // transition: it cannot overwrite an outcome that was somehow recorded already.
    const result = await ContactMessage.updateOne(
      { _id: messageId, 'notification.status': 'pending' },
      { $set: update },
      { runValidators: true }
    );
    if (result.matchedCount === 0) {
      log('warn', 'contact_notification_status_not_updated', {
        messageId, notificationStatus: outcome.status, reason: 'message deleted or no longer pending',
      });
      return false;
    }
    log('info', 'contact_notification_status_updated', { messageId, notificationStatus: outcome.status });
    return true;
  } catch (error) {
    // The message itself is safe; only the outcome is unrecorded and stays `pending`. This log line
    // is then the only record of what really happened, so it carries the outcome explicitly.
    log('error', 'contact_notification_status_update_failed', {
      messageId, notificationStatus: outcome.status, httpStatus: outcome.httpStatus, error: truncate(error?.message || error),
    });
    return false;
  }
};

const notifyContactMessage = async (contactMessage, { timeoutMs = NOTIFICATION_TIMEOUT_MS } = {}) => {
  const messageId = contactMessage._id.toString();
  try {
    const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) {
      // Nothing was attempted, so nothing could have been delivered: distinct from `failed`.
      const outcome = { status: 'skipped', error: 'WEB3FORMS_ACCESS_KEY is not configured' };
      log('warn', 'contact_notification_skipped', { messageId, reason: 'not_configured' });
      await recordOutcome(messageId, outcome, null);
      return outcome;
    }

    const attemptedAt = new Date();
    const startedAt = process.hrtime.bigint();
    log('info', 'contact_notification_started', { messageId, timeoutMs });

    const outcome = await sendToWeb3Forms({ ...contactMessage.toObject(), accessKey }, timeoutMs);
    outcome.durationMs = durationSince(startedAt);

    const level = outcome.status === 'sent' ? 'info' : 'warn';
    const event = outcome.errorCode === 'TIMEOUT' ? 'contact_notification_timed_out' : `contact_notification_${outcome.status}`;
    log(level, event, {
      messageId,
      notificationStatus: outcome.status,
      httpStatus: outcome.httpStatus,
      errorCode: outcome.errorCode,
      durationMs: outcome.durationMs,
    });

    await recordOutcome(messageId, outcome, attemptedAt);
    return outcome;
  } catch (error) {
    // Defensive: every expected failure is handled above, but an unforeseen one must still never
    // reach the route after the message was saved.
    log('error', 'contact_notification_unexpected_error', { messageId, error: truncate(error?.message || error) });
    return { status: 'unknown', error: 'Unexpected notification error' };
  }
};

module.exports = { notifyContactMessage, NOTIFICATION_TIMEOUT_MS, WEB3FORMS_ENDPOINT };
