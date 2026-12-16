'use strict';
// Run only against this repository's own trusted, locally built workflow.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {run,fixture,finish,start} = require('./runner');
const flow = require('./workflow.json');
const byName = Object.fromEntries(flow.nodes.map(n=>[n.name,n]));
const linked = (name,port=0) => flow.connections[name]?.main[port]?.[0]?.node;
assert.equal(new Set(flow.nodes.map(n=>n.id)).size,flow.nodes.length);
assert.equal(Object.keys(byName).length,flow.nodes.length);
assert.equal(flow.active,false);
assert(flow.nodes.every(n=>!n.credentials && !n.webhookId));
assert.equal(byName['Receive lead'].parameters.authentication,'headerAuth');
assert.equal(byName['Await reviewer'].parameters.incomingAuthentication,'headerAuth');
assert.equal(byName['Await reviewer'].parameters.httpMethod,'POST');
assert.equal(byName['Await reviewer'].parameters.limitWaitTime,true);
assert.equal(linked('Approved?',1),'Skip CRM write');
assert.equal(linked('Approved?',0),'Create contact');
assert.equal(byName['Create contact'].parameters.method,'POST');
assert.equal(byName['Create contact'].retryOnFail,undefined);

function expression(source,json) {
  assert(source.startsWith('={{') && source.endsWith('}}'));
  return Function('$json','$execution','return ('+source.slice(3,-2)+')')(json,{resumeUrl:'mock'});
}

// Walk the JSON graph once per case. Substitute provider data, HTTP and wait events.
// This tiny adapter handles only the node options used in this specific template.
function walk(input){
  let name = 'Receive lead', item = {body:input.lead}, outputs = {}, sent = false;
  let outcome = 'invalid', attempts = 0;
  const lookup = k=>({first:()=>({json:outputs[k]})});
  for (let steps=0; name && steps<20; steps++){
    const node = byName[name], p = node.parameters;
    let port=0;
    if(node.type.endsWith('.code')) item=Function('$json','$',p.jsCode)(item,lookup)[0].json;
    if(node.type.endsWith('.if')) {
      const rule=p.conditions.conditions[0];
      assert.equal(rule.operator.operation,'equals');
      port=Number(expression(rule.leftValue,item)!==rule.rightValue);
    }
    if(name==='Enrich domain'){
      assert.equal(expression(p.queryParameters.parameters[0].value,item),item.domain);
      attempts=Math.min(node.maxTries,input.rateLimits+1);
      if(input.rateLimits>=node.maxTries) return ['rate_limited',attempts,0];
      item=input.apollo;
    }
    if(name==='Extract signal'){
      const body=JSON.parse(expression(p.jsonBody,item));
      assert.equal(body.input,input.lead.signal);
      assert.equal(body.store,false);
      assert.equal(body.text.format.strict,true);
      assert.deepEqual(body.text.format.schema,require('./prompts/signal.schema.json'));
      assert(!JSON.stringify(body).includes(input.lead.email));
      item=input.openai;
    }
    if(name==='Return draft'){
      item=expression(p.responseBody,item);
      assert.equal(item.status,'review');
      assert.equal(item.resumeUrl,'mock');
      sent=true;
    }
    if(name==='Await reviewer'){
      assert(sent);
      if(input.decision) item={body:{decision:input.decision,properties:{email:'other@example.org'}}};
    }
    if(name==='Create contact'){
      assert(sent && input.decision==='approve');
      const body=JSON.parse(expression(p.jsonBody,item));
      assert.deepEqual(body.properties,outputs['Prepare review'].properties);
      assert.equal(body.properties.email,input.lead.email);
      assert(body.properties.outreach_draft.includes(outputs['Prepare review'].quote));
      outcome=input.existing?'duplicate':'created';
    }
    if(name==='Skip CRM write') outcome=item.status;
    if(name==='Explain rejection') outcome=expression(p.responseBody,item).status;
    outputs[name]=item;
    name=linked(name,port);
  }
  assert.equal(name,undefined);
  return [outcome,attempts,Number(outcome==='created')];
}
const cases=JSON.parse(execFileSync('python3',['evals/run.py','--inputs'],{cwd:__dirname}));
for(const input of cases){
  const {status,attempts,writes}=run(input);
  assert.deepEqual(walk(input),[status,attempts,writes]);
}
const db=new Map(), pending=start(fixture('normal'));
assert.equal(finish(pending,'reject',db).writes,0);
assert.equal(finish(pending,'approve',db).writes,1);
assert.equal(finish(pending,'approve',db).writes,0);
assert.equal(db.size,1);
console.log(cases.length+' graph replays matched the runner. Rejection and duplicate checks passed.');
