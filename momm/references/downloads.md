# Verify a MOMM download

For a new installation or an upgrade use the [signed installation guide](https://marroccofella.github.io/skills/momm/install.html). A source ZIP has no Git history or update receipt. Keep your existing installation and private ledger in place.

On the [release page](https://github.com/marroccofella/skills/releases), look under Assets for three separately uploaded files with the same version. The first targeted release is 1.18.4. Earlier releases can have only GitHub's automatic source archives.

| File | Purpose |
| --- | --- |
| `momm-VERSION.zip` | MOMM sources, legacy entry point, licence and version manifest |
| `momm-VERSION.zip.jsonl` | Signed build provenance for the ZIP |
| `momm-VERSION.zip.sha256` | Checksum for detecting transfer errors |

## Verify before extraction

Use a current GitHub CLI with attestation support. Replace the version below with a **published** version and the placeholder with the full commit from the independently verified signed tag. Run these commands in an empty directory.

```bash
version=1.18.4
commit=REPLACE_WITH_VERIFIED_COMMIT
archive="momm-$version.zip"
gh release download "momm-$version" --repo marroccofella/skills --pattern "$archive" --pattern "$archive.jsonl" --pattern "$archive.sha256"
gh attestation verify "$archive" --bundle "$archive.jsonl" --repo marroccofella/skills --signer-workflow marroccofella/skills/.github/workflows/momm-release.yml --deny-self-hosted-runners --source-ref refs/heads/main --source-digest "$commit"
```

On Linux, run `sha256sum "$archive"` and compare its output with the downloaded checksum text. Do not execute the text.

Stop if any download, source identity or signature check fails. The checksum alone cannot establish who published a file. For the signed tag procedure see [bootstrap](bootstrap.md).

GitHub counts requests for each uploaded file separately. We report only the named ZIP as a package download. Automated requests, retries and the publisher's verification request can contribute to this figure. It cannot establish unique installations or identify downloaders. The ZIP adds no usage reporting.
