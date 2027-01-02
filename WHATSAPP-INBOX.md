# WhatsApp Inbox

Admin website → Communication → WhatsApp Inbox. Android admin → More → WhatsApp Inbox.
The first release binds one Meta sender to one school on this deployment. Other schools cannot access those conversations. No bulk sending, billing changes or scheduled reminders are enabled by installing this feature.

## Connect the school

1. In Meta, confirm the production sender, display name and account. Give a dedicated system user access to that account and app, with the WhatsApp messaging permission. Use its access token instead of a temporary test token.
2. In the Render web service Environment, set the following server secrets. Never share their values in tickets, screenshots, chat or source control.

| Key | Value |
| --- | --- |
| WA_SCHOOL_ID | Numeric ResultForge users.id of the school administrator |
| WA_PHONE_ID | Production Phone Number ID from Meta, not the dialable number |
| WA_ACCOUNT_ID | Production Messaging Account ID |
| WA_ACCESS_TOKEN | System user access token for this sender |
| WA_APP_SECRET | App secret from Meta App settings → Basic |
| WA_VERIFY_TOKEN | New random string of at least 32 characters, distinct from all other secrets |
| WA_GRAPH_VERSION | Optional, defaults to v25.0 |

3. Redeploy and configure the WhatsApp webhook on the primary service domain at /api/whatsapp/webhook using the same WA_VERIFY_TOKEN. Subscribe to messages and subscribe the app to the production messaging account. Check Meta publishing and verification requirements before live use. Unpublished apps may receive only dashboard tests.
4. From an authorized test contact send a WhatsApp message to the production sender. Confirm it appears in the correct school and no other school. Check that opening a chat clears its local unread count. Send one authorized reply and verify its delivery on the test device. The UI shows accepted until provider status events arrive.
5. The inbox stores new events only. It does not import phone history. Administrators share read state. Reply availability expires 24 hours after the most recent inbound message. Image and PDF transfers are limited to 5 MB. Attachments are fetched from Meta on demand and can expire. Only stored chat text and media identifiers persist in PostgreSQL. Review retention needs before enabling real student conversations.

If the inbox remains disconnected, check all required variables and the school mapping. A failed webhook signature returns 403. For verification timeouts, wake the Render service and repeat verification. Never re-send a message marked unconfirmed until delivery has been checked.
