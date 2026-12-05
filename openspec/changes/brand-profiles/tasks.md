# Tasks

## 1. Brands

- [ ] 1.1 Read `brands/<name>/brand.json` through the same layers and checks as `brand.json`; `brand list`; verify settings tests for a valid, an invalid and a missing brand
- [ ] 1.2 `doctor` checks every brand file; verify a doctor test naming the broken file

## 2. Posts

- [ ] 2.1 `post create --brand` records it and refuses an unknown one with the closest name; `pnpm schemas`; verify operation tests on CLI and MCP
- [ ] 2.2 Commands on a post load its recorded brand; verify a batch test with two brands
- [ ] 2.3 `budget show --by brand`; verify the per-brand totals add up to the day's
- [ ] 2.4 Describe brands in `docs/getting-started.md` and `docs/architecture.md`; verify `pnpm check-links`
