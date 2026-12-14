# Verifying attribution certificates

Verified article revisions can carry an Ed25519-signed attribution certificate. This article explains what the certificate attests and how a third party can check it without a Decipedia account.

## What the certificate contains

Each certificate binds a revision's identity — article slug, revision number, content hash, and author — to a signature produced by Decipedia's signing key. The signature covers the canonical certificate payload, so any alteration to the attested fields invalidates it.

## Downloading and verifying

From a verified revision's page you can download the certificate. Verification is public: the service publishes its verification keys at `/.well-known/decipedia-attribution-keys.json`, and anyone can check a certificate's signature against those keys using standard Ed25519 tooling.

## What it does and does not prove

The certificate proves that Decipedia's signing key attests to this revision's content hash at issuance time. It does not prove the underlying research is correct — that remains the work of reviewers, references, and community discussion. Treat the certificate as a provenance anchor: it tells you *which exact bytes* were attested, and lets you detect any later substitution.
