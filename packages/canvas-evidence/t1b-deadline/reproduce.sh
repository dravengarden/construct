#!/usr/bin/env bash
# Feasibility diagnostic, NOT a passing T1b conformance test. No live routes,
# service processes, adopter code or worktree writes. Run in nix develop.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
gcc -std=c17 -O2 -Wall -Wextra -Werror "$here/probe.c" -o "$tmp/probe"
echo '=== environment ==='
uname -sr
strace --version | sed -n '1p'
gcc --version | sed -n '1p'

run_case() {
  local kind="$1"
  mkdir "$tmp/$kind"
  "$tmp/probe" "$tmp/$kind" "$kind"
  "$tmp/probe" "$tmp/$kind" read
}
echo '=== ordinary valid grant ==='
run_case valid | tee "$tmp/valid.log"
grep -q 'admitted=1 rename_rc=0' "$tmp/valid.log"
grep -q '"x":1,"y":2' "$tmp/valid.log"
echo '=== already expired at final validation ==='
run_case expired | tee "$tmp/expired.log"
grep -q 'admitted=0 rename_rc=-1' "$tmp/expired.log"
grep -Fq '"positions":[]' "$tmp/expired.log"

echo '=== valid final check; actual syscall entry delayed ==='
mkdir "$tmp/delay"
# strace delays entry into this single filesystem operation. The executable
# has no hook/delay/log/await between its final clock check and the syscall.
strace -ttt -T -e trace=renameat2 -e inject=renameat2:delay_enter=1200ms \
  -o "$tmp/kernel.log" "$tmp/probe" "$tmp/delay" valid >"$tmp/writer.log" &
writer=$!
# The second process asks for the same flock while the first is preparing
# or committing. It cannot acquire it during the delayed commit.
for ((attempt=0; attempt<200; attempt++)); do
  [[ -f "$tmp/delay/.replacement" ]] && break
  sleep 0.005
done
"$tmp/probe" "$tmp/delay" read >"$tmp/reader.log" &
reader=$!
writer_rc=0
reader_rc=0
wait "$writer" || writer_rc=$?
wait "$reader" || reader_rc=$?
cat "$tmp/kernel.log" "$tmp/writer.log" "$tmp/reader.log"
[[ "$writer_rc" == 0 && "$reader_rc" == 0 ]]
grep -q '= 0 (DELAYED)' "$tmp/kernel.log"
grep -q 'admitted=1 rename_rc=0' "$tmp/writer.log"
grep -q '"x":1,"y":2' "$tmp/reader.log"
# Parse the actual monotone timestamps (not a wall-clock estimate).
read -r deadline checked returned < <(
  sed -nE 's/^deadline_ns=([0-9]+) checked_ns=([0-9]+) returned_ns=([0-9]+).*/\1 \2 \3/p' "$tmp/writer.log"
)
read -r requested acquired < <(
  sed -nE 's/^reader_requested_ns=([0-9]+) reader_acquired_ns=([0-9]+).*/\1 \2/p' "$tmp/reader.log"
)
[[ "$checked" -lt "$deadline" && "$returned" -gt "$deadline" ]]
[[ "$requested" -lt "$deadline" && "$acquired" -ge "$returned" ]]
echo "observed_ns_after_deadline=$((returned - deadline))"
echo 'COUNTEREXAMPLE: the final check was valid, but actual atomic rename entered after expiry.'
echo 'The successor lock ordering remains intact. This is not T1b conformance.'
