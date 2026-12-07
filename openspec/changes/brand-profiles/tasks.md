# Tasks

## 1. Brands

- [x] 1.1 Read `brands/<name>/brand.json` through the same Schema and checks as `brand.json`, without `SHORTS_BRAND_*` variables; `brand list`; verify settings tests for a valid, an invalid and a missing brand
- [x] 1.2 `doctor` checks every brand file; verify a doctor test naming the broken file

## 2. Posts

- [x] 2.1 `post create --brand` records it and refuses an unknown one with the closest name; `pnpm schemas`; verify operation tests on CLI and MCP
- [x] 2.2 Commands on a post load its recorded brand; verify a batch test with two brands
- [x] 2.3 `budget show --by brand`; verify the per-brand totals add up to the day's
- [x] 2.4 Describe brands in `docs/getting-started.md` and `docs/architecture.md`; verify `pnpm check-links`
