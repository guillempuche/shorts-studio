## ADDED Requirements

### Requirement: The review page and its server SHALL share one typed contract

Every request the review page sends and every answer `review serve` gives, including each event of the change stream, SHALL follow one shared contract that both sides check: the server SHALL send only answers that fit it, and the page SHALL read an answer only after checking it fits.

#### Scenario: A post's answer is read

- **WHEN** the page asks for a post and the server answers with a post that fits the contract
- **THEN** the page shows the post's card as before

#### Scenario: A change event is read

- **WHEN** the server sends a change to the page's stream
- **THEN** the page reads it only once it fits the contract, and reloads the posts it names

### Requirement: The page SHALL refuse an answer it doesn't understand

When an answer or a change event doesn't fit the contract, for example a page left open across an upgrade of shorts-studio, the page SHALL say that it doesn't understand what `review serve` answered and that reloading the page fixes it, SHALL name the field that didn't fit, and SHALL never offer to sign a batch built from that answer.

#### Scenario: A newer server answers an older page

- **WHEN** a post's answer lacks a field the page needs
- **THEN** the page says it doesn't understand the answer, names the field, and asks the user to reload the page
- **AND** the confirm bar offers no signing until the page is reloaded

#### Scenario: Choices kept in the tab no longer fit

- **WHEN** the choices kept in the tab from before a reload don't fit the contract
- **THEN** the page starts with no choices instead of failing
