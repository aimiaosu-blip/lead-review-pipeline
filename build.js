'use strict';
const fs = require('node:fs');
const {intake, match, review, decide} = require('./policy');
const schema = require('./prompts/signal.schema.json');
const instructions = fs.readFileSync(__dirname+'/prompts/instructions.txt','utf8').trim();
const nodes = [], connections = {};
function node(name, type, typeVersion, x, y, parameters, config={}) {
  const id = '4fbfe7e1-8598-4b24-881c-' + String(nodes.length+1).padStart(12,'0');
  nodes.push({id, name, type:'n8n-nodes-base.'+type, typeVersion, position:[x,y], parameters, ...config});
  return name;
}
function link(from, to, port=0) {
  const out = (connections[from] ||= {main:[]}).main;
  (out[port] ||= []).push({node:to,type:'main',index:0});
}
function code(name,x,fn,args) {
  return node(name,'code',2,x,40,{jsCode: fn.toString()+'\nreturn [{json: '+fn.name+'('+args+')}];'});
}
const read = (name,x,parameters,retry={})=>node(name,'httpRequest',4.2,x,40,{
  authentication:'genericCredentialType', genericAuthType:'httpHeaderAuth',
  options:{timeout:15000,redirect:{redirect:{followRedirects:false}}},...parameters},retry);
function gate(name,x,want) {
  return node(name,'if',2.2,x,40,{conditions:{
    options:{caseSensitive:true,leftValue:'',typeValidation:'strict',version:2},
    conditions:[{id:'status-test-'+x,leftValue:'={{ $json.status }}',rightValue:want,
      operator:{type:'string',operation:'equals'}}],combinator:'and'},options:{}});
}
function note(name,x,y,width,height,content,color=7){
  node(name,'stickyNote',1,x,y,{content,width,height,color});
}
note('Start here',-540,-180,480,740,`### How it works
A trusted intake service submits one authorized B2B lead and a public company update. Apollo must confirm the company domain. OpenAI classifies the update and quotes the original text. Local checks block unsupported passages. Your reviewer sees the draft before any HubSpot write. This workflow never sends email.

### Setup
1. Use separate Header Auth credentials for intake and the reviewer callback. Configure HTTP Header Auth on Apollo, OpenAI and HubSpot. Create the HubSpot contact property outreach_draft as multiline text.
2. POST firstName, email, domain, signal, authorized (true) and optOut (false) to the intake URL. Use public company text free of personal data.
3. Show the returned draft and source in a trusted review tool. POST a JSON decision of approve or reject to the returned resumeUrl within one hour using the reviewer credential.

### Customization
Adapt the three follow-up questions to your offer. Test duplicates, limits and rejections in a sandbox before activation.`,1);
note('Eligibility',-20,-170,680,440,'## Check the lead\nRequire explicit permission, a business email matching the domain and a usable signal.');
note('Company lookup',680,-170,680,440,'## Confirm the company\nApollo GET retries at most twice. A mismatched domain ends the run before model use.');
note('Evidence checks',1380,-170,680,440,'## Ground the draft\nOnly the signal goes to the model. Verify shape and quote against the source before review.');
note('Human approval',2080,-170,900,440,'## Request a decision\nSend the draft to the trusted caller. Only a separate authenticated approval releases the saved snapshot.');
note('CRM write',3000,-170,410,440,'## Create once\nNo automatic write retry. Inspect conflicts or timeouts in HubSpot before replaying.');
note('Rejection',1380,310,680,310,'## Stop early\nReply with the reason when a policy check fails. HTTP errors fail the execution.');
const parts = [
  node('Receive lead','webhook',2.1,60,40,{httpMethod:'POST',path:'lead-review-intake',authentication:'headerAuth',responseMode:'responseNode',options:{}}),
  code('Check eligibility',280,intake,'$json.body'),
  gate('Eligible?',500,'valid'),
  read('Enrich domain',740,{method:'GET',url:'https://api.apollo.io/api/v1/organizations/enrich',sendQuery:true,queryParameters:{parameters:[{name:'domain',value:'={{ $json.domain }}'}]}},{retryOnFail:true,maxTries:3,waitBetweenTries:3000}),
  code('Verify company',960,match,"$('Check eligibility').first().json, $json"),
  gate('Domain matches?',1180,'matched'),
  read('Extract signal',1440,{method:'POST',url:'https://api.openai.com/v1/responses',sendBody:true,specifyBody:'json',
    jsonBody:'={{ JSON.stringify({model:"gpt-4.1-mini",store:false,instructions:'+JSON.stringify(instructions)+',input:$json.signal,text:{format:{type:"json_schema",name:"business_signal",strict:true,schema:'+JSON.stringify(schema)+'}}}) }}'}),
  code('Prepare review',1660,review,"$('Verify company').first().json, $json, "+JSON.stringify(schema)),
  gate('Evidence matches?',1880,'review'),
  node('Return draft','respondToWebhook',1.4,2140,40,{respondWith:'json',responseBody:'={{ { ...$json, resumeUrl: $execution.resumeUrl } }}',options:{responseCode:202}}),
  node('Await reviewer','wait',1.1,2360,40,{resume:'webhook',httpMethod:'POST',incomingAuthentication:'headerAuth',responseMode:'onReceived',limitWaitTime:true,limitType:'afterTimeInterval',resumeAmount:1,resumeUnit:'hours',options:{}}),
  code('Read decision',2580,decide,"$('Prepare review').first().json, $json.body?.decision"),
  gate('Approved?',2800,'approved'),
  read('Create contact',3120,{method:'POST',url:'https://api.hubapi.com/crm/v3/objects/contacts',sendBody:true,specifyBody:'json',jsonBody:'={{ JSON.stringify({properties:$json.properties}) }}'})
];
const blocked = node('Explain rejection','respondToWebhook',1.4,1660,460,{respondWith:'json',responseBody:'={{ {status:$json.status} }}',options:{responseCode:422}});
const declined = node('Skip CRM write','noOp',1,2800,460,{});
parts.slice(1).forEach((n,i)=>link(parts[i],n));
for(const i of [2,5,8]) link(parts[i],blocked,1);
link(parts[12],declined,1);
const workflow = {name:'Review Apollo leads with verified OpenAI quotes before creating HubSpot contacts',
  nodes,connections,active:false,settings:{executionOrder:'v1',saveDataSuccessExecution:'none',saveDataErrorExecution:'none',saveManualExecutions:false}};
fs.writeFileSync(__dirname+'/workflow.json', JSON.stringify(workflow,null,2)+'\n');
