# Review a B2B lead before it reaches HubSpot

A new distribution centre is a reason to ask a relevant question. It is easy for an extraction model to turn one new site into three. This prototype checks the quote, asks a reviewer to approve a draft, and only then creates a contact. It has no email-sending step.

**Status** · The local simulator and regression suite run without API keys. The inactive [n8n workflow](workflow.json) is generated from code. It still needs import and end-to-end testing on an n8n instance and sandbox accounts. No live provider results, measured savings or model accuracy are claimed.

![Lead review architecture from company update to reviewed CRM draft](docs/architecture.svg)

[Edit the Excalidraw diagram](docs/architecture.excalidraw) · [Inspect all 30 cases](evals/results.md) · [Explore the separate Instructor notebook](examples/b2b_lead_enrichment.ipynb)

## Run the local example

Download the repository and open a terminal in its root. Use Node.js 18+ and Python 3.9+ for the core demo and tests. No package installation is required.

```sh
node runner.js
```

Open **http://127.0.0.1:8765**. Select **Verified expansion**, run the webhook and compare the highlighted quote with the draft. Approve it once and check the single in-memory contact. Repeat to see a duplicate, or try **Invented quote**, **Opted out** and **Three rate limits**. Stop the server with Ctrl+C to clear the demo. The browser replays a trace for readability. Its timing is illustrative.

The loopback UI accepts a scenario selector and builds a fictional lead on the server. Local provider responses and CRM writes are in memory. The simulator omits external authentication and uses a single-use review URL with a one-hour expiry. Keep it on loopback, use the fixtures and never enter real contacts.

## Reproduce the checks

```sh
node build.js
python3 evals/run.py
node test.js
```

- [build.js](build.js) embeds the [policy functions](policy.js), [instructions](prompts/instructions.txt) and [schema](prompts/signal.schema.json) in workflow.json. Edit these sources and rebuild.
- [evals/run.py](evals/run.py) specifies each expected outcome, write count and lookup budget independently. It runs [runner.js](runner.js) in batch mode and regenerates [results.md](evals/results.md).
- [test.js](test.js) checks the graph and replays the embedded Code nodes, expressions and conditional paths against the same fixtures with a small test adapter. Run it only on this trusted local build. The adapter substitutes the n8n runtime, HTTP calls, authentication and wait events.
- The [optional notebook](examples/README.md) uses a mocked Instructor transport to demonstrate a retry on an unsupported account claim.

| Synthetic test | Observed |
| --- | ---: |
| Outcomes, attempts and write counts matching expectations | 30 / 30 |
| Simulated contact creations | 5 |
| Inputs with no new contact | 25 |
| Simulated Apollo rate limits | 9 / 29 attempts |

These are deliberately selected failure cases. To estimate a model hallucination rate, collect independent examples with human annotations, record model and prompt versions, and judge whether each claim is supported. A matching substring alone cannot establish intent or rule out a negation.

## Configure the n8n draft in a sandbox

Use a private test workspace. Import **workflow.json** into an empty workflow and keep production triggers disabled. Configure credentials in n8n's credential store. No credential references are exported. Review execution retention and the permissions of anyone who can see waiting executions.

1. **Receive lead** uses Webhook Header Auth for a trusted application. **Await reviewer** uses a different Header Auth credential held by the review service. Keep both secrets on the server. Send only authorized test records. Validate consent and suppression flags in your own source system.
2. For **Enrich domain**, attach HTTP Header Auth with the Apollo `x-api-key` header. [Organization Enrichment](https://docs.apollo.io/reference/organization-enrichment) can use credits. The test requires an exact match on `organization.primary_domain`.
3. For **Extract signal**, use HTTP Header Auth with the OpenAI Authorization bearer header. The [Responses API request](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses) sends only the public company update as input. Confirm that the configured model supports strict structured output. Remove personal details from the free text upstream. The input checks cannot catch all personal data.
4. Create a multiline contact property with internal name `outreach_draft` in a HubSpot sandbox. Give **Create contact** an Authorization bearer credential with contact creation rights. Disable downstream campaigns for test contacts. The [Contacts API](https://developers.hubspot.com/docs/api-reference/crm-contacts-v3/basic/post-crm-v3-objects-contacts) receives a create request only.
5. Start an n8n test execution. From your trusted intake client, POST JSON to its test URL. This example uses a reserved domain for mocks. For a real lookup, substitute an authorized test account with matching domain and work email.

```json
{
  "firstName": "Mira",
  "email": "mira@atlas.example",
  "domain": "atlas.example",
  "authorized": true,
  "optOut": false,
  "signal": "We are opening a second distribution centre in June."
}
```

6. A successful review request returns HTTP 202 with `source`, `quote`, `topic`, `properties` and `resumeUrl`. Show the source and draft side by side. Treat this URL as private. POST `{"decision":"approve"}` or `{"decision":"reject"}` to the returned [Wait node URL](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/) using the separate reviewer credential. Only an exact approval uses the original stored draft. The callback acknowledgement does not confirm a CRM write. Check the execution and sandbox record.
7. Repeat with missing permission, a mismatched organization, an invented quote, an explicit rejection, a timeout and an existing email. Inspect API failures and test the inactive export in a fresh instance before sharing it as a verified template.

## Failure policy

| Condition | Action |
| --- | --- |
| Missing opt-in, opt-out, invalid fields or company mismatch | Stop and return the reason to the authorized intake client. |
| Apollo read fails | The n8n HTTP node allows three total attempts with a fixed three-second delay on errors, including 429. The simulator models consecutive 429s without sleeping. Review exhausted requests manually. |
| Model refusal, extra field, unknown category or missing source quote | Withhold the draft. Require a completed response with one text item, two typed keys and a 12–160 character verbatim quote. |
| Missing or negative approval | Skip the write. The reviewer can reject but cannot rewrite fields through the callback. |
| Contact already present, timeout or other write failure | No automatic retry or update. The mock checks email uniqueness. In n8n, inspect the HubSpot response and reconcile the record before replay. |
| OpenAI or HubSpot throttling | Fail the HTTP step. Inspect the provider retry guidance before manually resuming. There is no automatic queue. |

The draft does not implement a production reviewer directory, rate-aware scheduling, durable deduplication or post-failure alerts. For deployment, add authenticated reviewer attribution, recheck suppression at approval, handle provider retry headers and avoid storing raw webhook headers in logs.
