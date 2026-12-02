#!/usr/bin/env bash
# Download the public data the why-and-forecast benchmark plants its changes in, and
# prepare it as one CSV per source under data/why-forecast/bases/. Nothing downloaded
# here is committed (data/ is in .gitignore); see why-forecast/SOURCES.md for licences.
#
#   bash why-forecast/scripts/download.sh            # Online Retail II (needed)
#   bash why-forecast/scripts/download.sh --iowa     # also Iowa liquor sales (optional, large)
#
# Needs curl, unzip, shasum (or sha256sum) and the duckdb command-line program.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="$ROOT/data/why-forecast"
DOWNLOADS="$DATA/downloads"
BASES="$DATA/bases"
mkdir -p "$DOWNLOADS" "$BASES"
DUCKDB="${DUCKDB_BIN:-duckdb}"

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

# --- UCI Online Retail II (CC BY 4.0) -------------------------------------------------
RETAIL_URL="https://archive.ics.uci.edu/static/public/502/online+retail+ii.zip"
RETAIL_ZIP="$DOWNLOADS/online_retail_ii.zip"
# The spreadsheet inside the zip, as downloaded on 2 Dec 2026. The cases are pinned to it.
RETAIL_XLSX_SHA256="bcbe73b35f5b7babf197fb0cb983a11f5d9ff929078d4aa53d171b1f2df2e980"
if [ ! -s "$RETAIL_ZIP" ]; then
  echo "Downloading UCI Online Retail II…"
  curl -fsSL -o "$RETAIL_ZIP" "$RETAIL_URL"
fi
echo "online_retail_ii.zip sha256 $(sha256 "$RETAIL_ZIP")"
rm -rf "$DOWNLOADS/online_retail_ii"
mkdir -p "$DOWNLOADS/online_retail_ii"
unzip -q -o "$RETAIL_ZIP" -d "$DOWNLOADS/online_retail_ii"
XLSX="$DOWNLOADS/online_retail_ii/online_retail_II.xlsx"
if [ "$(sha256 "$XLSX")" != "$RETAIL_XLSX_SHA256" ]; then
  echo "online_retail_II.xlsx is not the file the cases were built from (sha256 $(sha256 "$XLSX"))." >&2
  echo "The cases built from it will not match why-forecast/cases.lock.json." >&2
fi
# DuckDB reads the spreadsheet with its excel extension (installed on first use).
sed -e "s#__RETAIL_XLSX__#$XLSX#" -e "s#__RETAIL_OUT__#$BASES/online_retail.csv#" \
  "$ROOT/why-forecast/scripts/prepare-online-retail.sql" | "$DUCKDB"
echo "Wrote $BASES/online_retail.csv ($(wc -l < "$BASES/online_retail.csv") lines), sha256 $(sha256 "$BASES/online_retail.csv")"

# --- Iowa liquor sales (CC BY 4.0), optional --------------------------------------------
if [ "${1:-}" = "--iowa" ]; then
  IOWA_URL="https://idh-be.iowa.gov/api/v1/datasets/1051/rows.csv"
  IOWA_ZIP="$DOWNLOADS/iowa_liquor_sales.zip"
  echo "Downloading Iowa liquor sales (35 million rows; the State's export is a zip)…"
  curl -fsSL -o "$IOWA_ZIP" "$IOWA_URL"
  if [ ! -s "$IOWA_ZIP" ]; then
    echo "The Iowa Data Hub export came back empty (it did on 2 Dec 2026). Try again later," >&2
    echo "or download the CSV from https://data.iowa.gov/catalog/dataset/1051 by hand and put it at $DOWNLOADS/iowa_liquor_sales.csv." >&2
    exit 2
  fi
  echo "iowa_liquor_sales.zip sha256 $(sha256 "$IOWA_ZIP")"
  echo "Iowa cases are not part of the first 80; see why-forecast/SOURCES.md."
fi
