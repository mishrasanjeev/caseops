import assert from "node:assert/strict";
import { test } from "node:test";
import { PUBLISHER_CONTACT, publisherEmailDraft, type PublisherEnquiry } from "./publisher-contact.ts";

test("publisherEmailDraft builds exact fixed mailto URIs and rejects unsupported purposes", () => {
  const appUri = publisherEmailDraft("app");
  assert.ok(appUri.startsWith(`mailto:${PUBLISHER_CONTACT.email}?subject=`));
  assert.ok(decodeURIComponent(appUri).includes("CaseOps app enquiry"));
  assert.ok(decodeURIComponent(appUri).includes("I have a question about the CaseOps app."));

  const deletionUri = publisherEmailDraft("deletion");
  assert.ok(deletionUri.startsWith(`mailto:${PUBLISHER_CONTACT.email}?subject=`));
  assert.ok(decodeURIComponent(deletionUri).includes("account and personal data deletion enquiry"));
  assert.ok(decodeURIComponent(deletionUri).includes("identity verification process"));

  assert.throws(() => publisherEmailDraft("other" as PublisherEnquiry), /Unsupported publisher enquiry/);
});
