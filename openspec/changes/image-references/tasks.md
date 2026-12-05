# Tasks

## 1. Characters

- [ ] 1.1 `character add` and `character list` over `characters/<name>/` in the data folder; verify operation tests, including refusing a file that isn't an image
- [ ] 1.2 `beat set` takes `characters` per beat and refuses unknown names with the closest one; verify use case tests

## 2. Requests

- [ ] 2.1 A `reference` field in the models list (request field, how many pictures) and its pricing units; `pnpm schemas`; verify models tests and `models list`
- [ ] 2.2 `ImageMaker.submit` takes reference pictures; FAL sends them inline in the declared field; verify against the local fake FAL service and the `imageMakerContract`
- [ ] 2.3 `image generate` refuses a model without references before reserving; verify a spend test that the ledger is untouched
- [ ] 2.4 Find which FAL image models take references and their prices, from FAL's pages, and add them as data; verify `models list` shows them with `priceChecked`

## 3. Approval

- [ ] 3.1 Characters and picture hashes join the approval hash and the image's inputs; verify an approval test where adding a picture needs approving again
- [ ] 3.2 Describe characters in `docs/architecture.md` and the story-direction skill; `pnpm skills:sync`; verify `pnpm check-links`
