## ADDED Requirements

### Requirement: The default number of render slots SHALL follow memory and cores

Unless `render.slots` sets them, there SHALL be one render slot per share of the memory left after some is kept for the system, no more than one per share of the CPU cores, and at least one. A container's limits SHALL count where the runtime reads them. `doctor` SHALL say which of memory and cores set the number.

#### Scenario: A machine with few cores

- **WHEN** `render.slots` isn't set, and the machine's memory allows more slots than its cores
- **THEN** the cores set the number of slots
- **AND** `doctor` says the cores set it

#### Scenario: A machine too small for a slot

- **WHEN** `render.slots` isn't set, and the memory left after what's kept back is less than one slot's share
- **THEN** there is one slot, so renders still run one at a time

#### Scenario: Set in config.json

- **WHEN** `render.slots` is set
- **THEN** it is the number of slots, whatever the memory and cores
