-- Normalise `images.owner_email` to lower case.
--
-- The kit's Cloudflare Access verifier (`accessAuth`) publishes the signed-in address lower-cased and trimmed, and every
-- query here compares `owner_email` with `=` against that value. A row stored with a mixed-case address by the earlier
-- verifier would otherwise stop matching its owner and become invisible to them. Idempotent: re-running changes nothing.
UPDATE images SET owner_email = lower(trim(owner_email)) WHERE owner_email != lower(trim(owner_email));
