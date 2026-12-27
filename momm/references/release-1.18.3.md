# MOMM 1.18.3

This release keeps existing private review ledgers in place during upgrades
and rollback, preserving their contents and permissions.

- The updater checks the incoming Git ignore rules when they change.
  An unrelated ignore change can proceed when existing ignored files remain
  protected. A checkout that would expose or overwrite a private path is refused.
- Updating from 1.18.2 uses the existing updater. With an in-clone ledger,
  updating from 1.18.1 can require the updater from a separately verified
  1.18.3 package. Both paths are in the [update guide](updating.md).
- Offline rollback uses the recorded previous release and retains the same
  installation links. Private evidence directories outside the checkout stay
  where they are.

The release workflow checks upgrade and offline rollback from both signed
predecessors with synthetic ledgers. It compares contents, ownership, permissions
and file identity before and after each operation. The signature check runs
before the release tag is published.
