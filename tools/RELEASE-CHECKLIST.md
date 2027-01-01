<!-- SPDX-License-Identifier: MIT -->

# Every version

Check these before a package is built.

| Check | Where |
|---|---|
| The FAQ matches what the software does | `docs/user/21-faq.md` |
| The Docs pages and their menu match what the software does | `docs/fork/`, `docs/user/`, `docs.*` strings in `site/i18n/` |
| No beta or pre-release history in anything a user reads | `tools/package.py` checks `README.md`, `docs/fork/` and `docs/user/` |
| A change to one radio is applied to all of them, unless it can't be | `boards/`, the editor's radio lists |
| Screen pictures are current | `make -C tests/host ui-gallery` |
