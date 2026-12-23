# Protected CAD publication rehearsal

Dispatch CAD publish from main with `destination=staging` and the existing
reviewed `run_id`, `run_attempt`, `artifact_id`, `approved_sha`,
`approved_qualification_id`, and `unit` inputs. Use the approved original
artifact and attempt if retrying. Staging is the default choice. Explicit production remains protected
by `cad-release` and the same exact-revision, recipe and artifact checks.

Both rehearsal environments must use the private bucket
`theorem-spaces-cad-rehearsal-1220` and the account's R2 S3 endpoint.
Set `THEOREM_CAD_R2_BUCKET` and `THEOREM_CAD_R2_ENDPOINT` independently in
both environments. Provision bucket-scoped write credentials in
`cad-release-rehearsal` using the existing `THEOREM_CAD_R2_PUBLISH_*`
secret names. Provision a separate read-only credential in
`cad-read-rehearsal` using the existing `THEOREM_CAD_R2_READ_*` secret
names. Restrict both environments to main and disable administrator bypass.
Require reviewers on the writer environment only. Production validates its separate bucket
`theorem-ui-cad-releases`. None of these environment settings is created by
this patch.

The writer verifies the candidate as data before the first operation. It
runs interruption and retry, concurrent identical publication and a
preexisting conflicting write in separate lanes under a random
`cad-rehearsal/v1/` prefix. The first interruption is injected after the
first file has been stored and read back and before the next PUT. The retry
checks file/manifest/mapping ordering. Concurrent attempts must see one
mapping creation and one conditional collision. The conflict must preserve
the initially seeded bytes and leave no manifest or mapping. Separate lanes
preseed a conflicting manifest and conflicting input mapping and verify that
both remain byte-for-byte intact after the publisher refuses them. The fault
lanes are never selected or deleted by this workflow.

After the fault lanes pass, the writer publishes the original package to
the staging bucket's canonical keys with the existing publisher. A fresh
runner in the read-only environment verifies the canonical mapping, exact
manifest, object metadata and all bytes against the selection. It retains
`cad-rehearsal-selection-<unit>`, containing the exact selection entry and
fault namespace. The receipt contains no keys or signed URLs. The workflow
does not commit a selection or deploy anything.

For rollback, dispatch **CAD historical staging restore** from main. It
takes no artifact or release inputs. Its trusted snapshots pin the exact
lock from `b2aa80d8fed58710c3c8cb4923c4b93d2c445528`, identical at
`766cb958`, and the two original archives from run 49640921015 attempt 1.
The workflow checks run and artifact metadata, the raw ZIP digests, exact
member set and sizes, then manifest and every file digest. Both packages
are verified before any write. Historical A uses conditional file, manifest,
then mapping creates, with independent read-only verification of both
canonical staging selections. Both staging readers check exact canonical
mapping bytes and JSON object metadata. Manifest metadata is checked on
the same response used to verify the manifest bytes. Neither candidate tooling nor historical code
runs with storage credentials. The verified original selection is retained
as `cad-historical-selection`.

Hosted B remains on the independently approved publisher path. The
canonical mapping permits one immutable result for each input ID. A conflict
requires another genuine build for a different reviewed input. No arbitrary
artifact or legacy import route is provided. Restore and B publication do
not perform a rollback or deploy.

Run these offline checks from the trusted checkout. Set `HISTORICAL_ZIPS`
to a directory containing the original `spatial.zip` and `studio.zip`.
Set `CANDIDATE_FIXTURE` to a directory containing the extracted replacement
packages under `spatial/` and `studio/`, and their exact producer checkout
under `a/`. Use Python 3.11 or later. The tests use an in-memory transport.

```sh
set -eu
actionlint .github/workflows/cad-publish.yml .github/workflows/cad-historical-rehearsal.yml
python3 -I -B scripts/cad/rehearsal/unpack-test.py
scratch=$(mktemp -d)
python3 -I -B scripts/cad/rehearsal/unpack.py "$HISTORICAL_ZIPS" "$scratch/packages"
node scripts/cad/rehearsal/historical-test.mjs "$scratch/packages"
node scripts/cad/rehearsal/test.mjs "$CANDIDATE_FIXTURE"
```

The offline fixture covers conditional semantics at the transport boundary.
Hosted environment approvals, scope of bucket credentials, the real R2 race,
receipt upload, and the A/B rollback remain live acceptance checks.
