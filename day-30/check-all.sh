#!/bin/bash
# Day 30: run every day's tests, one group at a time, and print one line per group. Run from the repo root.
#   bash day-30/check-all.sh
# Day 24 needs the Postgres checkpointer: start it first (docker compose up -d), or it is reported as failed.
pass=0; fail=0
for group in 15 17 18 19 20 21 22 23 24 26 27 28 29 30; do
  files=$(ls day-$group/*.test.ts 2>/dev/null)
  [ -z "$files" ] && continue
  out=$(npx tsx --test $files 2>&1)
  p=$(echo "$out" | grep -E "^ℹ pass" | grep -oE "[0-9]+")
  f=$(echo "$out" | grep -E "^ℹ fail" | grep -oE "[0-9]+")
  printf "day-%s: %s passed, %s failed\n" "$group" "${p:-?}" "${f:-?}"
  [ "${f:-1}" = "0" ] && pass=$((pass+1)) || fail=$((fail+1))
done
echo "groups ok: $pass, groups with failures: $fail"
