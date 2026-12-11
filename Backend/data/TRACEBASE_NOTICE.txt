# Tracebase reference data

Contains information from the tracebase data set (www.tracebase.org), licensed under the Open Database License (ODbL).

- Dataset and format: https://github.com/areinhardt/tracebase
- Pinned revision: `8e7cd45749dda8e7adef6e5eada526aa859a2193`
- Database licence: ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/
- Upstream individual contents licence: Database Contents License 1.0, https://opendatacommons.org/licenses/dbcl/1-0/
- Original research credit: Andreas Reinhardt and colleagues, SustainIT 2012; see the upstream README for the full citation.

`appliance-reference-tracebase.json` is a derived, power-only database under ODbL 1.0. Keep this attribution, source URLs and licence information with the catalogue. Project code and private appliance recordings are stored separately.

The selected raw files and holdout assignment are listed in `tracebase-selection.json`. Local raw CSV files retain their upstream Git blob hashes and are cached under `Backend/.local-data/tracebase/raw/`; they are excluded from Git. Evaluation traces are not included in the imported signatures.
