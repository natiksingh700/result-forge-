# Optional fee reminders using n8n + official WhatsApp Business Platform

**Disabled by default.** This change does not activate n8n, create a Meta
account/template, or send anything. One workflow and two Header Auth
credentials per participating school. No real school data should be used for
initial testing. Keep the working n8n instance in a trusted environment with
credential encryption, HTTPS, and private admin access.

1. In the school's Account Settings → WhatsApp Fee Reminders (n8n), register
   actual parent opt-ins for each student's current registered phone. A change
   of phone automatically invalidates consent. Set a **uniform total charge
   and deadline** only where the school actually invoiced it; the existing
   uniform ledger records receipts and cannot infer a bill. Set examination
   deadlines for this academic session only. Material owes the school's saved
   balance, less receipts. Monthly tuition and monthly transport use the
   existing allocation/discount/late fee logic through the current month;
   never include future months. An unconfigured/unallocated annual transport
   contract is excluded pending an explicit monthly schedule. Preview the
   dues without sending. Archived/completed/deleted students are excluded.
2. Generate/rotate a school worker credential. This pauses the feature. Copy
   once into n8n **Header Auth**: name `Authorization`, value `Bearer rfwa_…`.
   ResultForge stores only the digest; no email or school id is accepted from
   the worker. Never paste the token into the workflow JSON, chat, or a URL.
3. Import `resultforge-whatsapp-fee-reminders.json` into n8n. Leave inactive.
   Set the two nonsecret URLs; use the main ResultForge origin, not a branded
   school URL. Set the currently supported Graph API version and the school's
   verified WhatsApp Phone Number ID in the Meta URL. In the three ResultForge
   HTTP nodes select the school's worker Header Auth credential. For **Send
   approved WhatsApp template**, select a different Header Auth credential
   with the school's WhatsApp Cloud API token. It must have messaging permission.
4. In [Meta WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)
   create an approved utility template (the category/approval and delivery
   decisions are Meta's). Suggested English named template
   `school_fee_reminder` with exactly six positional body variables:
   “Dear Parent, this is a fee reminder from {{1}} for your child {{2}},
   Class {{3}}. Outstanding fee details: {{4}}. Total pending: {{5}} as of
   {{6}}. Please contact the school office for assistance or to stop reminders.
   Thank you.” Use fictional example variables for approval; no payment link,
   bank credential or actual student data in the template. The wording and
   language must match the configured approved template. Obtain parent consent
   and verify the authorized school sender before enabling. Fees may apply
   per Meta's current utility messaging pricing; n8n hosting may also cost.
5. Test a separate mock school/instance, using a Meta test number and your own
   authorized test recipient only, not real parent numbers. No delivery is
   available until the external account/approved template/token/number are
   configured. Check n8n's actual workflow compatibility and credentials via
   a test import. Review the current n8n version's workflow/execution settings.
   The JSON disables success/error/manual execution-data persistence and
   retries; ensure global settings do not override that and no execution
   debug logs retain recipients/messages. The send goes directly through Meta.
6. After reviewing costs, consent, test result and sender, deliberately enable
   the school's reminders and activate the workflow. A daily 09:00 IST trigger
   checks the schedule; only day 1 and the configured day near month-end
   (default penultimate day) return candidates. For an opted-in student,
   a fresh balance is checked under the tenant lock immediately before handoff.
   A payment after handoff but before Meta delivery is inherently a small
   race; there is no claim that an already accepted message can be recalled.
   A unique per-student/month/slot reservation prevents duplicate attempts,
   even concurrent workflows or a worker restart. On accepted response it
   stores Meta's message ID; accepted is not proof of delivery. Definite
   rejection/ambiguous attempt is never automatically retried, to avoid
   accidental duplicate messages. Investigate the status in n8n (without
   retaining private payloads). Rotating/revoking the school worker credential
   pauses delivery. Disable the school setting or deactivate workflow to stop.
7. Admin's status shows counts for the current month, no plaintext numbers
   or message bodies in reminder history. Tokens, opt-ins and delivery
   history are deliberately excluded from exports/backups; they aren't
   imported from other schools. A restore that adds records pauses reminders until the school reviews the ledger and re-enables. Permanent school deletion purges all three
   reminder tables. Keep a separate consent record in accordance with school
   policy; verify recipient number ownership and remove consent when withdrawn.

References:
- [Meta template API](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/)
- [Meta messaging platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)
- [n8n Schedule Trigger](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger/)
- [n8n HTTP Request](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/)
