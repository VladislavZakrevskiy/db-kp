#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"

# Keep CSV out of psql's command stream. Reject a premature COPY terminator,
# NUL and multiline fields so CSV record numbers are physical file lines.
csv=$(mktemp)
trap 'rm -f -- "$csv"' EXIT
cat > "$csv"
LC_ALL=C perl -ne '
 chomp; s/\r\z//;
 die "CSV line $.: invalid record\n" if /[\0\r]/ || $_ eq "\\." ||
   !/\A(?:[^",]*|"(?:[^"]|"")*")(?:,(?:[^",]*|"(?:[^"]|"")*"))*\z/;
' < "$csv"
sql -qAt -f import-schedule.sql < "$csv"
