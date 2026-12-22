#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"

csv=$(mktemp)
trap 'rm -f -- "$csv"' EXIT
cat > "$csv"
LC_ALL=C perl -ne '
 chomp; s/\r\z//;
 die "CSV line $.: invalid record\n" if /[\0\r]/ || $_ eq "\\." ||
   !/\A(?:[^",]*|"(?:[^"]|"")*")(?:,(?:[^",]*|"(?:[^"]|"")*"))*\z/;
' < "$csv"
sql -qAt -f import-schedule.sql < "$csv"
