'use strict';
// Pure functions shared by the offline harness and the generated n8n Code nodes.
function intake(body) {
  const fail = { status: 'input_blocked' };
  if (body?.authorized !== true || body?.optOut !== false) return fail;
  const str = v => typeof v === 'string' ? v.trim() : '';
  const email = str(body.email).toLowerCase(), domain = str(body.domain).toLowerCase();
  const firstName = str(body.firstName), signal = str(body.signal);
  if (!/^[\p{L}][\p{L} '\u2019-]{0,49}$/u.test(firstName)) return fail;
  if (domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return fail;
  const [local, host, extra] = email.split('@');
  if (host !== domain || extra !== undefined || email.length > 254 ||
      !/^[a-z0-9_+.-]{1,64}$/.test(local) || /^\.|\.$|\.\./.test(local)) return fail;
  if (signal.length < 12 || signal.length > 500 || /[<>@\u0000-\u001f]/.test(signal)) return fail;
  return { status: 'valid', firstName, email, domain, signal };
}

function match(lead, reply) {
  const org = reply?.organization;
  if (lead?.status !== 'valid' || typeof org?.primary_domain !== 'string' ||
      org.primary_domain.trim().toLowerCase() !== lead.domain ||
      typeof org.name !== 'string' || !org.name.trim() ||
      org.name.length > 100 || /[<>\u0000-\u001f]/.test(org.name))
    return { status: 'domain_blocked' };
  return { ...lead, status: 'matched', company: org.name.trim() };
}

function review(lead, response, schema) {
  const invalid = { status: 'schema_blocked' };
  if (lead?.status !== 'matched' || response?.status !== 'completed' ||
      !Array.isArray(response.output) || response.output.length !== 1) return invalid;
  const msg = response.output[0];
  if (msg?.type !== 'message' || !Array.isArray(msg.content) || msg.content.length !== 1 ||
      msg.content[0]?.type !== 'output_text' || typeof msg.content[0].text !== 'string') return invalid;
  let obj;
  try { obj = JSON.parse(msg.content[0].text); } catch { return invalid; }
  if (!obj || Array.isArray(obj) || typeof obj !== 'object' ||
      Object.keys(obj).length !== schema.required.length ||
      !schema.required.every(k => typeof obj[k] === 'string') ||
      !schema.properties.topic.enum.includes(obj.topic)) return invalid;
  const { topic, quote } = obj;
  if (topic === 'unknown' || quote.trim().length < 12 || quote.length > 160 ||
      !lead.signal.includes(quote)) return { status: 'evidence_blocked' };
  const questions = {
    expansion: 'Would a checklist for routing leads between locations be useful?',
    hiring: 'Would a short guide to onboarding new sellers in the CRM be useful?',
    launch: 'Would a sample dashboard for tracking launch enquiries be useful?'
  };
  const draft = 'Hi ' + lead.firstName + ',\n\nI saw this in the update from ' +
    lead.company + ' — “' + quote + '”. ' + questions[topic];
  return { status: 'review', topic, quote, source: lead.signal,
    properties: { email: lead.email, firstname: lead.firstName,
      company: lead.company, outreach_draft: draft } };
}

function decide(pending, decision) {
  // Ignore all proposed contact fields in the callback. Use only the reviewed snapshot.
  return decision === 'approve' && pending?.status === 'review'
    ? { status: 'approved', properties: pending.properties }
    : { status: 'review_declined' };
}
module.exports = { intake, match, review, decide };
