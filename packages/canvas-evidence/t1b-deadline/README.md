# T1b commit-deadline feasibility

Historical diagnostic for the original approved wording. Option A was
subsequently approved; see [P2 evidence](../README.md) for the amended
contract and actual writer conformance.

## Contract

Approved req-cp2003 requires a bounded one-use registry commit grant expiring
no later than the lease, a final validation immediately before atomic rename,
and states:

> Retirement first rejects validation; a grant that won ordering completes or aborts under lock before handoff (no extension/
> rename after expiry).

The worktree lock, monotone write fence and ordered grant/retirement are
implementable. The additional literal guarantee that no actual rename
occurs after the grant expires is different from a guarantee that no new
commit is admitted after expiry. The specified user-process/POSIX writer has
no atomic "rename only if this monotonic deadline has not passed" primitive.
Even with a last synchronous check, the process or syscall can be delayed
before the filesystem mutation. Holding `flock` does not stop time; a
post-syscall clock check/rollback cannot make an already executed atomic
rename not have occurred. Adding another check moves the same race window.

## Local probe

[probe.c](probe.c) represents just the final critical section, not a
completed layout writer. It uses an owner-private temporary directory,
an actual OS `flock`, directory-relative `openat` and `renameat2`, flushed
temporary bytes and parent directory, and a 500 ms fake grant. There is no
test callback, sleep, log, network request or async gap in the program between
its final monotonic validation and invoking the syscall. To reproduce a
possible non-real-time scheduling delay deterministically, the harness uses
`strace` to delay kernel entry into that one operation by 1200 ms. A separate
process attempts to acquire the same lock while the first holds it.

Run from the repository root:

```sh
nix develop -c bash packages/canvas-evidence/t1b-deadline/reproduce.sh
```

Linux, GCC and strace are needed for this diagnostic (versions recorded in the
receipt). All writes occur in temporary directories removed by the harness.
No service, worktree file, adopter code, route, network or approval is used.

[Raw observed receipt](receipt.txt) (SHA-256
`a44677bfe6c0f4a5d107c80aeed5b63f3c2b0793f89880d8eb167cee6c718208`):

| Case | Final check | Actual operation / persisted state |
|---|---|---|
| Ordinary valid grant | valid | rename succeeds before deadline |
| Already expired before final check | expired | no rename; original bytes remain |
| Valid final check; actual syscall entry delayed | checked at 601385443260043 ns, deadline 601385943259997 ns | rename succeeds; returned at 601386643483046 ns, 700223049 ns past deadline; replacement persisted |

The syscall trace specifically delays entry, not merely return/observation.
The second process requested the lock before expiry and acquired it only
after the old operation returned. Thus the lock handoff invariant is
preserved, while the additional absolute no-rename-after-expiry invariant
fails. The script exits 0 when it confirms this distinction; no positive
T1b conformance claim follows.

## Required contract decision

Recommended: explicitly make expiry govern **one-use commit admission**.
All actual revisions/permissions, session/incarnation/fence and monotonic
grant deadline are revalidated at the final synchronous admission point,
immediately before directory-relative atomic rename. A grant not admitted
before expiry must not mutate. Retirement refuses all new grants/admissions.
A transaction admitted under a valid grant may finish or recover/rollback
under the same OS lock even if the clock crosses the deadline; never extend or
reuse the grant, and never install the successor fence or announce
write-ready until that transaction's lock has been released. Uncertain
outcomes are reconciled from persisted bytes, not declared successful.
Preserve the T3a paused-before-validation interleavings, and additionally
test expiry during an already-admitted operation: the successor cannot
acquire/install its higher fence before the old transaction settles.

Alternative: if the owner requires the literal real-time filesystem-mutation
deadline, revise the architecture to specify an appropriate atomic
deadline-enforcing storage/transaction mechanism and its platform/privilege
guarantees. Standard Linux `renameat2` takes source/destination directory
handles and names plus flags, not a registry grant or monotonic deadline.
Neither an earlier deadline margin nor process termination provides a hard
bound on ordinary Linux filesystem scheduling. This alternative needs a new
approved design, not an unverified user-space writer.

No proposed wording has been applied to the approved spec. The writer and its
dependent tasks remain pending this determination.
