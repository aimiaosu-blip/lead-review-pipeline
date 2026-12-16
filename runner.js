'use strict';
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const workflow = require('./workflow.json');
const policy = require('./policy');
const schema = require('./prompts/signal.schema.json');
const nodes = Object.fromEntries(workflow.nodes.map(n => [n.name, n]));
const retry = nodes['Enrich domain'];
const maxTries = retry.retryOnFail ? retry.maxTries : 1;

// Validate the embedded functions without evaluating user-provided code.
for (const [name, fn] of Object.entries({
  'Check eligibility': policy.intake, 'Verify company': policy.match,
  'Prepare review': policy.review, 'Read decision': policy.decide
})) assert(nodes[name].parameters.jsCode.startsWith(fn.toString()+'\n'));
assert(nodes['Prepare review'].parameters.jsCode.includes(JSON.stringify(schema)));
assert.equal(maxTries,3);
assert(!nodes['Create contact'].retryOnFail);

function start({lead, apollo, openai, rateLimits = 0}){
  const state = {status:'', attempts:0, writes:0, trace:['Webhook']};
  function stop(status){ return {...state,status}; }
  const accepted = policy.intake(lead);
  if (accepted.status !== 'valid') return stop(accepted.status);
  state.trace.push('Eligibility');
  // Advance a virtual clock instead of sleeping through injected rate limits.
  do {
    state.attempts++;
    if (state.attempts > rateLimits) break;
    state.trace.push('429');
    if (state.attempts >= maxTries) return stop('rate_limited');
  } while (state.attempts < maxTries);
  const company = policy.match(accepted,apollo);
  if(company.status !== 'matched') return stop(company.status);
  state.trace.push('Apollo');
  state.company = company.company;
  state.response = openai;
  state.trace.push('OpenAI');
  const review = policy.review(company,openai,schema);
  if(review.status !== 'review') return stop(review.status);
  state.trace.push('Evidence');
  state.review = review;
  return stop('review');
}

function finish(state,decision,contacts) {
  if (state.status !== 'review') return state;
  const approval = policy.decide(state.review,decision);
  const result = {...state,status:approval.status};
  if (approval.status !== 'approved') return result;
  result.trace = [...state.trace,'Approved'];
  const {email} = approval.properties;
  if (contacts.has(email)) return {...result,status:'duplicate'};
  const contact = {id:'mock-'+String(contacts.size+1).padStart(3,'0'),...approval.properties};
  contacts.set(email,contact);
  result.trace.push('HubSpot');
  return {...result, status:'created', contact, writes:1};
}

function run(input) {
  const contacts = new Map();
  if(input.existing) contacts.set(String(input.lead.email).trim().toLowerCase(),{});
  return finish(start(input),input.decision,contacts);
}

const lead = {firstName:'Mira',email:'mira@atlas.example',domain:'atlas.example',
  signal:'We are opening a second distribution centre in June.',authorized:true,optOut:false};
function fixture(scenario) {
  const bad = scenario === 'unsupported';
  const output = {topic:'expansion',quote:bad ? 'opening three distribution centres' :
    'opening a second distribution centre'};
  return {lead:{...lead,optOut:scenario === 'optout'},
    rateLimits:scenario === 'limited' ? 3 : scenario === 'retry' ? 1 : 0,
    apollo:{organization:{name:'Atlas Logistics',primary_domain:'atlas.example'}},
    openai:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]}};
}

// A loopback-only educational UI. All identities and responses are fixtures.
function server() {
  const queue = new Map(), contacts = new Map();
  return http.createServer(async (req,res)=>{
    function send(code,obj){
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(obj));
    }
    const host = '127.0.0.1:'+req.socket.localPort;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://'+host))
      return send(403,{status:'forbidden'});
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
      return res.end(fs.readFileSync(__dirname+'/demo.html'));
    }
    if (req.method === 'GET' && req.url === '/fixtures') return send(200,lead);
    if (req.method === 'GET' && req.url === '/contacts') return send(200,[...contacts.values()]);
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')
      return send(400,{status:'bad_request'});
    let b = '';
    for await (const chunk of req) {
      b += chunk;
      if (b.length > 4096) return send(413,{status:'too_large'});
    }
    let body;
    try { body = JSON.parse(b); } catch { return send(400,{status:'bad_json'}); }
    if (req.url === '/webhook/lead-review-intake') {
      const sample = fixture(body?.scenario);
      const state = start(sample);
      const envelope = {...state,lead:sample.lead};
      if (state.status !== 'review') return send(422,envelope);
      const id = '/review/'+crypto.randomUUID();
      if (queue.size >= 100) return send(429,{status:'queue_full'});
      queue.set(id,envelope);
      setTimeout(()=>queue.delete(id),3600000).unref();
      return send(202,{...envelope,resumeUrl:id});
    }
    if (queue.has(req.url)) {
      const pending = queue.get(req.url);
      queue.delete(req.url);
      const result = finish(pending,body?.decision,contacts);
      return send(result.status === 'duplicate' ? 409 : 200,result);
    }
    return send(404,{status:'unknown_or_expired'});
  });
}
module.exports = { fixture, start, finish, run, server };
if (require.main === module) {
  if (process.argv.includes('--batch')) {
    const results = JSON.parse(fs.readFileSync(0,'utf8')).map(run);
    process.stdout.write(JSON.stringify(results));
  } else {
    const app = server();
    app.listen(8765,'127.0.0.1',()=>console.log('Local fixtures at http://127.0.0.1:8765'));
  }
}
